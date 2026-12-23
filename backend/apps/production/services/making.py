"""Making stage assignment (In Office / By Labour / split assignments) and completion services."""
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.http import HttpRequest
from django.utils import timezone
from rest_framework.exceptions import ValidationError as DRFValidationError

from apps.labour.models import Labourer
from apps.orders.models import ItemCategory, OrderStatus

from ..models import (
    AssemblyStatus,
    MakingAssignment,
    MakingLocation,
    MakingStatus,
    PrintingStatus,
    ProductionJob,
    ProductionStage,
)
from .common import (
    _ensure_order_eligible_for_production,
    _log_production_history,
    _making_target_quantity,
    _release_job_labour_material_links,
    sync_order_and_item_from_production,
)


_UNSET = object()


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
            if prev_loc == MakingLocation.BY_LABOUR or prev_labourer_id is not None:
                locked_job.making_assignments.all().delete()
                _release_job_labour_material_links(locked_job)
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
        if is_lanyard and locked_job.making_location == MakingLocation.BY_LABOUR:
            current_assignments = list(locked_job.making_assignments.order_by("created_at"))
            has_assigned_labourer = bool(
                locked_job.making_labourer_id
                or any(
                    a.location == MakingLocation.BY_LABOUR and a.labourer_id is not None
                    for a in current_assignments
                )
            )
            if not has_assigned_labourer:
                raise DRFValidationError(
                    {
                        "making_status": (
                            "First assign a labourer and mark fitting received / completed "
                            "from the Send To Labour drawer before marking Ready to Dispatch."
                        )
                    }
                )
            if len(current_assignments) > 1 and any(
                a.status != MakingStatus.COMPLETED for a in current_assignments
            ):
                raise DRFValidationError(
                    {
                        "making_status": (
                            "First mark fitting received / completed for all split labourers "
                            "in the Send To Labour drawer before marking Ready to Dispatch."
                        )
                    }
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
    order_num = locked_job.order_item.order.order_number
    item_name = locked_job.order_item.item_name
    stage_title = "2. At Fitting" if is_lanyard else "2. Making"
    if locked_job.making_status == MakingStatus.COMPLETED:
        summary = f"Marked '{item_name}' ({order_num}) Ready to Dispatch ({loc_label})."
        stage_badge = "Dispatch Ready"
        audit_code = "PRODUCTION_READY_TO_DISPATCH"
    elif prev_status == MakingStatus.COMPLETED:
        summary = f"Reverted '{item_name}' ({order_num}) from Dispatch Ready back to {stage_title} ({loc_label})."
        stage_badge = stage_title
        audit_code = "PRODUCTION_REVERTED_TO_MAKING"
    else:
        summary = f"Assigned '{item_name}' ({order_num}) {stage_title}: {loc_label}."
        stage_badge = stage_title
        audit_code = (
            "PRODUCTION_FITTING_ASSIGNED"
            if locked_job.making_location == MakingLocation.BY_LABOUR
            else "PRODUCTION_OFFICE_FITTING"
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
            stage_label=stage_badge,
            audit_action=audit_code,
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
            f"Assigned '{locked_job.order_item.item_name}' "
            f"({locked_job.order_item.order.order_number}) fitting: {', '.join(summary_parts)}."
        ),
        stage_label="Labour Assigned",
        audit_action="PRODUCTION_LABOUR_ASSIGNED",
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
    order_num = locked_job.order_item.order.order_number
    is_done_now = target_status == MakingStatus.COMPLETED
    _log_production_history(
        job=locked_job,
        stage="making",
        previous_status=prev,
        new_status=target_status,
        summary=(
            f"{'Marked' if is_done_now else 'Reopened'} {who} ({locked_asg.quantity} pcs) for "
            f"'{locked_job.order_item.item_name}' ({order_num}) — "
            f"{'Dispatch Ready' if locked_job.is_ready_for_dispatch else ('Received' if is_done_now else 'At Fitting')}."
        ),
        stage_label=(
            "Dispatch Ready"
            if locked_job.is_ready_for_dispatch
            else ("Worker Received" if is_done_now else "Reopened Fitting")
        ),
        audit_action=(
            "PRODUCTION_READY_TO_DISPATCH"
            if locked_job.is_ready_for_dispatch
            else ("PRODUCTION_WORKER_RECEIVED" if is_done_now else "PRODUCTION_WORKER_REOPENED")
        ),
        actor=auth_actor,
        request=request,
    )
    return locked_asg
