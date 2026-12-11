"""Transactional domain services for Phase 3 Production Management.

Enforces:
- Independent item-level workflows for ID Cards vs. Lanyards.
- Lanyard ceiling-division batch calculation and authorized override auditing.
- Multiple partial printing runs with immutable completion records.
- Separation of printing waste (`total_rejected_quantity`) from order surplus (`expected_surplus_quantity`).
- Lanyard assembly readiness and basic dispatch readiness synchronization with `OrderItem` and `Order`.
"""
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import models, transaction
from django.http import HttpRequest
from django.utils import timezone
from rest_framework.exceptions import ValidationError as DRFValidationError

from apps.audit_logs.services import record_audit_log
from apps.labour.models import Labourer
from apps.orders.models import ItemCategory, Order, OrderItem, OrderItemStatus, OrderStatus, OrderStatusHistory

from .models import (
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
    calculate_lanyard_batch_plan,
    local_today,
    resolve_lanyard_batch_capacity,
)


def _log_production_history(
    *,
    job: ProductionJob,
    stage: str,
    previous_status: str,
    new_status: str,
    summary: str,
    actor: Any = None,
    notes: str = "",
    metadata: dict[str, Any] | None = None,
    request: HttpRequest | None = None,
) -> ProductionStatusHistory:
    auth_actor = actor if getattr(actor, "is_authenticated", False) else None
    entry = ProductionStatusHistory.objects.create(
        production_job=job,
        stage=stage,
        previous_status=previous_status,
        new_status=new_status,
        changed_by=auth_actor,
        changed_by_username=getattr(auth_actor, "username", "") if auth_actor else "",
        summary=summary,
        notes=notes,
        metadata=metadata or {},
    )
    record_audit_log(
        action=f"PRODUCTION_{stage.upper()}_{new_status.upper()}",
        module="production",
        summary=summary,
        actor=auth_actor,
        target_type="ProductionJob",
        target_id=str(job.id),
        metadata={
            "order_id": str(job.order_item.order_id),
            "order_number": job.order_item.order.order_number,
            "order_item_id": str(job.order_item_id),
            "item_name": job.order_item.item_name,
            "stage": stage,
            "previous_status": previous_status,
            "new_status": new_status,
            **(metadata or {}),
        },
        request=request,
    )
    return entry


@transaction.atomic
def ensure_production_job_for_item(
    order_item: OrderItem,
    *,
    actor: Any = None,
) -> ProductionJob:
    """Ensure a 1:1 ProductionJob exists for an OrderItem with accurate initial batch calculations.

    Uses `get_or_create` so concurrent requests backfilling legacy items never race on the 1:1 constraint.
    """
    existing = ProductionJob.objects.filter(order_item=order_item).first()
    if existing is not None:
        return existing

    required_qty = max(
        0,
        int(order_item.ordered_quantity) - int(order_item.allocated_from_surplus_quantity),
    )
    is_lanyard = order_item.category == ItemCategory.LANYARD
    now = timezone.now()

    if required_qty == 0:
        cap = resolve_lanyard_batch_capacity(order_item) if is_lanyard else 1
        plan = {
            "batch_capacity": cap,
            "calculated_batches": 0,
            "calculated_planned_quantity": 0,
            "calculated_expected_surplus": 0,
        }
        job_defaults = {
            "current_stage": ProductionStage.DISPATCH if is_lanyard else ProductionStage.READY_FOR_DISPATCH,
            "design_status": DesignStatus.COMPLETED,
            "design_approved_at": now,
            "design_completed_at": now,
            "printing_status": PrintingStatus.COMPLETED,
            "printing_completed_at": now,
            "batch_capacity": plan["batch_capacity"],
            "calculated_batches": 0,
            "calculated_planned_quantity": 0,
            "calculated_expected_surplus": 0,
            "planned_batches": 0,
            "planned_printing_quantity": 0,
            "expected_surplus_quantity": 0,
            "assembly_status": AssemblyStatus.COMPLETED if is_lanyard else AssemblyStatus.NOT_APPLICABLE,
            "is_assembly_ready": is_lanyard,
            "planned_assembly_quantity": 0,
            "completed_assembly_quantity": 0,
            "assembly_completed_at": now if is_lanyard else None,
            "making_location": MakingLocation.IN_OFFICE,
            "making_status": MakingStatus.COMPLETED,
            "making_completed_at": now,
            "is_production_completed": True,
            "production_completed_at": now,
            "is_ready_for_dispatch": True,
            "ready_for_packing_quantity": int(order_item.ordered_quantity),
        }
    elif is_lanyard:
        cap = resolve_lanyard_batch_capacity(order_item)
        plan = calculate_lanyard_batch_plan(required_qty, cap)
        job_defaults = {
            "current_stage": ProductionStage.PRINTING,
            "design_status": DesignStatus.COMPLETED,
            "design_approved_at": now,
            "design_completed_at": now,
            "printing_status": PrintingStatus.NOT_STARTED,
            "batch_capacity": plan["batch_capacity"],
            "calculated_batches": plan["calculated_batches"],
            "calculated_planned_quantity": plan["calculated_planned_quantity"],
            "calculated_expected_surplus": plan["calculated_expected_surplus"],
            "planned_batches": plan["calculated_batches"],
            "planned_printing_quantity": plan["calculated_planned_quantity"],
            "expected_surplus_quantity": plan["calculated_expected_surplus"],
            "assembly_status": AssemblyStatus.NOT_READY,
            "planned_assembly_quantity": required_qty,
            "making_location": MakingLocation.UNASSIGNED,
            "making_status": MakingStatus.NOT_STARTED,
        }
    else:
        plan = {
            "batch_capacity": 1,
            "calculated_batches": 1,
            "calculated_planned_quantity": required_qty,
            "calculated_expected_surplus": 0,
        }
        job_defaults = {
            "current_stage": ProductionStage.PRINTING,
            "design_status": DesignStatus.COMPLETED,
            "design_approved_at": now,
            "design_completed_at": now,
            "printing_status": PrintingStatus.NOT_STARTED,
            "batch_capacity": 1,
            "calculated_batches": 1,
            "calculated_planned_quantity": required_qty,
            "calculated_expected_surplus": 0,
            "planned_batches": 1,
            "planned_printing_quantity": required_qty,
            "expected_surplus_quantity": 0,
            "assembly_status": AssemblyStatus.NOT_APPLICABLE,
            "planned_assembly_quantity": 0,
            "making_location": MakingLocation.UNASSIGNED,
            "making_status": MakingStatus.NOT_STARTED,
        }

    auth_actor = actor if getattr(actor, "is_authenticated", False) else None

    job, created = ProductionJob.objects.get_or_create(
        order_item=order_item,
        defaults=job_defaults,
    )

    if created:
        summary_msg = (
            f"Covered '{order_item.item_name}' ({order_item.ordered_quantity} units) completely from previous order leftover."
            if required_qty == 0
            else (
                f"Initialized production job for '{order_item.item_name}' "
                f"(ordered {order_item.ordered_quantity}, carried over {order_item.allocated_from_surplus_quantity}, "
                f"to produce {required_qty})."
                if order_item.allocated_from_surplus_quantity > 0
                else f"Initialized production job for '{order_item.item_name}' ({required_qty} units)."
            )
        )
        ProductionStatusHistory.objects.create(
            production_job=job,
            stage="initialization",
            previous_status="",
            new_status=job.current_stage,
            changed_by=auth_actor,
            changed_by_username=getattr(auth_actor, "username", "") if auth_actor else "",
            summary=summary_msg,
        )
        if required_qty == 0:
            sync_order_and_item_from_production(job, actor=auth_actor)
    return job


