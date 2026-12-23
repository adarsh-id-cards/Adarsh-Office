"""Shared production lifecycle helpers: job initialization, history logging, and order/item sync."""
from typing import Any

from django.db import transaction
from django.http import HttpRequest
from django.utils import timezone
from rest_framework.exceptions import ValidationError as DRFValidationError

from apps.audit_logs.services import record_audit_log
from apps.orders.models import ItemCategory, OrderItem, OrderItemStatus, OrderStatus, OrderStatusHistory

from ..models import (
    AssemblyStatus,
    DesignStatus,
    MakingLocation,
    MakingStatus,
    PrintingStatus,
    ProductionJob,
    ProductionStage,
    ProductionStatusHistory,
    calculate_lanyard_batch_plan,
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
    audit_action: str | None = None,
    stage_label: str | None = None,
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
    clean_action = (
        audit_action
        or f"PRODUCTION_{stage.upper()}_{new_status.replace(':', '_').upper()}"
    )
    audit_meta: dict[str, Any] = {
        "order_id": str(job.order_item.order_id),
        "order_number": job.order_item.order.order_number,
        "order_item_id": str(job.order_item_id),
        "item_name": job.order_item.item_name,
        "stage": stage,
        "previous_status": previous_status,
        "new_status": new_status,
        **(metadata or {}),
    }
    if stage_label:
        audit_meta["stage_label"] = stage_label
    record_audit_log(
        action=clean_action,
        module="production",
        summary=summary,
        actor=auth_actor,
        target_type="ProductionJob",
        target_id=str(job.id),
        metadata=audit_meta,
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
        if all((it.dispatched_quantity + it.nil_quantity) >= it.ordered_quantity for it in all_items):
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

def _ensure_lanyard_job(job: ProductionJob) -> None:
    if job.order_item.category != ItemCategory.LANYARD:
        raise DRFValidationError(
            {"category": "Assembly stage applies only to Lanyard items, not ID Card items."}
        )


def _making_target_quantity(job: ProductionJob) -> int:
    return (
        int(job.required_quantity)
        if job.required_quantity > 0
        else int(job.order_item.ordered_quantity)
    )


def _release_job_labour_material_links(job: ProductionJob) -> None:
    """Delete auto-consumed USED rows and detach manual GIVEN/RETURNED rows from a job.

    Preserves physical material handovers on the labourer's general ledger when a job is
    reverted from Fitting or switched from By Labour to In Office.
    """
    from apps.labour.models import MaterialTransactionType

    job.labour_material_transactions.filter(
        transaction_type=MaterialTransactionType.USED,
    ).delete()
    job.labour_material_transactions.exclude(
        transaction_type=MaterialTransactionType.USED,
    ).update(
        production_job=None,
        making_assignment=None,
    )


