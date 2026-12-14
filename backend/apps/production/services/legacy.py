"""Legacy Design and Lanyard Assembly / ID-card completion compatibility services."""
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import models, transaction
from django.http import HttpRequest
from django.utils import timezone
from rest_framework.exceptions import ValidationError as DRFValidationError

from apps.audit_logs.services import record_audit_log
from apps.labour.models import Labourer
from apps.orders.models import ItemCategory, OrderItem, OrderItemStatus, OrderStatus, OrderStatusHistory

from ..models import (
    AssemblyStatus,
    DesignStatus,
    MakingAssignment,
    MakingLocation,
    MakingStatus,
    PrintingRun,
    PrintingRunStatus,
    PrintingStatus,
    ProductionJob,
    ProductionStage,
    ProductionStatusHistory,
    resolve_lanyard_batch_capacity,
)
from .common import _ensure_lanyard_job, _ensure_order_eligible_for_production, _log_production_history, sync_order_and_item_from_production
from .making import _mark_all_making_assignments_completed


def start_design(
    *,
    job: ProductionJob,
    notes: str = "",
    design_reference: str = "",
    actor: Any = None,
    request: HttpRequest | None = None,
) -> ProductionJob:
    """Transition item design to In Progress (or Review Required)."""
    _ensure_order_eligible_for_production(job)

    if job.design_status == DesignStatus.COMPLETED:
        raise DRFValidationError({"design_status": "Design is already completed for this item."})

    prev = job.design_status
    auth_actor = actor if getattr(actor, "is_authenticated", False) else None

    job.design_status = DesignStatus.IN_PROGRESS
    if not job.design_started_at:
        job.design_started_at = timezone.now()
    if auth_actor:
        job.design_responsible = auth_actor
    if notes.strip():
        job.design_notes = notes.strip()
    if design_reference.strip():
        job.design_reference = design_reference.strip()

    job.current_stage = ProductionStage.DESIGN
    job.save()

    _log_production_history(
        job=job,
        stage="design",
        previous_status=prev,
        new_status=job.design_status,
        summary=f"Started design for '{job.order_item.item_name}'.",
        actor=auth_actor,
        notes=notes.strip(),
        request=request,
    )
    sync_order_and_item_from_production(job, actor=auth_actor)
    return job


@transaction.atomic
def submit_design_for_review(
    *,
    job: ProductionJob,
    notes: str = "",
    design_reference: str = "",
    actor: Any = None,
    request: HttpRequest | None = None,
) -> ProductionJob:
    """Mark item design as Review Required."""
    _ensure_order_eligible_for_production(job)
    if job.design_status == DesignStatus.COMPLETED:
        raise DRFValidationError({"design_status": "Design is already completed."})

    prev = job.design_status
    auth_actor = actor if getattr(actor, "is_authenticated", False) else None
    if not job.design_started_at:
        job.design_started_at = timezone.now()
    job.design_status = DesignStatus.REVIEW_REQUIRED
    if auth_actor:
        job.design_responsible = auth_actor
    if notes.strip():
        job.design_notes = notes.strip()
    if design_reference.strip():
        job.design_reference = design_reference.strip()
    job.save()

    _log_production_history(
        job=job,
        stage="design",
        previous_status=prev,
        new_status=job.design_status,
        summary=f"Marked design for '{job.order_item.item_name}' as Review Required.",
        actor=auth_actor,
        notes=notes.strip(),
        request=request,
    )
    return job


@transaction.atomic
def approve_design(
    *,
    job: ProductionJob,
    notes: str = "",
    design_reference: str = "",
    actor: Any = None,
    request: HttpRequest | None = None,
) -> ProductionJob:
    """Approve item design."""
    _ensure_order_eligible_for_production(job)
    if job.design_status == DesignStatus.COMPLETED:
        raise DRFValidationError({"design_status": "Design is already completed."})

    prev = job.design_status
    auth_actor = actor if getattr(actor, "is_authenticated", False) else None
    now = timezone.now()

    if not job.design_started_at:
        job.design_started_at = now
    job.design_approved_at = now
    job.design_status = DesignStatus.APPROVED
    if auth_actor:
        job.design_responsible = auth_actor
    if notes.strip():
        job.design_notes = notes.strip()
    if design_reference.strip():
        job.design_reference = design_reference.strip()
    job.save()

    _log_production_history(
        job=job,
        stage="design",
        previous_status=prev,
        new_status=job.design_status,
        summary=f"Approved design for '{job.order_item.item_name}'.",
        actor=auth_actor,
        notes=notes.strip(),
        request=request,
    )
    sync_order_and_item_from_production(job, actor=auth_actor)
    return job