def sync_order_and_item_from_production(job: ProductionJob, actor: Any = None) -> None:
    """Synchronize OrderItem.prepared_quantity, OrderItem.status, and derived Order.status."""
    order_item = job.order_item
    order = order_item.order

    if order.status == OrderStatus.CANCELLED:
        return

    # Update OrderItem.prepared_quantity to reflect completed production quantity
    new_prepared = job.quantity_completed
    new_item_status = order_item.status

    if job.is_production_completed:
        new_item_status = OrderItemStatus.COMPLETED
    elif (
        job.printing_status != PrintingStatus.NOT_STARTED
        or job.making_status != MakingStatus.NOT_STARTED
        or job.assembly_status not in {AssemblyStatus.NOT_APPLICABLE, AssemblyStatus.NOT_READY}
    ):
        if job.quantity_completed > 0:
            new_item_status = OrderItemStatus.PARTIALLY_COMPLETED
        else:
            new_item_status = OrderItemStatus.IN_PROGRESS
    elif order_item.dispatched_quantity == 0:
        new_item_status = (
            OrderItemStatus.PENDING
            if order.status == OrderStatus.DRAFT
            else OrderItemStatus.CONFIRMED
        )

    if order_item.prepared_quantity != new_prepared or order_item.status != new_item_status:
        order_item.prepared_quantity = new_prepared
        order_item.status = new_item_status
        order_item.save(update_fields=["prepared_quantity", "status", "updated_at"])

    # Derive parent Order status without forcing all items to advance together
    all_items = list(order.items.select_related("production_job").all())
    if not all_items:
        return

    all_prod_completed = all(
        getattr(it, "production_job", None) is not None and it.production_job.is_production_completed
        for it in all_items
    )
    any_prod_completed = any(
        getattr(it, "production_job", None) is not None and it.production_job.is_production_completed
        for it in all_items
    )
    any_prod_started = any(
        getattr(it, "production_job", None) is not None
        and (
            it.production_job.printing_status != PrintingStatus.NOT_STARTED
            or it.production_job.making_status != MakingStatus.NOT_STARTED
            or it.production_job.assembly_status
            not in {AssemblyStatus.NOT_APPLICABLE, AssemblyStatus.NOT_READY}
        )
        for it in all_items
    )

    auth_actor = actor if getattr(actor, "is_authenticated", False) else None
    previous_order_status = order.status
    target_order_status = previous_order_status

    if all_prod_completed and order.status in {
        OrderStatus.CONFIRMED,
        OrderStatus.IN_PROGRESS,
        OrderStatus.PARTIALLY_COMPLETED,
    }:
        target_order_status = OrderStatus.PARTIALLY_COMPLETED
        # Note: Full OrderStatus.COMPLETED awaits dispatch in Phase 4 unless all items are also dispatched
        if all(it.dispatched_quantity >= it.ordered_quantity for it in all_items):
            target_order_status = OrderStatus.COMPLETED
    elif any_prod_completed and order.status in {OrderStatus.CONFIRMED, OrderStatus.IN_PROGRESS}:
        target_order_status = OrderStatus.PARTIALLY_COMPLETED
    elif any_prod_started and order.status in {OrderStatus.CONFIRMED, OrderStatus.PARTIALLY_COMPLETED}:
        if not any_prod_completed and all(it.dispatched_quantity == 0 for it in all_items):
            target_order_status = OrderStatus.IN_PROGRESS
    elif not any_prod_started and not any_prod_completed and all(
        it.dispatched_quantity == 0 for it in all_items
    ):
        if order.status in {OrderStatus.IN_PROGRESS, OrderStatus.PARTIALLY_COMPLETED}:
            target_order_status = OrderStatus.CONFIRMED

    if target_order_status != previous_order_status:
        order.status = target_order_status
        order.updated_by = auth_actor
        order.save(update_fields=["status", "updated_by", "updated_at"])
        OrderStatusHistory.objects.create(
            order=order,
            previous_status=previous_order_status,
            new_status=target_order_status,
            changed_by=auth_actor,
            changed_by_username=getattr(auth_actor, "username", "") if auth_actor else "",
            reason="Automatically updated from item production progress.",
        )


def _ensure_order_eligible_for_production(
    job: ProductionJob,
    *,
    allow_completed: bool = False,
) -> None:
    order = job.order_item.order
    if order.status == OrderStatus.CANCELLED:
        raise DRFValidationError("Cannot perform production actions on a cancelled order.")
    if order.status == OrderStatus.DRAFT:
        raise DRFValidationError(
            "Order is currently in Draft status. Confirm the order before starting production."
        )
    if not allow_completed and job.is_production_completed:
        raise DRFValidationError(
            "Production is already marked completed for this item and cannot be modified."
        )


# =============================================================================
# STAGE 1: DESIGN SERVICES
# =============================================================================


@transaction.atomic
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
def override_lanyard_printing_plan(
    *,
    job: ProductionJob,
    planned_batches: int,
    planned_printing_quantity: int | None = None,
    override_reason: str,
    actor: Any = None,
    request: HttpRequest | None = None,
) -> ProductionJob:
    """Allow an authorized user to override the calculated lanyard batch plan while preserving original calculation."""
    _ensure_order_eligible_for_production(job)

    clean_reason = (override_reason or "").strip()
    if not clean_reason:
        raise DRFValidationError(
            {"override_reason": "A reason is required when overriding the calculated printing batch plan."}
        )
    if planned_batches < 1:
        raise DRFValidationError({"planned_batches": "Planned batches must be at least 1."})

    effective_qty = (
        int(planned_printing_quantity)
        if planned_printing_quantity is not None
        else int(planned_batches) * int(job.batch_capacity)
    )
    if effective_qty < job.required_quantity:
        raise DRFValidationError(
            {
                "planned_printing_quantity": (
                    f"Planned printing quantity ({effective_qty}) cannot be less than "
                    f"the customer required quantity ({job.required_quantity})."
                )
            }
        )

    auth_actor = actor if getattr(actor, "is_authenticated", False) else None
    prev_batches = job.planned_batches
    prev_qty = job.planned_printing_quantity

    job.planned_batches = int(planned_batches)
    job.planned_printing_quantity = effective_qty
    job.expected_surplus_quantity = max(0, effective_qty - job.required_quantity)
    job.is_plan_overridden = True
    job.plan_override_reason = clean_reason
    job.plan_overridden_by = auth_actor
    job.save()

    _log_production_history(
        job=job,
        stage="printing_plan",
        previous_status=f"{prev_batches} batches ({prev_qty})",
        new_status=f"{job.planned_batches} batches ({job.planned_printing_quantity})",
        summary=(
            f"Overrode printing batch plan for '{job.order_item.item_name}' "
            f"to {job.planned_batches} batches ({job.planned_printing_quantity} pcs)."
        ),
        actor=auth_actor,
        notes=clean_reason,
        metadata={
            "calculated_batches": job.calculated_batches,
            "calculated_planned_quantity": job.calculated_planned_quantity,
            "planned_batches": job.planned_batches,
            "planned_printing_quantity": job.planned_printing_quantity,
            "expected_surplus_quantity": job.expected_surplus_quantity,
            "override_reason": clean_reason,
        },
        request=request,
    )
    return job


