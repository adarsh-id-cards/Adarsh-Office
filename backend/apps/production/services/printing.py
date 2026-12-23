"""Printing plan override, printing run lifecycle, and quick printing status services."""
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import models, transaction
from django.http import HttpRequest
from django.utils import timezone
from rest_framework.exceptions import ValidationError as DRFValidationError

from apps.orders.models import ItemCategory

from ..models import (
    AssemblyStatus,
    DesignStatus,
    MakingStatus,
    PrintingRun,
    PrintingRunStatus,
    PrintingStatus,
    ProductionJob,
    ProductionStage,
    local_today,
)
from .common import (
    _ensure_order_eligible_for_production,
    _log_production_history,
    _release_job_labour_material_links,
    sync_order_and_item_from_production,
)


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

    history_summary = (
        f"Moved '{locked_job.order_item.item_name}' ({locked_job.order_item.order.order_number}) to "
        f"{'2. At Fitting' if is_lanyard else '2. Making'}."
        if locked_job.printing_status == PrintingStatus.COMPLETED
        else f"Started 1. Printing on '{locked_job.order_item.item_name}' "
        f"({locked_job.order_item.order.order_number}) — {run.planned_quantity} pcs."
        if run.actual_printed_quantity == 0 and not mark_completed
        else f"Recorded printing run {run.run_identifier} on '{locked_job.order_item.item_name}' "
        f"({locked_job.order_item.order.order_number}): "
        f"{run.successful_quantity} good, {run.rejected_quantity} rejected/wasted."
    )
    stage_badge = (
        "2. At Fitting"
        if locked_job.printing_status == PrintingStatus.COMPLETED and is_lanyard
        else "2. Making"
        if locked_job.printing_status == PrintingStatus.COMPLETED
        else "1. Printing"
    )
    _log_production_history(
        job=locked_job,
        stage="printing",
        previous_status=prev_print_status,
        new_status=locked_job.printing_status,
        summary=history_summary,
        stage_label=stage_badge,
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
            if prev_status != PrintingStatus.COMPLETED:
                _log_production_history(
                    job=locked_job,
                    stage="printing",
                    previous_status=prev_status,
                    new_status=PrintingStatus.COMPLETED,
                    summary=(
                        f"Moved '{locked_job.order_item.item_name}' "
                        f"({locked_job.order_item.order.order_number}) to "
                        f"{'2. At Fitting' if is_lanyard else '2. Making'}."
                    ),
                    stage_label="2. At Fitting" if is_lanyard else "2. Making",
                    actor=auth_actor,
                    request=request,
                )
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
            locked_job.making_assignments.all().delete()
            _release_job_labour_material_links(locked_job)
            locked_job.total_printed_quantity = 0
            locked_job.total_rejected_quantity = 0
            locked_job.successful_printed_quantity = 0
            locked_job.printing_status = PrintingStatus.NOT_STARTED
            locked_job.printing_completed_at = None
            locked_job.making_location = ""
            locked_job.making_status = MakingStatus.NOT_STARTED
            locked_job.making_labourer = None
            locked_job.making_assigned_at = None
            locked_job.making_completed_at = None
            locked_job.is_production_completed = False
            locked_job.is_ready_for_dispatch = False
            if is_lanyard:
                locked_job.assembly_status = AssemblyStatus.NOT_READY
                locked_job.is_assembly_ready = False
                locked_job.completed_assembly_quantity = 0
                locked_job.assembly_completed_at = None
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
    _release_job_labour_material_links(locked_job)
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
            summary=(
                f"Reverted '{locked_job.order_item.item_name}' "
                f"({locked_job.order_item.order.order_number}) back to In Queue."
            ),
            stage_label="In Queue",
            audit_action="PRODUCTION_REVERTED_TO_QUEUE",
            actor=auth_actor,
            request=request,
        )
    sync_order_and_item_from_production(locked_job, actor=auth_actor)
    return locked_job