@transaction.atomic
def complete_design(
    *,
    job: ProductionJob,
    notes: str = "",
    design_reference: str = "",
    actor: Any = None,
    request: HttpRequest | None = None,
) -> ProductionJob:
    """Complete item design and advance current_stage to Printing."""
    _ensure_order_eligible_for_production(job)

    if job.design_status == DesignStatus.NOT_STARTED:
        raise DRFValidationError(
            {"design_status": "Design must be started or approved before marking it completed."}
        )

    prev = job.design_status
    auth_actor = actor if getattr(actor, "is_authenticated", False) else None
    now = timezone.now()

    if not job.design_started_at:
        job.design_started_at = now
    if not job.design_approved_at:
        job.design_approved_at = now
    job.design_completed_at = now
    job.design_status = DesignStatus.COMPLETED
    if auth_actor:
        job.design_responsible = auth_actor
    if notes.strip():
        job.design_notes = notes.strip()
    if design_reference.strip():
        job.design_reference = design_reference.strip()

    if job.current_stage == ProductionStage.DESIGN:
        job.current_stage = ProductionStage.PRINTING

    job.save()

    _log_production_history(
        job=job,
        stage="design",
        previous_status=prev,
        new_status=job.design_status,
        summary=f"Completed design for '{job.order_item.item_name}'. Item ready for printing.",
        actor=auth_actor,
        notes=notes.strip(),
        request=request,
    )
    sync_order_and_item_from_production(job, actor=auth_actor)
    return job


# =============================================================================
# STAGE 2: PRINTING & BATCH PLAN OVERRIDE SERVICES
# =============================================================================


@transaction.atomic

def mark_lanyard_assembly_ready(
    *,
    job: ProductionJob,
    planned_assembly_quantity: int | None = None,
    notes: str = "",
    actor: Any = None,
    request: HttpRequest | None = None,
) -> ProductionJob:
    """Mark a Lanyard item as Ready for Assembly when sufficient printed quantity exists."""
    _ensure_order_eligible_for_production(job)
    _ensure_lanyard_job(job)

    target_qty = (
        int(planned_assembly_quantity)
        if planned_assembly_quantity is not None
        else job.required_quantity
    )
    if target_qty < 1:
        raise DRFValidationError(
            {"planned_assembly_quantity": "Planned assembly quantity must be at least 1."}
        )
    if job.successful_printed_quantity < target_qty:
        raise DRFValidationError(
            {
                "successful_printed_quantity": (
                    f"Cannot mark ready for assembly: successful printed quantity "
                    f"({job.successful_printed_quantity}) is less than planned assembly "
                    f"quantity ({target_qty})."
                )
            }
        )

    prev = job.assembly_status
    auth_actor = actor if getattr(actor, "is_authenticated", False) else None

    job.assembly_status = AssemblyStatus.READY_FOR_ASSEMBLY
    job.is_assembly_ready = True
    job.planned_assembly_quantity = target_qty
    job.current_stage = ProductionStage.ASSEMBLY
    if notes.strip():
        job.assembly_notes = notes.strip()
    job.save()

    _log_production_history(
        job=job,
        stage="assembly",
        previous_status=prev,
        new_status=job.assembly_status,
        summary=f"Marked lanyard '{job.order_item.item_name}' Ready for Assembly ({target_qty} pcs).",
        actor=auth_actor,
        notes=notes.strip(),
        request=request,
    )
    sync_order_and_item_from_production(job, actor=auth_actor)
    return job