def _recalculate_job_printing_totals(job: ProductionJob) -> None:
    """Recalculate total printed, rejected, and successful quantities from completed runs."""
    aggregates = job.printing_runs.filter(status=PrintingRunStatus.COMPLETED).aggregate(
        gross=models.Sum("actual_printed_quantity"),
        rejected=models.Sum("rejected_quantity"),
        successful=models.Sum("successful_quantity"),
    )
    job.total_printed_quantity = int(aggregates["gross"] or 0)
    job.total_rejected_quantity = int(aggregates["rejected"] or 0)
    job.successful_printed_quantity = int(aggregates["successful"] or 0)


@transaction.atomic
def create_printing_run(
    *,
    job: ProductionJob,
    validated_data: dict[str, Any],
    actor: Any = None,
    request: HttpRequest | None = None,
) -> PrintingRun:
    """Create a printing run for a ProductionJob (supports immediate completion or in-progress)."""
    _ensure_order_eligible_for_production(job)

    idempotency_key = (validated_data.get("idempotency_key") or "").strip() or None
    if idempotency_key:
        existing_run = PrintingRun.objects.filter(idempotency_key=idempotency_key).first()
        if existing_run is not None:
            return existing_run

    # Lock job row to allocate sequential run_number safely
    locked_job = ProductionJob.objects.select_for_update().get(pk=job.pk)
    last_run_num = (
        locked_job.printing_runs.aggregate(max_num=models.Max("run_number"))["max_num"] or 0
    )
    next_run_num = last_run_num + 1

    order_num_suffix = job.order_item.order.order_number.replace("ORD-", "")
    run_identifier = f"PRN-{order_num_suffix}-L{job.order_item.line_number}-R{next_run_num}"

    is_lanyard = job.order_item.category == ItemCategory.LANYARD
    planned_batches = int(validated_data.get("planned_batches") or 1)
    planned_quantity = int(
        validated_data.get("planned_quantity")
        or (planned_batches * job.batch_capacity if is_lanyard else job.required_quantity)
    )

    actual_printed = int(validated_data.get("actual_printed_quantity", 0))
    rejected = int(validated_data.get("rejected_quantity", 0))
    if "successful_quantity" in validated_data and validated_data["successful_quantity"] is not None:
        successful = int(validated_data["successful_quantity"])
    else:
        successful = max(0, actual_printed - rejected)

    mark_completed = bool(validated_data.get("complete_immediately", True))
    run_status = PrintingRunStatus.COMPLETED if mark_completed else PrintingRunStatus.IN_PROGRESS

    if mark_completed and actual_printed < 1:
        raise DRFValidationError(
            {"actual_printed_quantity": "Actual printed quantity must be at least 1 to complete a run."}
        )

    auth_actor = actor if getattr(actor, "is_authenticated", False) else None
    now = timezone.now()

    pending_placeholder = (
        locked_job.printing_runs.filter(
            status=PrintingRunStatus.IN_PROGRESS,
            actual_printed_quantity=0,
        )
        .order_by("-run_number")
        .first()
        if mark_completed
        else None
    )

    if pending_placeholder is not None:
        run = pending_placeholder
        run.planned_batches = planned_batches
        run.planned_quantity = max(1, planned_quantity)
        run.actual_printed_quantity = actual_printed
        run.rejected_quantity = rejected
        run.successful_quantity = successful
        run.status = PrintingRunStatus.COMPLETED
        run.completed_at = now
        if idempotency_key:
            run.idempotency_key = idempotency_key
        if auth_actor:
            run.responsible_user = auth_actor
            run.responsible_username = getattr(auth_actor, "username", "")
        run.notes = (validated_data.get("notes") or "").strip() or run.notes
    else:
        run = PrintingRun(
            production_job=locked_job,
            order_item=job.order_item,
            run_number=next_run_num,
            run_identifier=run_identifier,
            status=run_status,
            run_date=validated_data.get("run_date") or local_today(),
            completed_at=now if mark_completed else None,
            planned_batches=planned_batches,
            planned_quantity=planned_quantity,
            actual_printed_quantity=actual_printed,
            rejected_quantity=rejected,
            successful_quantity=successful,
            idempotency_key=idempotency_key,
            responsible_user=auth_actor,
            responsible_username=getattr(auth_actor, "username", "") if auth_actor else "",
            notes=(validated_data.get("notes") or "").strip(),
        )
    try:
        run.full_clean()
    except DjangoValidationError as exc:
        raise DRFValidationError(
            exc.message_dict if hasattr(exc, "message_dict") else exc.messages
        ) from exc
    run.save()

    # Update parent ProductionJob printing timestamps, status, and totals
    prev_print_status = locked_job.printing_status
    if locked_job.design_status != DesignStatus.COMPLETED:
        locked_job.design_status = DesignStatus.COMPLETED
        if not locked_job.design_approved_at:
            locked_job.design_approved_at = now
        if not locked_job.design_completed_at:
            locked_job.design_completed_at = now
    if not locked_job.printing_started_at:
        locked_job.printing_started_at = now
    if auth_actor:
        locked_job.printing_responsible = auth_actor
    if locked_job.current_stage == ProductionStage.DESIGN:
        locked_job.current_stage = ProductionStage.PRINTING

    _recalculate_job_printing_totals(locked_job)

    if locked_job.successful_printed_quantity >= locked_job.required_quantity:
        locked_job.printing_status = PrintingStatus.COMPLETED
        if not locked_job.printing_completed_at:
            locked_job.printing_completed_at = now
        # For lanyards, once printing meets required quantity, assembly can become ready
        if is_lanyard and locked_job.assembly_status == AssemblyStatus.NOT_READY:
            locked_job.assembly_status = AssemblyStatus.READY_FOR_ASSEMBLY
            locked_job.is_assembly_ready = True
            locked_job.current_stage = ProductionStage.ASSEMBLY
    elif locked_job.successful_printed_quantity > 0:
        locked_job.printing_status = PrintingStatus.PARTIALLY_PRINTED
    else:
        locked_job.printing_status = PrintingStatus.IN_PROGRESS

    locked_job.save()

    _log_production_history(
        job=locked_job,
        stage="printing",
        previous_status=prev_print_status,
        new_status=locked_job.printing_status,
        summary=(
            f"Recorded printing run {run.run_identifier}: "
            f"{run.successful_quantity} good, {run.rejected_quantity} rejected/wasted "
            f"(cumulative good: {locked_job.successful_printed_quantity}/{locked_job.required_quantity})."
        ),
        actor=auth_actor,
        notes=run.notes,
        metadata={
            "run_id": str(run.id),
            "run_identifier": run.run_identifier,
            "actual_printed_quantity": run.actual_printed_quantity,
            "rejected_quantity": run.rejected_quantity,
            "successful_quantity": run.successful_quantity,
            "cumulative_successful": locked_job.successful_printed_quantity,
        },
        request=request,
    )
    sync_order_and_item_from_production(locked_job, actor=auth_actor)
    return run


@transaction.atomic
def complete_printing_run(
    *,
    run: PrintingRun,
    actual_printed_quantity: int | None = None,
    rejected_quantity: int | None = None,
    successful_quantity: int | None = None,
    notes: str | None = None,
    actor: Any = None,
    request: HttpRequest | None = None,
) -> PrintingRun:
    """Complete an in-progress PrintingRun and lock it as an immutable historical record."""
    run = PrintingRun.objects.select_for_update().select_related("production_job__order_item__order").get(pk=run.pk)
    job = ProductionJob.objects.select_for_update().select_related("order_item__order").get(pk=run.production_job_id)
    _ensure_order_eligible_for_production(job)

    if run.status == PrintingRunStatus.COMPLETED:
        raise DRFValidationError(
            {"status": f"Printing run {run.run_identifier} is already completed and immutable."}
        )

    if actual_printed_quantity is not None:
        run.actual_printed_quantity = int(actual_printed_quantity)
    if rejected_quantity is not None:
        run.rejected_quantity = int(rejected_quantity)
    if successful_quantity is not None:
        run.successful_quantity = int(successful_quantity)
    else:
        run.successful_quantity = max(0, run.actual_printed_quantity - run.rejected_quantity)

    if run.actual_printed_quantity < 1:
        raise DRFValidationError(
            {"actual_printed_quantity": "Actual printed quantity must be at least 1 to complete a run."}
        )

    if notes is not None and notes.strip():
        run.notes = notes.strip()

    now = timezone.now()
    auth_actor = actor if getattr(actor, "is_authenticated", False) else None
    run.status = PrintingRunStatus.COMPLETED
    run.completed_at = now
    if auth_actor:
        run.responsible_user = auth_actor
        run.responsible_username = getattr(auth_actor, "username", "")

    try:
        run.full_clean()
    except DjangoValidationError as exc:
        raise DRFValidationError(
            exc.message_dict if hasattr(exc, "message_dict") else exc.messages
        ) from exc
    run.save()

    prev_print_status = job.printing_status
    _recalculate_job_printing_totals(job)
    is_lanyard = job.order_item.category == ItemCategory.LANYARD

    if job.successful_printed_quantity >= job.required_quantity:
        job.printing_status = PrintingStatus.COMPLETED
        if not job.printing_completed_at:
            job.printing_completed_at = now
        if is_lanyard and job.assembly_status == AssemblyStatus.NOT_READY:
            job.assembly_status = AssemblyStatus.READY_FOR_ASSEMBLY
            job.is_assembly_ready = True
            job.current_stage = ProductionStage.ASSEMBLY
    elif job.successful_printed_quantity > 0:
        job.printing_status = PrintingStatus.PARTIALLY_PRINTED

    job.save()

    _log_production_history(
        job=job,
        stage="printing",
        previous_status=prev_print_status,
        new_status=job.printing_status,
        summary=(
            f"Completed printing run {run.run_identifier}: "
            f"{run.successful_quantity} good, {run.rejected_quantity} rejected."
        ),
        actor=auth_actor,
        notes=run.notes,
        request=request,
    )
    sync_order_and_item_from_production(job, actor=auth_actor)
    return run


# =============================================================================
# STAGE 3 (LANYARDS): ASSEMBLY READINESS & PROGRESS SERVICES
# =============================================================================


def _ensure_lanyard_job(job: ProductionJob) -> None:
    if job.order_item.category != ItemCategory.LANYARD:
        raise DRFValidationError(
            {"category": "Assembly stage applies only to Lanyard items, not ID Card items."}
        )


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


# =============================================================================
# UNIFIED STEP 2: MAKING (IN OFFICE / BY LABOUR) SERVICES
# =============================================================================


_UNSET = object()