@transaction.atomic
def start_lanyard_assembly(
    *,
    job: ProductionJob,
    completed_assembly_quantity: int | None = None,
    notes: str = "",
    actor: Any = None,
    request: HttpRequest | None = None,
) -> ProductionJob:
    """Start or update partial progress on Lanyard Assembly (Phase 3 readiness level)."""
    _ensure_order_eligible_for_production(job)
    _ensure_lanyard_job(job)

    if not job.is_assembly_ready and job.successful_printed_quantity < 1:
        raise DRFValidationError(
            {"assembly_status": "Lanyard item must have printed stock and be ready before starting assembly."}
        )

    prev = job.assembly_status
    auth_actor = actor if getattr(actor, "is_authenticated", False) else None
    now = timezone.now()

    if not job.assembly_started_at:
        job.assembly_started_at = now
    job.is_assembly_ready = True
    if auth_actor:
        job.assembly_responsible = auth_actor

    if completed_assembly_quantity is not None:
        comp_qty = int(completed_assembly_quantity)
        if comp_qty < 0:
            raise DRFValidationError(
                {"completed_assembly_quantity": "Completed assembly quantity cannot be negative."}
            )
        if comp_qty > job.successful_printed_quantity:
            raise DRFValidationError(
                {
                    "completed_assembly_quantity": (
                        f"Completed assembly quantity ({comp_qty}) cannot exceed "
                        f"successful printed quantity ({job.successful_printed_quantity})."
                    )
                }
            )
        job.completed_assembly_quantity = comp_qty

    if job.completed_assembly_quantity > 0 and job.completed_assembly_quantity < job.required_quantity:
        job.assembly_status = AssemblyStatus.PARTIALLY_COMPLETED
    else:
        job.assembly_status = AssemblyStatus.IN_PROGRESS

    job.making_status = MakingStatus.IN_PROGRESS
    if not job.making_location:
        job.making_location = MakingLocation.IN_OFFICE
    job.current_stage = ProductionStage.ASSEMBLY
    if notes.strip():
        job.assembly_notes = notes.strip()
    job.save()

    _log_production_history(
        job=job,
        stage="assembly",
        previous_status=prev,
        new_status=job.assembly_status,
        summary=(
            f"Lanyard assembly in progress for '{job.order_item.item_name}' "
            f"(assembled: {job.completed_assembly_quantity}/{job.required_quantity})."
        ),
        actor=auth_actor,
        notes=notes.strip(),
        request=request,
    )
    sync_order_and_item_from_production(job, actor=auth_actor)
    return job


@transaction.atomic
def complete_lanyard_assembly(
    *,
    job: ProductionJob,
    completed_assembly_quantity: int | None = None,
    notes: str = "",
    actor: Any = None,
    request: HttpRequest | None = None,
) -> ProductionJob:
    """Complete Lanyard Assembly and advance lanyard item to Stage 4: Dispatch readiness."""
    _ensure_order_eligible_for_production(job)
    _ensure_lanyard_job(job)

    final_qty = (
        int(completed_assembly_quantity)
        if completed_assembly_quantity is not None
        else max(job.completed_assembly_quantity, job.required_quantity)
    )

    if final_qty < job.required_quantity:
        raise DRFValidationError(
            {
                "completed_assembly_quantity": (
                    f"Cannot mark assembly complete: assembled quantity ({final_qty}) "
                    f"is less than customer required quantity ({job.required_quantity})."
                )
            }
        )
    if final_qty > job.successful_printed_quantity:
        raise DRFValidationError(
            {
                "completed_assembly_quantity": (
                    f"Assembled quantity ({final_qty}) cannot exceed successful printed "
                    f"quantity ({job.successful_printed_quantity})."
                )
            }
        )

    prev = job.assembly_status
    auth_actor = actor if getattr(actor, "is_authenticated", False) else None
    now = timezone.now()

    if not job.assembly_started_at:
        job.assembly_started_at = now
    job.assembly_completed_at = now
    job.assembly_status = AssemblyStatus.COMPLETED
    job.is_assembly_ready = True
    job.completed_assembly_quantity = final_qty
    if auth_actor:
        job.assembly_responsible = auth_actor
    if notes.strip():
        job.assembly_notes = notes.strip()

    job.making_status = MakingStatus.COMPLETED
    job.making_completed_at = now
    if not job.making_location:
        job.making_location = MakingLocation.IN_OFFICE

    # Lanyard Stage 4 is Dispatch (basic dispatch readiness)
    job.current_stage = ProductionStage.DISPATCH
    job.is_production_completed = True
    job.production_completed_at = now
    job.is_ready_for_dispatch = True
    job.ready_for_packing_quantity = min(
        int(job.order_item.ordered_quantity),
        int(job.order_item.allocated_from_surplus_quantity) + final_qty,
    )
    job.save()
    _mark_all_making_assignments_completed(job, now)

    _log_production_history(
        job=job,
        stage="assembly",
        previous_status=prev,
        new_status=job.assembly_status,
        summary=(
            f"Completed lanyard assembly for '{job.order_item.item_name}' ({final_qty} pcs). "
            f"Advanced to Dispatch stage ({job.ready_for_packing_quantity} ready for packing)."
        ),
        actor=auth_actor,
        notes=notes.strip(),
        request=request,
    )
    sync_order_and_item_from_production(job, actor=auth_actor)
    return job