@transaction.atomic
def update_printing_status_quick(
    *,
    job: ProductionJob,
    printing_status: str,
    actor: Any = None,
    request: HttpRequest | None = None,
) -> ProductionJob:
    """Quick-toggle Printing status between not_started, in_progress, and completed."""
    _ensure_order_eligible_for_production(job)

    if printing_status not in {
        PrintingStatus.NOT_STARTED,
        PrintingStatus.IN_PROGRESS,
        PrintingStatus.COMPLETED,
    }:
        raise DRFValidationError(
            {"printing_status": "Printing status must be 'not_started', 'in_progress', or 'completed'."}
        )

    locked_job = ProductionJob.objects.select_for_update().get(pk=job.pk)
    auth_actor = actor if getattr(actor, "is_authenticated", False) else None
    is_lanyard = locked_job.order_item.category == ItemCategory.LANYARD
    prev_status = locked_job.printing_status
    now = timezone.now()

    if printing_status == PrintingStatus.COMPLETED:
        target_qty = (
            locked_job.planned_printing_quantity if is_lanyard else locked_job.required_quantity
        )
        remaining = max(0, target_qty - locked_job.successful_printed_quantity)
        if remaining > 0:
            batches = (
                max(1, -(-remaining // max(1, locked_job.batch_capacity or 30)))
                if is_lanyard
                else 1
            )
            create_printing_run(
                job=locked_job,
                validated_data={
                    "planned_batches": batches,
                    "planned_quantity": remaining,
                    "actual_printed_quantity": remaining,
                    "rejected_quantity": 0,
                    "complete_immediately": True,
                    "notes": "Marked printed from Order Workspace",
                },
                actor=auth_actor,
                request=request,
            )
            locked_job.refresh_from_db()
        else:
            locked_job.printing_status = PrintingStatus.COMPLETED
            if not locked_job.printing_completed_at:
                locked_job.printing_completed_at = now
            if is_lanyard and locked_job.assembly_status == AssemblyStatus.NOT_READY:
                locked_job.assembly_status = AssemblyStatus.READY_FOR_ASSEMBLY
                locked_job.is_assembly_ready = True
                locked_job.current_stage = ProductionStage.ASSEMBLY
            locked_job.save()
            sync_order_and_item_from_production(locked_job, actor=auth_actor)
        return locked_job

    # Reverting or setting in_progress / not_started
    if locked_job.order_item.dispatched_quantity > 0:
        raise DRFValidationError(
            "Cannot change printing status after items have already been dispatched."
        )
    if locked_job.is_production_completed or locked_job.making_status == MakingStatus.COMPLETED:
        raise DRFValidationError(
            "Mark Making as Not Done first before changing Printing status."
        )

    if printing_status == PrintingStatus.IN_PROGRESS:
        if prev_status == PrintingStatus.NOT_STARTED:
            planned_qty = max(
                1,
                locked_job.planned_printing_quantity if is_lanyard else locked_job.required_quantity,
            )
            planned_batches = max(1, locked_job.planned_batches) if is_lanyard else 1
            create_printing_run(
                job=locked_job,
                validated_data={
                    "planned_batches": planned_batches,
                    "planned_quantity": planned_qty,
                    "actual_printed_quantity": 0,
                    "rejected_quantity": 0,
                    "complete_immediately": False,
                    "notes": "Sent for printing",
                },
                actor=auth_actor,
                request=request,
            )
            locked_job.refresh_from_db()
        elif prev_status in {PrintingStatus.COMPLETED, PrintingStatus.PARTIALLY_PRINTED}:
            locked_job.printing_runs.all().delete()
            locked_job.total_printed_quantity = 0
            locked_job.total_rejected_quantity = 0
            locked_job.successful_printed_quantity = 0
            locked_job.printing_status = PrintingStatus.NOT_STARTED
            locked_job.printing_completed_at = None
            if is_lanyard:
                locked_job.assembly_status = AssemblyStatus.NOT_READY
                locked_job.is_assembly_ready = False
                locked_job.current_stage = ProductionStage.PRINTING
            locked_job.save()
            planned_qty = max(
                1,
                locked_job.planned_printing_quantity if is_lanyard else locked_job.required_quantity,
            )
            planned_batches = max(1, locked_job.planned_batches) if is_lanyard else 1
            create_printing_run(
                job=locked_job,
                validated_data={
                    "planned_batches": planned_batches,
                    "planned_quantity": planned_qty,
                    "actual_printed_quantity": 0,
                    "rejected_quantity": 0,
                    "complete_immediately": False,
                    "notes": "Re-opened printing",
                },
                actor=auth_actor,
                request=request,
            )
            locked_job.refresh_from_db()
        return locked_job

    # printing_status == PrintingStatus.NOT_STARTED
    locked_job.printing_runs.all().delete()
    locked_job.making_assignments.all().delete()
    locked_job.total_printed_quantity = 0
    locked_job.total_rejected_quantity = 0
    locked_job.successful_printed_quantity = 0
    locked_job.printing_status = PrintingStatus.NOT_STARTED
    locked_job.printing_started_at = None
    locked_job.printing_completed_at = None
    locked_job.making_location = ""
    locked_job.making_status = MakingStatus.NOT_STARTED
    locked_job.making_labourer = None
    locked_job.making_assigned_at = None
    locked_job.making_completed_at = None
    locked_job.is_production_completed = False
    locked_job.is_ready_for_dispatch = False
    locked_job.current_stage = ProductionStage.PRINTING
    if is_lanyard:
        locked_job.assembly_status = AssemblyStatus.NOT_READY
        locked_job.is_assembly_ready = False
    locked_job.save()

    if prev_status != PrintingStatus.NOT_STARTED:
        _log_production_history(
            job=locked_job,
            stage="printing",
            previous_status=prev_status,
            new_status=PrintingStatus.NOT_STARTED,
            summary=f"Reset printing for '{locked_job.order_item.item_name}' back to Not Started.",
            actor=auth_actor,
            request=request,
        )
    sync_order_and_item_from_production(locked_job, actor=auth_actor)
    return locked_job


@transaction.atomic
def update_making_stage(
    *,
    job: ProductionJob,
    making_location: str | None = None,
    making_status: str | None = None,
    making_labourer_id: Any = _UNSET,
    making_notes: str | None = None,
    completed_quantity: int | None = None,
    actor: Any = None,
    request: HttpRequest | None = None,
) -> ProductionJob:
    """Update Making mode (In Office vs By Labour), assigned labourer, and status (Not Started / In Progress / Done)."""
    order = job.order_item.order
    if order.status == OrderStatus.CANCELLED:
        raise DRFValidationError("Cannot update making stage on a cancelled order.")
    if order.status == OrderStatus.DRAFT:
        raise DRFValidationError(
            "Order is currently in Draft status. Confirm the order before starting production."
        )

    locked_job = ProductionJob.objects.select_for_update().get(pk=job.pk)
    auth_actor = actor if getattr(actor, "is_authenticated", False) else None
    now = timezone.now()
    is_lanyard = locked_job.order_item.category == ItemCategory.LANYARD

    prev_loc = locked_job.making_location
    prev_status = locked_job.making_status
    prev_labourer_id = locked_job.making_labourer_id

    if making_location is not None:
        if making_location not in {
            MakingLocation.UNASSIGNED,
            MakingLocation.IN_OFFICE,
            MakingLocation.BY_LABOUR,
        }:
            raise DRFValidationError(
                {"making_location": "Making location must be 'in_office' or 'by_labour'."}
            )
        locked_job.making_location = making_location
        if making_location in {MakingLocation.IN_OFFICE, MakingLocation.UNASSIGNED}:
            locked_job.making_labourer = None
            locked_job.making_assigned_at = None

    if making_labourer_id is not _UNSET:
        if making_labourer_id in (None, ""):
            locked_job.making_labourer = None
            locked_job.making_assigned_at = None
        else:
            if locked_job.making_location == MakingLocation.IN_OFFICE and making_location is None:
                locked_job.making_location = MakingLocation.BY_LABOUR
            elif not locked_job.making_location:
                locked_job.making_location = MakingLocation.BY_LABOUR

            try:
                labourer = Labourer.objects.get(pk=str(making_labourer_id).strip())
            except (Labourer.DoesNotExist, ValueError, DjangoValidationError) as exc:
                raise DRFValidationError(
                    {"making_labourer": "Selected labourer was not found."}
                ) from exc

            if labourer.is_archived or not labourer.is_active:
                if prev_labourer_id != labourer.id:
                    raise DRFValidationError(
                        {
                            "making_labourer": (
                                f"Labourer '{labourer.name}' is currently inactive and cannot be assigned."
                            )
                        }
                    )
            locked_job.making_labourer = labourer
            if prev_labourer_id != labourer.id or locked_job.making_assigned_at is None:
                locked_job.making_assigned_at = now

    if making_notes is not None:
        locked_job.making_notes = making_notes.strip()

    target_status = making_status if making_status is not None else locked_job.making_status
    if target_status not in {
        MakingStatus.NOT_STARTED,
        MakingStatus.IN_PROGRESS,
        MakingStatus.COMPLETED,
    }:
        raise DRFValidationError(
            {"making_status": "Making status must be 'not_started', 'in_progress', or 'completed'."}
        )

    if target_status != MakingStatus.COMPLETED and locked_job.is_production_completed:
        if locked_job.order_item.dispatched_quantity > 0:
            raise DRFValidationError(
                "Cannot mark making incomplete after units have already been dispatched. Set dispatched quantity to 0 first."
            )
        locked_job.making_status = target_status
        locked_job.making_completed_at = None
        locked_job.is_production_completed = False
        locked_job.production_completed_at = None
        locked_job.is_ready_for_dispatch = False
        locked_job.ready_for_packing_quantity = 0
        if is_lanyard:
            locked_job.assembly_status = (
                AssemblyStatus.IN_PROGRESS
                if target_status == MakingStatus.IN_PROGRESS
                else AssemblyStatus.READY_FOR_ASSEMBLY
            )
            locked_job.assembly_completed_at = None
            locked_job.completed_assembly_quantity = 0
            locked_job.current_stage = ProductionStage.ASSEMBLY
        else:
            locked_job.current_stage = ProductionStage.PRINTING
    elif target_status == MakingStatus.NOT_STARTED:
        locked_job.making_status = MakingStatus.NOT_STARTED
        if is_lanyard and locked_job.printing_status == PrintingStatus.COMPLETED:
            locked_job.assembly_status = AssemblyStatus.READY_FOR_ASSEMBLY
            locked_job.assembly_completed_at = None
            locked_job.completed_assembly_quantity = 0
    elif target_status == MakingStatus.IN_PROGRESS:
        if (
            locked_job.required_quantity > 0
            and locked_job.printing_status == PrintingStatus.NOT_STARTED
        ):
            raise DRFValidationError(
                {"printing_status": "Send or complete printing before starting making."}
            )
        if not locked_job.making_location:
            raise DRFValidationError(
                {"making_location": "Select In Office or By Labour before starting making."}
            )
        locked_job.making_status = MakingStatus.IN_PROGRESS
        if is_lanyard:
            locked_job.assembly_status = AssemblyStatus.IN_PROGRESS
            locked_job.is_assembly_ready = True
            if not locked_job.assembly_started_at:
                locked_job.assembly_started_at = now
            locked_job.current_stage = ProductionStage.ASSEMBLY
            if auth_actor:
                locked_job.assembly_responsible = auth_actor

    elif target_status == MakingStatus.COMPLETED:
        if locked_job.successful_printed_quantity < locked_job.required_quantity:
            raise DRFValidationError(
                {
                    "successful_printed_quantity": (
                        f"Cannot mark making done: printed quantity ({locked_job.successful_printed_quantity}) "
                        f"is less than required quantity ({locked_job.required_quantity})."
                    )
                }
            )
        if not locked_job.making_location:
            raise DRFValidationError(
                {"making_location": "Select whether making was done In Office or By Labour."}
            )
        locked_job.making_status = MakingStatus.COMPLETED
        locked_job.making_completed_at = now
        locked_job.printing_status = PrintingStatus.COMPLETED
        if not locked_job.printing_completed_at:
            locked_job.printing_completed_at = now

        if is_lanyard:
            final_qty = (
                int(completed_quantity)
                if completed_quantity is not None
                else max(locked_job.completed_assembly_quantity, locked_job.required_quantity)
            )
            if final_qty < locked_job.required_quantity or final_qty > locked_job.successful_printed_quantity:
                final_qty = locked_job.required_quantity
            if not locked_job.assembly_started_at:
                locked_job.assembly_started_at = now
            locked_job.assembly_completed_at = now
            locked_job.assembly_status = AssemblyStatus.COMPLETED
            locked_job.is_assembly_ready = True
            locked_job.completed_assembly_quantity = final_qty
            if auth_actor:
                locked_job.assembly_responsible = auth_actor
            locked_job.current_stage = ProductionStage.DISPATCH
        else:
            locked_job.current_stage = ProductionStage.READY_FOR_DISPATCH

        locked_job.is_production_completed = True
        locked_job.production_completed_at = now
        locked_job.is_ready_for_dispatch = True
        locked_job.ready_for_packing_quantity = int(locked_job.order_item.ordered_quantity)

    locked_job.save()

    # Keep MakingAssignment table in sync for single-mode or job-level status changes
    existing_assignments = list(locked_job.making_assignments.order_by("created_at"))
    target_qty = max(
        1,
        int(locked_job.required_quantity)
        if locked_job.required_quantity > 0
        else int(locked_job.order_item.ordered_quantity),
    )
    if not locked_job.making_location:
        locked_job.making_assignments.all().delete()
    elif len(existing_assignments) > 1 and making_status is not None and making_labourer_id is _UNSET:
        for asg in existing_assignments:
            asg.status = locked_job.making_status
            asg.completed_at = now if locked_job.making_status == MakingStatus.COMPLETED else None
            asg.save(update_fields=["status", "completed_at", "updated_at"])
    elif len(existing_assignments) <= 1 or (
        making_location == MakingLocation.IN_OFFICE and making_labourer_id in (_UNSET, None, "")
    ):
        if len(existing_assignments) == 1:
            asg = existing_assignments[0]
            asg.location = locked_job.making_location
            asg.labourer = locked_job.making_labourer
            asg.quantity = target_qty
            asg.status = locked_job.making_status
            asg.notes = locked_job.making_notes
            if locked_job.making_assigned_at:
                asg.assigned_at = locked_job.making_assigned_at
            asg.completed_at = locked_job.making_completed_at
            asg.save()
        else:
            locked_job.making_assignments.all().delete()
            MakingAssignment.objects.create(
                production_job=locked_job,
                location=locked_job.making_location,
                labourer=locked_job.making_labourer,
                quantity=target_qty,
                status=locked_job.making_status,
                notes=locked_job.making_notes,
                assigned_at=locked_job.making_assigned_at or now,
                completed_at=locked_job.making_completed_at,
            )

    loc_label = locked_job.get_making_location_display()
    if locked_job.making_location == MakingLocation.BY_LABOUR and locked_job.making_labourer_id:
        loc_label = f"Labour: {locked_job.making_labourer.name}"
    status_label = locked_job.get_making_status_display()
    summary = (
        f"Updated making for '{locked_job.order_item.item_name}': "
        f"{loc_label} ({status_label})."
    )
    if (
        prev_loc != locked_job.making_location
        or prev_status != locked_job.making_status
        or prev_labourer_id != locked_job.making_labourer_id
    ):
        _log_production_history(
            job=locked_job,
            stage="making",
            previous_status=f"{prev_loc or 'unassigned'}:{prev_status}",
            new_status=f"{locked_job.making_location or 'unassigned'}:{locked_job.making_status}",
            summary=summary,
            actor=auth_actor,
            notes=locked_job.making_notes,
            request=request,
        )
    sync_order_and_item_from_production(locked_job, actor=auth_actor)
    from apps.labour.services import sync_material_consumption_for_job

    sync_material_consumption_for_job(locked_job, actor=auth_actor)
    return locked_job


def _mark_all_making_assignments_completed(job: ProductionJob, now: Any) -> None:
    existing = list(job.making_assignments.all())
    if existing:
        job.making_assignments.exclude(status=MakingStatus.COMPLETED).update(
            status=MakingStatus.COMPLETED,
            completed_at=now,
            updated_at=now,
        )
    elif job.making_location:
        MakingAssignment.objects.create(
            production_job=job,
            location=job.making_location,
            labourer=job.making_labourer,
            quantity=max(1, _making_target_quantity(job)),
            status=MakingStatus.COMPLETED,
            notes=job.making_notes,
            assigned_at=job.making_assigned_at or now,
            completed_at=now,
        )
    from apps.labour.services import sync_material_consumption_for_job

    sync_material_consumption_for_job(job)


def _making_target_quantity(job: ProductionJob) -> int:
    return (
        int(job.required_quantity)
        if job.required_quantity > 0
        else int(job.order_item.ordered_quantity)
    )


def _sync_job_from_making_assignments(
    *,
    job: ProductionJob,
    actor: Any = None,
) -> ProductionJob:
    """Recompute ProductionJob making/completion flags from its MakingAssignment split rows."""
    assignments = list(job.making_assignments.select_related("labourer").order_by("created_at"))
    target_qty = _making_target_quantity(job)
    is_lanyard = job.order_item.category == ItemCategory.LANYARD
    now = timezone.now()
    auth_actor = actor if getattr(actor, "is_authenticated", False) else None

    if not assignments:
        job.making_location = MakingLocation.UNASSIGNED
        job.making_labourer = None
        job.making_status = MakingStatus.NOT_STARTED
        job.making_assigned_at = None
        job.making_completed_at = None
        job.is_production_completed = False
        job.production_completed_at = None
        job.is_ready_for_dispatch = False
        job.ready_for_packing_quantity = 0
        if is_lanyard:
            job.assembly_status = (
                AssemblyStatus.READY_FOR_ASSEMBLY
                if job.printing_status == PrintingStatus.COMPLETED
                else AssemblyStatus.NOT_READY
            )
            job.assembly_completed_at = None
            job.completed_assembly_quantity = 0
            job.current_stage = (
                ProductionStage.ASSEMBLY
                if job.printing_status == PrintingStatus.COMPLETED
                else ProductionStage.PRINTING
            )
        else:
            job.current_stage = ProductionStage.PRINTING
        job.save()
        sync_order_and_item_from_production(job, actor=auth_actor)
        from apps.labour.services import sync_material_consumption_for_job

        sync_material_consumption_for_job(job, actor=auth_actor)
        return job

    total_qty = sum(a.quantity for a in assignments)
    has_labour = any(a.location == MakingLocation.BY_LABOUR for a in assignments)
    distinct_labourers = {a.labourer_id for a in assignments if a.labourer_id}
    job.making_location = MakingLocation.BY_LABOUR if has_labour else MakingLocation.IN_OFFICE
    job.making_labourer_id = (
        next(iter(distinct_labourers))
        if len(assignments) == 1 and len(distinct_labourers) == 1
        else None
    )
    job.making_assigned_at = min(a.assigned_at for a in assignments)

    all_completed = total_qty >= target_qty and all(
        a.status == MakingStatus.COMPLETED for a in assignments
    )
    any_active_or_done = any(
        a.status in {MakingStatus.IN_PROGRESS, MakingStatus.COMPLETED} for a in assignments
    )
    completed_qty_sum = sum(a.quantity for a in assignments if a.status == MakingStatus.COMPLETED)

    if all_completed:
        job.making_status = MakingStatus.COMPLETED
        job.making_completed_at = now
        job.printing_status = PrintingStatus.COMPLETED
        if not job.printing_completed_at:
            job.printing_completed_at = now
        job.is_production_completed = True
        job.production_completed_at = job.production_completed_at or now
        job.is_ready_for_dispatch = True
        job.ready_for_packing_quantity = int(job.order_item.ordered_quantity)
        if is_lanyard:
            if not job.assembly_started_at:
                job.assembly_started_at = now
            job.assembly_completed_at = now
            job.assembly_status = AssemblyStatus.COMPLETED
            job.is_assembly_ready = True
            job.completed_assembly_quantity = max(job.completed_assembly_quantity, completed_qty_sum)
            job.current_stage = ProductionStage.DISPATCH
        else:
            job.current_stage = ProductionStage.READY_FOR_DISPATCH
    else:
        job.making_status = (
            MakingStatus.IN_PROGRESS if any_active_or_done else MakingStatus.NOT_STARTED
        )
        job.making_completed_at = None
        job.is_production_completed = False
        job.production_completed_at = None
        job.is_ready_for_dispatch = False
        job.ready_for_packing_quantity = 0
        if is_lanyard:
            job.assembly_status = (
                AssemblyStatus.IN_PROGRESS
                if job.making_status == MakingStatus.IN_PROGRESS
                else (
                    AssemblyStatus.READY_FOR_ASSEMBLY
                    if job.printing_status == PrintingStatus.COMPLETED
                    else AssemblyStatus.NOT_READY
                )
            )
            job.assembly_completed_at = None
            job.completed_assembly_quantity = completed_qty_sum
            job.current_stage = (
                ProductionStage.ASSEMBLY
                if job.printing_status == PrintingStatus.COMPLETED
                else ProductionStage.PRINTING
            )
        else:
            job.current_stage = ProductionStage.PRINTING

    job.save()
    sync_order_and_item_from_production(job, actor=auth_actor)
    from apps.labour.services import sync_material_consumption_for_job

    sync_material_consumption_for_job(job, actor=auth_actor)
    return job


@transaction.atomic
def set_making_assignments(
    *,
    job: ProductionJob,
    assignments_data: list[dict[str, Any]],
    actor: Any = None,
    request: HttpRequest | None = None,
) -> ProductionJob:
    """Assign/split Making across 1, 2, 3+ workers (Office and/or specific Labourers)."""
    _ensure_order_eligible_for_production(job)
    locked_job = ProductionJob.objects.select_for_update().get(pk=job.pk)

    if locked_job.order_item.dispatched_quantity > 0:
        raise DRFValidationError(
            "Cannot change making split assignments after items have already been dispatched."
        )
    if not isinstance(assignments_data, list) or len(assignments_data) == 0:
        raise DRFValidationError(
            {"assignments": "Provide at least one Office or Labour assignment."}
        )

    target_qty = _making_target_quantity(locked_job)
    existing_by_id = {str(a.id): a for a in locked_job.making_assignments.all()}
    existing_by_assignee = {
        (a.location, str(a.labourer_id) if a.labourer_id else ""): a
        for a in locked_job.making_assignments.all()
    }
    now = timezone.now()
    auth_actor = actor if getattr(actor, "is_authenticated", False) else None

    total_qty = 0
    rows_to_create: list[MakingAssignment] = []
    summary_parts: list[str] = []
    printing_started = (
        locked_job.printing_status != PrintingStatus.NOT_STARTED
        or locked_job.required_quantity == 0
    )
    printing_done = (
        locked_job.required_quantity == 0
        or locked_job.printing_status == PrintingStatus.COMPLETED
        or locked_job.successful_printed_quantity >= locked_job.required_quantity
    )

    for idx, raw in enumerate(assignments_data, start=1):
        if not isinstance(raw, dict):
            raise DRFValidationError({"assignments": f"Row {idx} must be an object."})
        loc = str(raw.get("location") or "").strip()
        if loc not in {MakingLocation.IN_OFFICE, MakingLocation.BY_LABOUR}:
            raise DRFValidationError(
                {"assignments": f"Row {idx}: location must be 'in_office' or 'by_labour'."}
            )
        try:
            qty = int(raw.get("quantity") or 0)
        except (ValueError, TypeError) as exc:
            raise DRFValidationError(
                {"assignments": f"Row {idx}: quantity must be a positive integer."}
            ) from exc
        if qty < 1:
            raise DRFValidationError(
                {"assignments": f"Row {idx}: quantity must be at least 1."}
            )

        total_qty += qty
        labourer: Labourer | None = None
        if loc == MakingLocation.BY_LABOUR:
            raw_lab = raw.get("labourer")
            if not raw_lab:
                raise DRFValidationError(
                    {"assignments": f"Row {idx}: select a labourer when mode is By Labour."}
                )
            try:
                labourer = Labourer.objects.get(pk=str(raw_lab).strip())
            except (Labourer.DoesNotExist, ValueError, DjangoValidationError) as exc:
                raise DRFValidationError(
                    {"assignments": f"Row {idx}: selected labourer was not found."}
                ) from exc
            if labourer.is_archived or not labourer.is_active:
                prev_match = existing_by_assignee.get((loc, str(labourer.id)))
                if prev_match is None:
                    raise DRFValidationError(
                        {"assignments": f"Labourer '{labourer.name}' is inactive."}
                    )

        prev_row = existing_by_id.get(str(raw.get("id") or "")) or existing_by_assignee.get(
            (loc, str(labourer.id) if labourer else "")
        )

        default_status = (
            prev_row.status
            if prev_row is not None
            else (MakingStatus.IN_PROGRESS if printing_started else MakingStatus.NOT_STARTED)
        )
        row_status = str(raw.get("status") or default_status).strip()
        if row_status not in {
            MakingStatus.NOT_STARTED,
            MakingStatus.IN_PROGRESS,
            MakingStatus.COMPLETED,
        }:
            raise DRFValidationError({"assignments": f"Row {idx}: invalid making status."})
        if row_status == MakingStatus.COMPLETED and not printing_done:
            raise DRFValidationError(
                {"assignments": "Complete printing before marking making done."}
            )
        if row_status == MakingStatus.IN_PROGRESS and not printing_started:
            row_status = MakingStatus.NOT_STARTED

        notes = str(raw.get("notes") or "").strip()
        rows_to_create.append(
            MakingAssignment(
                production_job=locked_job,
                location=loc,
                labourer=labourer,
                quantity=qty,
                status=row_status,
                notes=notes,
                assigned_at=prev_row.assigned_at if prev_row else now,
                completed_at=(
                    (prev_row.completed_at or now)
                    if row_status == MakingStatus.COMPLETED and prev_row
                    else (now if row_status == MakingStatus.COMPLETED else None)
                ),
            )
        )
        who = labourer.name if labourer else "In Office"
        summary_parts.append(f"{who}: {qty}")

    if total_qty > target_qty:
        raise DRFValidationError(
            {
                "assignments": (
                    f"Total assigned quantity ({total_qty}) cannot exceed required quantity ({target_qty})."
                )
            }
        )

    locked_job.making_assignments.all().delete()
    MakingAssignment.objects.bulk_create(rows_to_create)

    _sync_job_from_making_assignments(job=locked_job, actor=auth_actor)
    _log_production_history(
        job=locked_job,
        stage="making",
        previous_status="split",
        new_status=f"{locked_job.making_location}:{locked_job.making_status}",
        summary=(
            f"Assigned making for '{locked_job.order_item.item_name}' "
            f"({', '.join(summary_parts)})."
        ),
        actor=auth_actor,
        request=request,
    )
    return locked_job


@transaction.atomic
def update_single_making_assignment_status(
    *,
    assignment: MakingAssignment,
    target_status: str,
    actor: Any = None,
    request: HttpRequest | None = None,
) -> MakingAssignment:
    """Toggle Done / Not Done for an individual split MakingAssignment row."""
    locked_asg = (
        MakingAssignment.objects.select_for_update(of=("self",))
        .select_related("production_job__order_item__order", "labourer")
        .get(pk=assignment.pk)
    )
    locked_job = ProductionJob.objects.select_for_update().get(pk=locked_asg.production_job_id)
    _ensure_order_eligible_for_production(
        locked_job,
        allow_completed=(
            locked_asg.status == MakingStatus.COMPLETED
            and target_status != MakingStatus.COMPLETED
            and locked_job.order_item.dispatched_quantity == 0
        ),
    )

    if target_status not in {
        MakingStatus.NOT_STARTED,
        MakingStatus.IN_PROGRESS,
        MakingStatus.COMPLETED,
    }:
        raise DRFValidationError(
            {"status": "Status must be 'not_started', 'in_progress', or 'completed'."}
        )

    if (
        locked_asg.status == MakingStatus.COMPLETED
        and target_status != MakingStatus.COMPLETED
        and locked_job.order_item.dispatched_quantity > 0
    ):
        raise DRFValidationError(
            "Cannot mark incomplete after units have already been dispatched."
        )

    printing_done = (
        locked_job.required_quantity == 0
        or locked_job.printing_status == PrintingStatus.COMPLETED
        or locked_job.successful_printed_quantity >= locked_job.required_quantity
    )
    if target_status == MakingStatus.COMPLETED and not printing_done:
        raise DRFValidationError(
            {"printing_status": "Complete printing before marking making done."}
        )
    if (
        target_status == MakingStatus.IN_PROGRESS
        and locked_job.required_quantity > 0
        and locked_job.printing_status == PrintingStatus.NOT_STARTED
    ):
        raise DRFValidationError(
            {"printing_status": "Send or complete printing before starting making."}
        )

    prev = locked_asg.status
    now = timezone.now()
    auth_actor = actor if getattr(actor, "is_authenticated", False) else None
    locked_asg.status = target_status
    locked_asg.completed_at = now if target_status == MakingStatus.COMPLETED else None
    locked_asg.save(update_fields=["status", "completed_at", "updated_at"])

    _sync_job_from_making_assignments(job=locked_job, actor=auth_actor)

    who = locked_asg.labourer.name if locked_asg.labourer_id else "In Office"
    _log_production_history(
        job=locked_job,
        stage="making",
        previous_status=prev,
        new_status=target_status,
        summary=(
            f"Updated {who} ({locked_asg.quantity} pcs) for "
            f"'{locked_job.order_item.item_name}' to {locked_asg.get_status_display()}."
        ),
        actor=auth_actor,
        request=request,
    )
    return locked_asg