# =============================================================================
# ID CARD COMPLETION & DISPATCH READINESS SERVICES (Sections 3 & 6)
# =============================================================================


@transaction.atomic
def complete_id_card_production(
    *,
    job: ProductionJob,
    ready_for_packing_quantity: int | None = None,
    notes: str = "",
    actor: Any = None,
    request: HttpRequest | None = None,
) -> ProductionJob:
    """Mark an ID Card item as Production Completed and Ready for Packing/Dispatch."""
    _ensure_order_eligible_for_production(job)

    if job.order_item.category != ItemCategory.ID_CARD:
        raise DRFValidationError(
            {"category": "Use lanyard assembly completion for Lanyard items."}
        )
    if job.successful_printed_quantity < job.required_quantity:
        raise DRFValidationError(
            {
                "successful_printed_quantity": (
                    f"Cannot complete ID card production: successful printed quantity "
                    f"({job.successful_printed_quantity}) is less than required customer "
                    f"quantity ({job.required_quantity})."
                )
            }
        )

    packing_qty = (
        int(ready_for_packing_quantity)
        if ready_for_packing_quantity is not None
        else int(job.order_item.ordered_quantity)
    )
    max_available = int(job.order_item.allocated_from_surplus_quantity) + int(job.successful_printed_quantity)
    if packing_qty < 1 or packing_qty > max_available:
        raise DRFValidationError(
            {
                "ready_for_packing_quantity": (
                    f"Ready for packing quantity ({packing_qty}) must be between 1 and "
                    f"{max_available}."
                )
            }
        )

    prev_stage = job.current_stage
    auth_actor = actor if getattr(actor, "is_authenticated", False) else None
    now = timezone.now()

    job.design_status = DesignStatus.COMPLETED
    if not job.design_completed_at:
        job.design_completed_at = now
    job.printing_status = PrintingStatus.COMPLETED
    if not job.printing_completed_at:
        job.printing_completed_at = now

    job.making_status = MakingStatus.COMPLETED
    job.making_completed_at = now
    if not job.making_location:
        job.making_location = MakingLocation.IN_OFFICE

    job.is_production_completed = True
    job.production_completed_at = now
    job.is_ready_for_dispatch = True
    job.ready_for_packing_quantity = packing_qty
    job.current_stage = ProductionStage.READY_FOR_DISPATCH
    if notes.strip():
        job.notes = notes.strip()
    job.save()
    _mark_all_making_assignments_completed(job, now)

    _log_production_history(
        job=job,
        stage="completion",
        previous_status=prev_stage,
        new_status=ProductionStage.READY_FOR_DISPATCH,
        summary=(
            f"Marked ID card production completed for '{job.order_item.item_name}' "
            f"({packing_qty} ready for packing/dispatch)."
        ),
        actor=auth_actor,
        notes=notes.strip(),
        request=request,
    )
    sync_order_and_item_from_production(job, actor=auth_actor)
    return job
