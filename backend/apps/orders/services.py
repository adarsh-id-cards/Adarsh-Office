"""Transactional business services for Order creation, Replacements, and Lifecycle transitions."""
import uuid
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import F
from django.http import HttpRequest
from django.utils.text import slugify
from rest_framework.exceptions import ValidationError as DRFValidationError

from apps.audit_logs.services import record_audit_log
from apps.catalog.models import CatalogCategory, CatalogOption
from apps.clients.models import Client, clean_display_client_name, normalize_client_name
from apps.common.utils import collapse_whitespace

from .models import (
    AccessoryRequirement,
    AttachmentParty,
    ItemCategory,
    Order,
    OrderAudience,
    OrderItem,
    OrderItemStatus,
    OrderSequence,
    OrderStatus,
    OrderStatusHistory,
    OrderType,
)


def resolve_or_create_client_inline(
    *,
    client_id: str | None = None,
    client_name: str | None = None,
    actor: Any = None,
    request: HttpRequest | None = None,
) -> tuple[Client, bool]:
    """Resolve an existing client by ID or normalized name, or create inline atomically.

    Returns `(client, was_created_inline)`.
    """
    if client_id:
        client = Client.objects.filter(pk=client_id).first()
        if client is None:
            raise DRFValidationError({"client_id": "Selected client does not exist."})
        if client.is_archived:
            raise DRFValidationError(
                {"client_id": f"Client '{client.name}' is archived and cannot receive new orders."}
            )
        return client, False

    raw_name = clean_display_client_name(client_name or "")
    normalized = normalize_client_name(raw_name)
    if not normalized:
        raise DRFValidationError(
            {"client": "Either an existing client or a new client name must be provided."}
        )

    existing = Client.objects.filter(normalized_name=normalized).first()
    if existing is not None:
        if existing.is_archived:
            raise DRFValidationError(
                {
                    "client_name": (
                        f"Client '{existing.name}' already exists but is currently archived. "
                        "Unarchive the client first."
                    )
                }
            )
        return existing, False

    client = Client.objects.create(
        name=raw_name,
        created_by=actor if getattr(actor, "is_authenticated", False) else None,
    )
    record_audit_log(
        action="CLIENT_CREATED_INLINE",
        module="clients",
        summary=f"Created client '{client.name}' inline during order creation.",
        actor=actor,
        target_type="Client",
        target_id=str(client.id),
        request=request,
    )
    return client, True


def _resolve_or_create_card_type_option(custom_name: str) -> CatalogOption | None:
    """Keep any custom ID card type entered during order create/edit synced as a unique Items option."""
    clean_name = collapse_whitespace(custom_name)
    if not clean_name:
        return None
    existing = CatalogOption.objects.filter(
        category=CatalogCategory.CARD_TYPE,
        name__iexact=clean_name,
    ).first()
    if existing is not None:
        if existing.is_archived:
            existing.is_archived = False
            existing.archived_at = None
            existing.archived_by = None
            existing.archive_reason = ""
            existing.save(update_fields=["is_archived", "archived_at", "archived_by", "archive_reason"])
        return existing
    base_slug = slugify(clean_name)[:32] or "card"
    return CatalogOption.objects.create(
        category=CatalogCategory.CARD_TYPE,
        code=f"custom_card_type_{base_slug}_{uuid.uuid4().hex[:6]}",
        name=clean_name,
        applicable_to="id_card",
        sort_order=100,
    )


def _create_order_item_from_data(
    *,
    order: Order,
    line_number: int,
    item_data: dict[str, Any],
) -> OrderItem:
    """Validate and persist a single OrderItem and its many-to-many accessories."""
    accessory_ids = item_data.pop("accessory_ids", None) or []

    category = item_data.get("category")
    holder_req = item_data.get("holder_requirement", AccessoryRequirement.NOT_SELECTED)
    hook_req = item_data.get("hook_requirement", AccessoryRequirement.NOT_SELECTED)

    if category == ItemCategory.ID_CARD:
        hook_req = AccessoryRequirement.NOT_REQUIRED
        item_data["hook_option"] = None
        item_data["lanyard_size_option"] = None
        item_data["lanyard_design_requirements"] = ""
        item_data["lanyard_printing_specs"] = ""
        if not item_data.get("card_type_option") and item_data.get("card_type_custom_name"):
            item_data["card_type_option"] = _resolve_or_create_card_type_option(
                item_data["card_type_custom_name"]
            )
    elif category == ItemCategory.LANYARD:
        item_data["card_orientation"] = ""
        item_data["card_printing"] = ""
        item_data["card_type_option"] = None
        item_data["card_type_custom_name"] = ""

    if holder_req != AccessoryRequirement.REQUIRED:
        item_data["holder_option"] = None
    if hook_req != AccessoryRequirement.REQUIRED:
        item_data["hook_option"] = None

    item = OrderItem(
        order=order,
        line_number=line_number,
        item_name=item_data.get("item_name", ""),
        category=category,
        status= (
            OrderItemStatus.CONFIRMED
            if order.status == OrderStatus.CONFIRMED
            else OrderItemStatus.PENDING
        ),
        original_item=item_data.get("original_item"),
        replacement_reason=item_data.get("replacement_reason", ""),
        replacement_reason_notes=item_data.get("replacement_reason_notes", ""),
        ordered_quantity=item_data.get("ordered_quantity", 0),
        allocated_from_surplus_quantity=item_data.get("allocated_from_surplus_quantity", 0),
        prepared_quantity=item_data.get("prepared_quantity", 0),
        dispatched_quantity=item_data.get("dispatched_quantity", 0),
        card_orientation=item_data.get("card_orientation", ""),
        card_printing=item_data.get("card_printing", ""),
        card_type_option=item_data.get("card_type_option"),
        card_type_custom_name=item_data.get("card_type_custom_name", ""),
        lanyard_size_option=item_data.get("lanyard_size_option"),
        lanyard_design_requirements=item_data.get("lanyard_design_requirements", ""),
        lanyard_printing_specs=item_data.get("lanyard_printing_specs", ""),
        holder_requirement=holder_req,
        holder_option=item_data.get("holder_option"),
        hook_requirement=hook_req,
        hook_option=item_data.get("hook_option"),
        attachment_party=item_data.get("attachment_party", AttachmentParty.NOT_APPLICABLE),
        extra_specifications=item_data.get("extra_specifications") or {},
        notes=item_data.get("notes", ""),
    )
    try:
        item.full_clean()
    except DjangoValidationError as exc:
        raise DRFValidationError(exc.message_dict if hasattr(exc, "message_dict") else exc.messages) from exc

    item.save()

    if accessory_ids:
        accessories = list(
            CatalogOption.objects.active().filter(
                id__in=accessory_ids,
                category=CatalogCategory.ACCESSORY,
            )
        )
        if len(accessories) != len(set(accessory_ids)):
            raise DRFValidationError(
                {"accessory_ids": "One or more selected accessories are invalid or archived."}
            )
        item.accessories.set(accessories)

    from apps.production.services import ensure_production_job_for_item

    ensure_production_job_for_item(item, actor=order.created_by)

    return item


@transaction.atomic
def create_original_order(
    *,
    validated_data: dict[str, Any],
    actor: Any = None,
    request: HttpRequest | None = None,
) -> Order:
    """Create an Original Order and all of its items inside a single atomic transaction."""
    idempotency_key = (validated_data.get("idempotency_key") or "").strip() or None
    if idempotency_key:
        existing_order = Order.objects.filter(idempotency_key=idempotency_key).first()
        if existing_order is not None:
            return existing_order

    items_data = validated_data.get("items") or []
    if not items_data:
        raise DRFValidationError({"items": "An order must contain at least one item."})

    client, created_inline = resolve_or_create_client_inline(
        client_id=validated_data.get("client_id"),
        client_name=validated_data.get("client_name"),
        actor=actor,
        request=request,
    )

    parent_order: Order | None = validated_data.get("original_order")
    if parent_order is not None:
        if parent_order.client_id != client.id:
            raise DRFValidationError(
                {"original_order": "Previous order must belong to the same client."}
            )
        if parent_order.status == OrderStatus.CANCELLED:
            raise DRFValidationError(
                {"original_order": "Cannot continue from a cancelled order."}
            )

    initial_status = validated_data.get("status", OrderStatus.CONFIRMED)
    if initial_status not in {OrderStatus.DRAFT, OrderStatus.CONFIRMED}:
        raise DRFValidationError(
            {"status": "New orders can only be created in Draft or Confirmed status."}
        )

    order_number = OrderSequence.get_next_order_number()
    auth_actor = actor if getattr(actor, "is_authenticated", False) else None

    order = Order(
        order_number=order_number,
        order_type=OrderType.ORIGINAL,
        audience_type=validated_data.get("audience_type") or OrderAudience.STUDENT,
        client=client,
        original_order=parent_order,
        order_date=validated_data.get("order_date") or Order._meta.get_field("order_date").get_default(),
        expected_completion_date=validated_data.get("expected_completion_date"),
        status=initial_status,
        notes=validated_data.get("notes", ""),
        idempotency_key=idempotency_key,
        created_by=auth_actor,
        updated_by=auth_actor,
    )
    try:
        order.full_clean()
    except DjangoValidationError as exc:
        raise DRFValidationError(exc.message_dict if hasattr(exc, "message_dict") else exc.messages) from exc
    order.save()

    for idx, raw_item in enumerate(items_data, start=1):
        item_payload = dict(raw_item)
        source_item: OrderItem | None = item_payload.get("original_item")
        requested_carry = int(item_payload.pop("allocate_from_surplus_quantity", 0) or 0)
        auto_carry = bool(item_payload.pop("use_remaining_surplus", False))

        if source_item is not None:
            if parent_order is None or source_item.order_id != parent_order.id:
                raise DRFValidationError(
                    {
                        "items": (
                            f"Line {idx}: Linked item '{source_item.item_name}' does not belong "
                            "to the selected previous order."
                        )
                    }
                )
            # Lock parent item so concurrent continuation orders cannot double-spend leftover stock
            locked_source = OrderItem.objects.select_for_update().get(pk=source_item.pk)
            avail = locked_source.available_surplus_quantity
            if auto_carry and requested_carry == 0:
                requested_carry = min(int(item_payload.get("ordered_quantity", 0)), avail)
            if requested_carry > int(item_payload.get("ordered_quantity", 0)):
                raise DRFValidationError(
                    {
                        "items": (
                            f"Line {idx}: Carryover quantity ({requested_carry}) cannot exceed "
                            f"ordered quantity ({item_payload.get('ordered_quantity', 0)})."
                        )
                    }
                )
            if requested_carry > avail:
                raise DRFValidationError(
                    {
                        "items": (
                            f"Line {idx}: Only {avail} remaining unit(s) are available on "
                            f"{parent_order.order_number} ({locked_source.item_name})."
                        )
                    }
                )
            item_payload["original_item"] = locked_source
            item_payload["allocated_from_surplus_quantity"] = requested_carry
        elif requested_carry > 0:
            raise DRFValidationError(
                {
                    "items": (
                        f"Line {idx}: Select a previous order item to carry over remaining stock."
                    )
                }
            )
        else:
            item_payload["allocated_from_surplus_quantity"] = 0

        _create_order_item_from_data(
            order=order,
            line_number=idx,
            item_data=item_payload,
        )

    history_reason = (
        f"Created as continuation of {parent_order.order_number}."
        if parent_order is not None
        else "Initial order created."
    )
    OrderStatusHistory.objects.create(
        order=order,
        previous_status="",
        new_status=order.status,
        changed_by=auth_actor,
        changed_by_username=getattr(auth_actor, "username", "") if auth_actor else "",
        reason=history_reason,
    )

    record_audit_log(
        action="ORDER_CREATED",
        module="orders",
        summary=(
            f"Created continuation order {order.order_number} (from {parent_order.order_number}) "
            f"for '{client.name}' with {len(items_data)} item(s)."
            if parent_order is not None
            else f"Created order {order.order_number} for '{client.name}' with {len(items_data)} item(s)."
        ),
        actor=auth_actor,
        target_type="Order",
        target_id=str(order.id),
        metadata={
            "order_number": order.order_number,
            "order_type": order.order_type,
            "audience_type": order.audience_type,
            "stage_label": "Order Created",
            "continued_from_order_number": parent_order.order_number if parent_order else None,
            "client_id": str(client.id),
            "client_created_inline": created_inline,
            "item_count": len(items_data),
        },
        request=request,
    )

    return order


@transaction.atomic
def create_replacement_order(
    *,
    original_order: Order,
    validated_data: dict[str, Any],
    actor: Any = None,
    request: HttpRequest | None = None,
) -> Order:
    """Create a linked Replacement Order referencing an Original Order and its original items."""
    if original_order.order_type != OrderType.ORIGINAL:
        raise DRFValidationError(
            {"original_order": "Replacements must be created against an Original Order."}
        )
    if original_order.status == OrderStatus.CANCELLED:
        raise DRFValidationError(
            {"original_order": "Cannot create a replacement for a cancelled order."}
        )

    # Verify optional client_id matches original_order.client_id if supplied
    supplied_client_id = validated_data.get("client_id")
    if supplied_client_id and str(supplied_client_id) != str(original_order.client_id):
        raise DRFValidationError(
            {"client_id": "Replacement order client must match the original order's client."}
        )

    idempotency_key = (validated_data.get("idempotency_key") or "").strip() or None
    if idempotency_key:
        existing_order = Order.objects.filter(idempotency_key=idempotency_key).first()
        if existing_order is not None:
            return existing_order

    items_data = validated_data.get("items") or []
    if not items_data:
        raise DRFValidationError(
            {"items": "A replacement order must include at least one replacement item."}
        )

    initial_status = validated_data.get("status", OrderStatus.CONFIRMED)
    if initial_status not in {OrderStatus.DRAFT, OrderStatus.CONFIRMED}:
        raise DRFValidationError(
            {"status": "Replacement orders can only be created in Draft or Confirmed status."}
        )

    order_number = OrderSequence.get_next_order_number()
    auth_actor = actor if getattr(actor, "is_authenticated", False) else None

    replacement_order = Order(
        order_number=order_number,
        order_type=OrderType.REPLACEMENT,
        audience_type=original_order.audience_type,
        client=original_order.client,
        original_order=original_order,
        order_date=validated_data.get("order_date") or Order._meta.get_field("order_date").get_default(),
        expected_completion_date=validated_data.get("expected_completion_date"),
        status=initial_status,
        notes=validated_data.get("notes", ""),
        idempotency_key=idempotency_key,
        created_by=auth_actor,
        updated_by=auth_actor,
    )
    try:
        replacement_order.full_clean()
    except DjangoValidationError as exc:
        raise DRFValidationError(exc.message_dict if hasattr(exc, "message_dict") else exc.messages) from exc
    replacement_order.save()

    for idx, raw_item in enumerate(items_data, start=1):
        original_item: OrderItem | None = raw_item.get("original_item")
        if original_item is None:
            raise DRFValidationError(
                {"items": f"Line {idx}: 'original_item_id' is required for replacement items."}
            )
        if original_item.order_id != original_order.id:
            raise DRFValidationError(
                {
                    "items": (
                        f"Line {idx}: Selected item '{original_item.item_name}' does not belong "
                        f"to original order {original_order.order_number}."
                    )
                }
            )

        # Inherit product category and specification defaults from the original item
        inherited_payload: dict[str, Any] = {
            "item_name": (raw_item.get("item_name") or "").strip() or f"{original_item.item_name} (Replacement)",
            "category": original_item.category,
            "original_item": original_item,
            "replacement_reason": raw_item.get("replacement_reason", ""),
            "replacement_reason_notes": raw_item.get("replacement_reason_notes", ""),
            "ordered_quantity": raw_item.get("ordered_quantity", 0),
            "prepared_quantity": 0,
            "dispatched_quantity": 0,
            "card_orientation": raw_item.get("card_orientation") or original_item.card_orientation,
            "card_printing": raw_item.get("card_printing") or original_item.card_printing,
            "card_type_option": raw_item.get("card_type_option", original_item.card_type_option),
            "card_type_custom_name": (
                raw_item.get("card_type_custom_name")
                if "card_type_custom_name" in raw_item
                else original_item.card_type_custom_name
            ),
            "lanyard_size_option": raw_item.get("lanyard_size_option", original_item.lanyard_size_option),
            "lanyard_design_requirements": (
                raw_item.get("lanyard_design_requirements")
                if "lanyard_design_requirements" in raw_item
                else original_item.lanyard_design_requirements
            ),
            "lanyard_printing_specs": (
                raw_item.get("lanyard_printing_specs")
                if "lanyard_printing_specs" in raw_item
                else original_item.lanyard_printing_specs
            ),
            "holder_requirement": raw_item.get("holder_requirement") or original_item.holder_requirement,
            "holder_option": raw_item.get("holder_option", original_item.holder_option),
            "hook_requirement": raw_item.get("hook_requirement") or original_item.hook_requirement,
            "hook_option": raw_item.get("hook_option", original_item.hook_option),
            "attachment_party": raw_item.get("attachment_party") or original_item.attachment_party,
            "accessory_ids": (
                raw_item["accessory_ids"]
                if "accessory_ids" in raw_item
                else list(original_item.accessories.values_list("id", flat=True))
            ),
            "extra_specifications": raw_item.get("extra_specifications") or original_item.extra_specifications,
            "notes": raw_item.get("notes", ""),
        }
        created_rep_item = _create_order_item_from_data(
            order=replacement_order,
            line_number=idx,
            item_data=inherited_payload,
        )

        surplus_alloc_qty = int(raw_item.get("allocate_from_surplus_quantity") or 0)
        if surplus_alloc_qty > 0:
            raise DRFValidationError(
                {
                    "items": (
                        f"Line {idx}: Surplus pool allocation is not available in this workspace."
                    )
                }
            )

    OrderStatusHistory.objects.create(
        order=replacement_order,
        previous_status="",
        new_status=replacement_order.status,
        changed_by=auth_actor,
        changed_by_username=getattr(auth_actor, "username", "") if auth_actor else "",
        reason=f"Replacement order created referencing {original_order.order_number}.",
    )

    record_audit_log(
        action="REPLACEMENT_ORDER_CREATED",
        module="orders",
        summary=(
            f"Created replacement order {replacement_order.order_number} "
            f"for original order {original_order.order_number}."
        ),
        actor=auth_actor,
        target_type="Order",
        target_id=str(replacement_order.id),
        metadata={
            "order_number": replacement_order.order_number,
            "original_order_id": str(original_order.id),
            "original_order_number": original_order.order_number,
            "client_id": str(original_order.client_id),
            "item_count": len(items_data),
        },
        request=request,
    )

    return replacement_order


@transaction.atomic
def transition_order_status(
    *,
    order: Order,
    target_status: str,
    reason: str = "",
    actor: Any = None,
    request: HttpRequest | None = None,
) -> Order:
    """Execute a controlled order lifecycle transition with history and audit logging."""
    order = Order.objects.select_for_update().get(pk=order.pk)
    clean_reason = (reason or "").strip()

    if order.status == target_status:
        raise DRFValidationError({"status": f"Order is already in '{order.get_status_display()}' status."})

    if not order.can_transition_to(target_status):
        raise DRFValidationError(
            {
                "status": (
                    f"Cannot transition order from '{order.get_status_display()}' "
                    f"to '{dict(OrderStatus.choices).get(target_status, target_status)}'."
                )
            }
        )

    if target_status == OrderStatus.CANCELLED:
        if not clean_reason:
            raise DRFValidationError(
                {"reason": "A cancellation reason is required when cancelling an order."}
            )
        order_items = list(order.items.select_related("production_job").all())
        if any(it.dispatched_quantity > 0 for it in order_items):
            raise DRFValidationError(
                {"status": "Cannot cancel an order that already has dispatched items."}
            )
        if any(it.carried_out_surplus_quantity > 0 for it in order_items):
            raise DRFValidationError(
                {"status": "Cannot cancel an order whose leftover stock is allocated to a continuation order."}
            )

    previous_status = order.status
    auth_actor = actor if getattr(actor, "is_authenticated", False) else None

    order.status = target_status
    order.updated_by = auth_actor
    update_fields = ["status", "updated_by", "updated_at"]
    if target_status == OrderStatus.CANCELLED:
        order.cancel_reason = clean_reason
        update_fields.append("cancel_reason")

    order.save(update_fields=update_fields)

    # Synchronize item statuses for major order transitions
    item_status_map = {
        OrderStatus.CONFIRMED: OrderItemStatus.CONFIRMED,
        OrderStatus.IN_PROGRESS: OrderItemStatus.IN_PROGRESS,
        OrderStatus.PARTIALLY_COMPLETED: OrderItemStatus.PARTIALLY_COMPLETED,
        OrderStatus.COMPLETED: OrderItemStatus.COMPLETED,
        OrderStatus.CANCELLED: OrderItemStatus.CANCELLED,
    }
    if target_status in item_status_map:
        order.items.exclude(status=OrderItemStatus.CANCELLED).update(
            status=item_status_map[target_status]
        )

    if target_status == OrderStatus.CANCELLED:
        from apps.labour.models import LabourMaterialTransaction, MaterialTransactionType

        LabourMaterialTransaction.objects.filter(
            production_job__order_item__order=order,
            transaction_type=MaterialTransactionType.USED,
        ).delete()

    OrderStatusHistory.objects.create(
        order=order,
        previous_status=previous_status,
        new_status=target_status,
        changed_by=auth_actor,
        changed_by_username=getattr(auth_actor, "username", "") if auth_actor else "",
        reason=clean_reason,
    )

    action_code = (
        "ORDER_CANCELLED"
        if target_status == OrderStatus.CANCELLED
        else "ORDER_CONFIRMED"
        if target_status == OrderStatus.CONFIRMED
        else "ORDER_STATUS_CHANGED"
    )
    record_audit_log(
        action=action_code,
        module="orders",
        summary=f"Order {order.order_number} transitioned from {previous_status} to {target_status}.",
        actor=auth_actor,
        target_type="Order",
        target_id=str(order.id),
        metadata={
            "order_number": order.order_number,
            "previous_status": previous_status,
            "new_status": target_status,
            "reason": clean_reason,
        },
        request=request,
    )

    return order


@transaction.atomic
def sync_order_status_after_item_dispatch(
    *,
    item: OrderItem,
    actor: Any = None,
) -> None:
    """Synchronize item status and parent order lifecycle status when dispatched/nil quantity changes."""
    order = Order.objects.select_for_update().get(pk=item.order_id)
    if order.status in {OrderStatus.DRAFT, OrderStatus.CANCELLED}:
        return

    item_job = getattr(item, "production_job", None)
    is_item_prod_done = bool(item_job is not None and item_job.is_production_completed)
    is_item_prod_started = bool(
        item_job is not None
        and (
            item_job.printing_status != "not_started"
            or item_job.making_status != "not_started"
            or item_job.assembly_status not in {"not_applicable", "not_ready"}
        )
    )

    new_item_status = item.status
    if item.dispatched_quantity + item.nil_quantity >= item.ordered_quantity:
        new_item_status = OrderItemStatus.COMPLETED
    elif item.dispatched_quantity > 0:
        new_item_status = OrderItemStatus.PARTIALLY_COMPLETED
    elif is_item_prod_done:
        new_item_status = OrderItemStatus.COMPLETED
    elif is_item_prod_started:
        new_item_status = OrderItemStatus.IN_PROGRESS
    else:
        new_item_status = OrderItemStatus.CONFIRMED

    if new_item_status != item.status:
        item.status = new_item_status
        item.save(update_fields=["status", "updated_at"])

    all_items = list(order.items.select_related("production_job").all())
    if not all_items:
        return

    all_dispatched = all(
        (it.dispatched_quantity + it.nil_quantity) >= it.ordered_quantity for it in all_items
    )
    any_dispatched = any(it.dispatched_quantity > 0 for it in all_items)
    all_prod_completed = all(
        getattr(it, "production_job", None) is None or it.production_job.is_production_completed
        for it in all_items
    )
    any_prod_completed = any(
        getattr(it, "production_job", None) is not None and it.production_job.is_production_completed
        for it in all_items
    )
    any_prod_started = any(
        getattr(it, "production_job", None) is not None
        and (
            it.production_job.printing_status != "not_started"
            or it.production_job.making_status != "not_started"
            or it.production_job.assembly_status not in {"not_applicable", "not_ready"}
        )
        for it in all_items
    )

    previous_status = order.status
    target_status = previous_status

    if all_dispatched and all_prod_completed:
        target_status = OrderStatus.COMPLETED
    elif any_dispatched or any_prod_completed:
        target_status = OrderStatus.PARTIALLY_COMPLETED
    elif any_prod_started:
        target_status = OrderStatus.IN_PROGRESS
    else:
        target_status = OrderStatus.CONFIRMED

    if target_status != previous_status:
        auth_actor = actor if getattr(actor, "is_authenticated", False) else None
        order.status = target_status
        order.updated_by = auth_actor
        order.save(update_fields=["status", "updated_by", "updated_at"])
        OrderStatusHistory.objects.create(
            order=order,
            previous_status=previous_status,
            new_status=target_status,
            changed_by=auth_actor,
            changed_by_username=getattr(auth_actor, "username", "") if auth_actor else "",
            reason=(
                "All order items completed and dispatched."
                if target_status == OrderStatus.COMPLETED
                else "Reverted dispatch quantities and restored active status."
                if previous_status == OrderStatus.COMPLETED
                else "Updated from item dispatch progress."
            ),
        )


def compute_order_stage(order: Order) -> dict[str, str]:
    """Derive a human-friendly operational stage from an order and its item production jobs."""
    if order.status == OrderStatus.CANCELLED:
        return {"stage_key": "cancelled", "stage_label": "Cancelled"}
    if order.status == OrderStatus.DRAFT:
        return {"stage_key": "draft", "stage_label": "Draft"}

    items = list(order.items.all())
    if not items:
        return {"stage_key": "in_queue", "stage_label": "In Queue"}

    if order.status == OrderStatus.COMPLETED or all(
        (it.dispatched_quantity + it.nil_quantity) >= it.ordered_quantity for it in items
    ):
        return {"stage_key": "completed", "stage_label": "Completed"}

    any_dispatched = any(it.dispatched_quantity > 0 for it in items)
    all_making_done = True
    any_making_stage = False
    any_printing_active = False

    for it in items:
        job = getattr(it, "production_job", None)
        is_carried_only = (
            job is not None
            and job.required_quantity == 0
            and it.allocated_from_surplus_quantity > 0
        )
        is_printing_done = is_carried_only or (
            job is not None
            and (
                job.printing_status == "completed"
                or (job.required_quantity > 0 and job.successful_printed_quantity >= job.required_quantity)
            )
        )
        is_printing_active = (
            job is not None
            and not is_printing_done
            and job.printing_status in {"in_progress", "partially_printed"}
        )
        is_making_done = job is not None and (
            job.making_status == "completed"
            or job.is_production_completed
            or job.is_ready_for_dispatch
        )
        is_making_active = job is not None and not is_making_done and (
            job.making_status == "in_progress" or is_printing_done
        )

        if not is_making_done:
            all_making_done = False
        if is_making_active or is_making_done:
            any_making_stage = True
        if is_printing_active:
            any_printing_active = True

    if all_making_done:
        if any_dispatched:
            return {"stage_key": "partial_dispatch", "stage_label": "Partial Dispatch"}
        return {"stage_key": "ready_to_dispatch", "stage_label": "Ready to Dispatch"}

    if any_dispatched:
        return {"stage_key": "partial_dispatch", "stage_label": "Partial Dispatch"}

    if any_making_stage:
        return {"stage_key": "in_making", "stage_label": "At Making"}

    if any_printing_active:
        return {"stage_key": "in_printing", "stage_label": "In Printing"}

    return {"stage_key": "in_queue", "stage_label": "In Queue"}


def _empty_audience_bucket() -> dict[str, Any]:
    return {
        "total": 0,
        "id_cards": 0,
        "lanyards": 0,
        "order_numbers": [],
    }


def _empty_audience_breakdown() -> dict[str, dict[str, Any]]:
    return {
        OrderAudience.STUDENT: _empty_audience_bucket(),
        OrderAudience.STAFF: _empty_audience_bucket(),
        OrderAudience.OTHER: _empty_audience_bucket(),
    }


def get_pending_remaining_by_client_summary(client_id: str | None = None) -> dict[str, Any]:
    """Aggregate all active unfulfilled order quantities by client and order, highest remaining first."""
    pending_items = (
        OrderItem.objects.select_related("order", "order__client")
        .prefetch_related("order__items__production_job")
        .exclude(order__status__in=[OrderStatus.COMPLETED, OrderStatus.CANCELLED])
        .filter(ordered_quantity__gt=F("dispatched_quantity") + F("nil_quantity"))
        .order_by("-order__order_date", "-order__created_at", "line_number")
    )
    if client_id:
        pending_items = pending_items.filter(order__client_id=client_id)

    clients_map: dict[str, dict[str, Any]] = {}
    total_remaining = 0
    total_id_cards = 0
    total_lanyards = 0
    order_ids_seen: set[str] = set()

    for item in pending_items:
        remaining = item.remaining_quantity
        if remaining <= 0:
            continue

        order = item.order
        client = order.client
        c_id = str(client.id)
        order_id = str(order.id)
        is_card = item.category == ItemCategory.ID_CARD
        is_lanyard = item.category == ItemCategory.LANYARD
        audience = order.audience_type or OrderAudience.STUDENT
        pjob = getattr(item, "production_job", None)
        is_ready = bool(
            (pjob is not None and (pjob.is_ready_for_dispatch or pjob.is_production_completed))
            or order.status == OrderStatus.PARTIALLY_COMPLETED
        )

        total_remaining += remaining
        if is_card:
            total_id_cards += remaining
        elif is_lanyard:
            total_lanyards += remaining
        order_ids_seen.add(order_id)

        client_entry = clients_map.get(c_id)
        if client_entry is None:
            client_entry = {
                "client_id": c_id,
                "client_name": client.name,
                "client_is_archived": client.is_archived,
                "total_remaining_quantity": 0,
                "id_card_remaining_quantity": 0,
                "lanyard_remaining_quantity": 0,
                "ready_total_quantity": 0,
                "ready_id_card_quantity": 0,
                "ready_lanyard_quantity": 0,
                "ready_by_audience": _empty_audience_breakdown(),
                "pending_orders_count": 0,
                "orders_map": {},
            }
            clients_map[c_id] = client_entry

        client_entry["total_remaining_quantity"] += remaining
        if is_card:
            client_entry["id_card_remaining_quantity"] += remaining
        elif is_lanyard:
            client_entry["lanyard_remaining_quantity"] += remaining
        if is_ready:
            client_entry["ready_total_quantity"] += remaining
            if is_card:
                client_entry["ready_id_card_quantity"] += remaining
            elif is_lanyard:
                client_entry["ready_lanyard_quantity"] += remaining
            bucket = client_entry["ready_by_audience"].get(audience)
            if bucket is not None:
                bucket["total"] += remaining
                if is_card:
                    bucket["id_cards"] += remaining
                elif is_lanyard:
                    bucket["lanyards"] += remaining
                if order.order_number not in bucket["order_numbers"]:
                    bucket["order_numbers"].append(order.order_number)

        orders_map: dict[str, dict[str, Any]] = client_entry["orders_map"]
        order_entry = orders_map.get(order_id)
        if order_entry is None:
            stage = compute_order_stage(order)
            order_entry = {
                "id": order_id,
                "order_number": order.order_number,
                "order_type": order.order_type,
                "order_type_label": order.get_order_type_display(),
                "audience_type": audience,
                "audience_type_label": order.get_audience_type_display(),
                "order_date": order.order_date.isoformat(),
                "status": order.status,
                "status_label": order.get_status_display(),
                "stage_key": stage["stage_key"],
                "stage_label": stage["stage_label"],
                "total_remaining_quantity": 0,
                "id_card_remaining_quantity": 0,
                "lanyard_remaining_quantity": 0,
                "ready_remaining_quantity": 0,
                "items": [],
            }
            orders_map[order_id] = order_entry
            client_entry["pending_orders_count"] += 1

        order_entry["total_remaining_quantity"] += remaining
        if is_card:
            order_entry["id_card_remaining_quantity"] += remaining
        elif is_lanyard:
            order_entry["lanyard_remaining_quantity"] += remaining
        if is_ready:
            order_entry["ready_remaining_quantity"] += remaining

        order_entry["items"].append(
            {
                "id": str(item.id),
                "item_name": item.item_name,
                "category": item.category,
                "category_label": item.get_category_display(),
                "ordered_quantity": item.ordered_quantity,
                "dispatched_quantity": item.dispatched_quantity,
                "remaining_quantity": remaining,
                "is_ready_in_office": is_ready,
            }
        )

    clients_list: list[dict[str, Any]] = []
    ready_total = 0
    ready_id_cards = 0
    ready_lanyards = 0
    ready_by_audience = _empty_audience_breakdown()
    for client_entry in clients_map.values():
        orders_map = client_entry.pop("orders_map")
        sorted_orders = sorted(
            orders_map.values(),
            key=lambda o: (-o["total_remaining_quantity"], o["order_date"], o["order_number"]),
        )
        client_entry["orders"] = sorted_orders
        clients_list.append(client_entry)

    # Compute office-ready totals (items ready for dispatch or already partially dispatched)
    ready_items_qs = (
        OrderItem.objects.select_related("order", "production_job")
        .exclude(order__status__in=[OrderStatus.CANCELLED, OrderStatus.DRAFT])
        .filter(ordered_quantity__gt=F("dispatched_quantity") + F("nil_quantity"))
    )
    if client_id:
        ready_items_qs = ready_items_qs.filter(order__client_id=client_id)

    for ritem in ready_items_qs:
        rem = ritem.remaining_quantity
        if rem <= 0:
            continue
        pjob = getattr(ritem, "production_job", None)
        is_ready = bool(
            (pjob is not None and (pjob.is_ready_for_dispatch or pjob.is_production_completed))
            or ritem.order.status == OrderStatus.PARTIALLY_COMPLETED
        )
        if not is_ready:
            continue
        ready_total += rem
        audience = ritem.order.audience_type or OrderAudience.STUDENT
        aud_bucket = ready_by_audience.get(audience)
        if ritem.category == ItemCategory.ID_CARD:
            ready_id_cards += rem
            if aud_bucket is not None:
                aud_bucket["id_cards"] += rem
        elif ritem.category == ItemCategory.LANYARD:
            ready_lanyards += rem
            if aud_bucket is not None:
                aud_bucket["lanyards"] += rem
        if aud_bucket is not None:
            aud_bucket["total"] += rem
            if ritem.order.order_number not in aud_bucket["order_numbers"]:
                aud_bucket["order_numbers"].append(ritem.order.order_number)

    clients_list.sort(
        key=lambda c: (
            -c["total_remaining_quantity"],
            -c["id_card_remaining_quantity"],
            c["client_name"].lower(),
        )
    )

    return {
        "total_remaining_quantity": total_remaining,
        "total_id_card_remaining": total_id_cards,
        "total_lanyard_remaining": total_lanyards,
        "office_ready_totals": {
            "total": ready_total,
            "id_cards": ready_id_cards,
            "lanyards": ready_lanyards,
            "by_audience": ready_by_audience,
        },
        "client_count": len(clients_list),
        "order_count": len(order_ids_seen),
        "clients": clients_list,
    }


def _cleanup_labour_transactions_for_items(item_ids: list[Any]) -> None:
    """Delete auto-consumed USED rows and detach manual GIVEN/RETURNED rows before item/order deletion.

    Preserves manual raw-material handovers on the labourer ledger while restoring auto-consumed stock.
    """
    from apps.labour.models import LabourMaterialTransaction, MaterialTransactionType

    if not item_ids:
        return
    LabourMaterialTransaction.objects.filter(
        production_job__order_item_id__in=item_ids,
        transaction_type=MaterialTransactionType.USED,
    ).delete()
    LabourMaterialTransaction.objects.filter(
        production_job__order_item_id__in=item_ids,
    ).exclude(
        transaction_type=MaterialTransactionType.USED,
    ).update(
        production_job=None,
        making_assignment=None,
    )


def _sync_order_status_from_remaining_items(order: Order, actor: Any = None) -> None:
    """Re-evaluate parent Order lifecycle status after one of its items is removed."""
    if order.status in {OrderStatus.DRAFT, OrderStatus.CANCELLED}:
        return
    remaining_items = list(order.items.select_related("production_job").all())
    if not remaining_items:
        return

    all_dispatched = all(
        (it.dispatched_quantity + it.nil_quantity) >= it.ordered_quantity
        for it in remaining_items
    )
    any_dispatched = any(it.dispatched_quantity > 0 for it in remaining_items)
    any_prod_started = any(
        getattr(it, "production_job", None) is not None
        and (
            it.production_job.printing_status != "not_started"
            or it.production_job.making_status != "not_started"
            or it.production_job.is_production_completed
        )
        for it in remaining_items
    )
    all_prod_completed = all(
        getattr(it, "production_job", None) is None
        or it.production_job.is_production_completed
        for it in remaining_items
    )

    if all_dispatched and all_prod_completed:
        target_status = OrderStatus.COMPLETED
    elif any_dispatched:
        target_status = OrderStatus.PARTIALLY_COMPLETED
    elif any_prod_started:
        target_status = OrderStatus.IN_PROGRESS
    else:
        target_status = OrderStatus.CONFIRMED

    if target_status != order.status:
        prev_status = order.status
        auth_actor = actor if getattr(actor, "is_authenticated", False) else None
        order.status = target_status
        order.updated_by = auth_actor
        order.save(update_fields=["status", "updated_by", "updated_at"])
        OrderStatusHistory.objects.create(
            order=order,
            previous_status=prev_status,
            new_status=target_status,
            changed_by=auth_actor,
            changed_by_username=getattr(auth_actor, "username", "") if auth_actor else "",
            reason="Synchronized after order item deletion.",
        )


@transaction.atomic
def delete_order(
    *,
    order: Order,
    actor: Any = None,
    request: HttpRequest | None = None,
) -> dict[str, Any]:
    """Safely delete an Order and its dependent items/production jobs with linkage protection."""
    locked_order = (
        Order.objects.select_for_update()
        .select_related("client")
        .get(pk=order.pk)
    )
    child_order_numbers = sorted(
        set(
            Order.objects.filter(original_order_id=locked_order.id).values_list(
                "order_number", flat=True
            )
        )
        | set(
            OrderItem.objects.filter(original_item__order_id=locked_order.id)
            .exclude(order_id=locked_order.id)
            .values_list("order__order_number", flat=True)
        )
    )
    if child_order_numbers:
        joined = ", ".join(child_order_numbers)
        raise DRFValidationError(
            {
                "detail": (
                    f"Cannot delete {locked_order.order_number} because linked order(s) "
                    f"({joined}) reference it. Delete linked order(s) first."
                )
            }
        )

    items_snapshot = list(
        locked_order.items.values("id", "item_name", "category", "ordered_quantity")
    )
    item_ids = [row["id"] for row in items_snapshot]
    _cleanup_labour_transactions_for_items(item_ids)

    order_id_str = str(locked_order.id)
    order_number = locked_order.order_number
    client_name = locked_order.client.name
    auth_actor = actor if getattr(actor, "is_authenticated", False) else None

    locked_order.delete()

    record_audit_log(
        action="ORDER_DELETED",
        module="orders",
        summary=f"Deleted order {order_number} for '{client_name}' ({len(items_snapshot)} item(s)).",
        actor=auth_actor,
        target_type="Order",
        target_id=order_id_str,
        metadata={
            "order_number": order_number,
            "client_name": client_name,
            "items": [
                {
                    "item_name": r["item_name"],
                    "category": r["category"],
                    "ordered_quantity": r["ordered_quantity"],
                }
                for r in items_snapshot
            ],
        },
        request=request,
    )
    return {
        "deleted_order_id": order_id_str,
        "order_number": order_number,
    }


@transaction.atomic
def delete_order_item(
    *,
    item: OrderItem,
    actor: Any = None,
    request: HttpRequest | None = None,
) -> dict[str, Any]:
    """Safely delete a single OrderItem; if it is the last item on the order, deletes the order too."""
    locked_item = (
        OrderItem.objects.select_for_update()
        .select_related("order", "order__client")
        .get(pk=item.pk)
    )
    locked_order = (
        Order.objects.select_for_update()
        .select_related("client")
        .get(pk=locked_item.order_id)
    )

    linked_item_orders = sorted(
        set(
            OrderItem.objects.filter(original_item_id=locked_item.id)
            .exclude(order_id=locked_order.id)
            .values_list("order__order_number", flat=True)
        )
    )
    if linked_item_orders:
        joined = ", ".join(linked_item_orders)
        raise DRFValidationError(
            {
                "detail": (
                    f"Cannot delete '{locked_item.item_name}' from {locked_order.order_number} "
                    f"because linked order(s) ({joined}) reference it."
                )
            }
        )

    other_items_count = locked_order.items.exclude(pk=locked_item.pk).count()
    item_id_str = str(locked_item.id)
    item_name = locked_item.item_name
    item_qty = locked_item.ordered_quantity
    order_id_str = str(locked_order.id)
    order_number = locked_order.order_number
    client_name = locked_order.client.name
    auth_actor = actor if getattr(actor, "is_authenticated", False) else None

    if other_items_count == 0:
        # Deleting the only item on the order deletes the parent order atomically
        child_order_numbers = sorted(
            set(
                Order.objects.filter(original_order_id=locked_order.id).values_list(
                    "order_number", flat=True
                )
            )
        )
        if child_order_numbers:
            joined = ", ".join(child_order_numbers)
            raise DRFValidationError(
                {
                    "detail": (
                        f"Cannot delete the last item on {order_number} because linked order(s) "
                        f"({joined}) reference this order."
                    )
                }
            )
        _cleanup_labour_transactions_for_items([locked_item.id])
        locked_order.delete()
        record_audit_log(
            action="ORDER_DELETED",
            module="orders",
            summary=(
                f"Deleted last item '{item_name}' ({item_qty} pcs) and removed empty order "
                f"{order_number} for '{client_name}'."
            ),
            actor=auth_actor,
            target_type="Order",
            target_id=order_id_str,
            metadata={
                "order_number": order_number,
                "client_name": client_name,
                "deleted_item_id": item_id_str,
                "item_name": item_name,
                "ordered_quantity": item_qty,
                "deleted_order": True,
            },
            request=request,
        )
        return {
            "deleted_item_id": item_id_str,
            "deleted_order": True,
            "order_id": order_id_str,
            "order_number": order_number,
        }

    _cleanup_labour_transactions_for_items([locked_item.id])
    locked_item.delete()
    _sync_order_status_from_remaining_items(locked_order, actor=auth_actor)

    record_audit_log(
        action="ORDER_ITEM_DELETED",
        module="orders",
        summary=(
            f"Deleted item '{item_name}' ({item_qty} pcs) from order "
            f"{order_number} for '{client_name}'."
        ),
        actor=auth_actor,
        target_type="OrderItem",
        target_id=item_id_str,
        metadata={
            "order_id": order_id_str,
            "order_number": order_number,
            "client_name": client_name,
            "item_name": item_name,
            "ordered_quantity": item_qty,
            "deleted_order": False,
        },
        request=request,
    )
    return {
        "deleted_item_id": item_id_str,
        "deleted_order": False,
        "order_id": order_id_str,
        "order_number": order_number,
    }


@transaction.atomic
def update_order_with_items(
    *,
    order: Order,
    validated_data: dict[str, Any],
    actor: Any = None,
    request: HttpRequest | None = None,
) -> Order:
    """Update order metadata and edit/add ID Card or Lanyard line items atomically."""
    from apps.production.services.common import (
        calculate_lanyard_batch_plan,
        ensure_production_job_for_item,
        resolve_lanyard_batch_capacity,
    )

    locked_order = (
        Order.objects.select_for_update()
        .select_related("client")
        .get(pk=order.pk)
    )
    if locked_order.status == OrderStatus.CANCELLED:
        raise DRFValidationError({"detail": "Cannot edit a cancelled order."})

    auth_actor = actor if getattr(actor, "is_authenticated", False) else None
    change_descriptions: list[str] = []
    updated_top_fields: list[str] = []

    for field in ("order_date", "expected_completion_date", "notes"):
        if field in validated_data and validated_data[field] != getattr(locked_order, field):
            setattr(locked_order, field, validated_data[field])
            updated_top_fields.append(field)
            if field == "notes":
                change_descriptions.append("remarks")
            elif field == "order_date":
                change_descriptions.append("order date")
            elif field == "expected_completion_date":
                change_descriptions.append("due date")

    items_payload = validated_data.get("items")
    if items_payload is not None:
        existing_items = list(locked_order.items.select_for_update().order_by("line_number"))
        by_id = {str(it.id): it for it in existing_items}
        by_category = {it.category: it for it in existing_items}

        for raw_item in items_payload:
            item_data = dict(raw_item)
            raw_id = item_data.pop("id", None)
            accessory_ids = item_data.pop("accessory_ids", None)
            category = item_data["category"]

            target: OrderItem | None = None
            if raw_id is not None:
                target = by_id.get(str(raw_id))
                if target is None:
                    raise DRFValidationError(
                        {"items": "One or more edited items do not belong to this order."}
                    )
            else:
                target = by_category.get(category)

            if target is None:
                # Add a new ID Card or Lanyard line to this existing order
                if not item_data.get("item_name"):
                    item_data["item_name"] = (
                        "ID Cards" if category == ItemCategory.ID_CARD else "Lanyards"
                    )
                next_line = max((it.line_number for it in existing_items), default=0) + 1
                created_item = _create_order_item_from_data(
                    order=locked_order,
                    line_number=next_line,
                    item_data={**item_data, "accessory_ids": accessory_ids or []},
                )
                existing_items.append(created_item)
                by_id[str(created_item.id)] = created_item
                by_category[created_item.category] = created_item
                change_descriptions.append(
                    f"added {created_item.item_name} ({created_item.ordered_quantity} pcs)"
                )
                continue

            new_qty = int(item_data["ordered_quantity"])
            min_allowed = target.dispatched_quantity + target.nil_quantity
            if new_qty < min_allowed:
                raise DRFValidationError(
                    {
                        "items": (
                            f"{target.item_name}: Quantity ({new_qty}) cannot be less than "
                            f"already dispatched/nil ({min_allowed})."
                        )
                    }
                )
            if new_qty < target.allocated_from_surplus_quantity:
                raise DRFValidationError(
                    {
                        "items": (
                            f"{target.item_name}: Quantity ({new_qty}) cannot be less than "
                            f"surplus carryover ({target.allocated_from_surplus_quantity})."
                        )
                    }
                )

            old_qty = target.ordered_quantity
            if item_data.get("item_name"):
                target.item_name = item_data["item_name"]

            holder_req = item_data.get("holder_requirement", target.holder_requirement)
            hook_req = item_data.get("hook_requirement", target.hook_requirement)
            target.ordered_quantity = new_qty

            if target.category == ItemCategory.ID_CARD:
                target.card_orientation = item_data.get(
                    "card_orientation", target.card_orientation
                )
                target.card_printing = item_data.get("card_printing", target.card_printing)
                if "card_type_option" in item_data:
                    target.card_type_option = item_data["card_type_option"]
                if "card_type_custom_name" in item_data:
                    target.card_type_custom_name = item_data["card_type_custom_name"]
                if not target.card_type_option and target.card_type_custom_name:
                    target.card_type_option = _resolve_or_create_card_type_option(
                        target.card_type_custom_name
                    )
                target.holder_requirement = holder_req
                target.holder_option = (
                    item_data.get("holder_option")
                    if holder_req == AccessoryRequirement.REQUIRED
                    else None
                )
            else:
                if "lanyard_size_option" in item_data:
                    target.lanyard_size_option = item_data["lanyard_size_option"]
                if "lanyard_design_requirements" in item_data:
                    target.lanyard_design_requirements = item_data["lanyard_design_requirements"]
                if "lanyard_printing_specs" in item_data:
                    target.lanyard_printing_specs = item_data["lanyard_printing_specs"]
                target.hook_requirement = hook_req
                target.hook_option = (
                    item_data.get("hook_option")
                    if hook_req == AccessoryRequirement.REQUIRED
                    else None
                )
                target.holder_requirement = holder_req
                target.holder_option = (
                    item_data.get("holder_option")
                    if holder_req == AccessoryRequirement.REQUIRED
                    else None
                )
                if "attachment_party" in item_data:
                    target.attachment_party = item_data["attachment_party"]

            if "notes" in item_data:
                target.notes = item_data["notes"]

            # Sync item completion status if quantity grew past dispatched
            if target.remaining_quantity > 0 and target.status == OrderItemStatus.COMPLETED:
                job_obj = getattr(target, "production_job", None)
                if target.dispatched_quantity > 0:
                    target.status = OrderItemStatus.PARTIALLY_COMPLETED
                elif job_obj and job_obj.is_ready_for_dispatch:
                    target.status = OrderItemStatus.COMPLETED
                elif job_obj and (
                    job_obj.printing_status != "not_started"
                    or job_obj.making_status != "not_started"
                ):
                    target.status = OrderItemStatus.IN_PROGRESS
                else:
                    target.status = OrderItemStatus.CONFIRMED
            elif target.remaining_quantity == 0 and target.ordered_quantity > 0:
                target.status = OrderItemStatus.COMPLETED

            try:
                target.full_clean()
            except DjangoValidationError as exc:
                raise DRFValidationError(
                    exc.message_dict if hasattr(exc, "message_dict") else exc.messages
                ) from exc
            target.save()

            if accessory_ids is not None:
                accessories = list(
                    CatalogOption.objects.active().filter(
                        id__in=accessory_ids,
                        category=CatalogCategory.ACCESSORY,
                    )
                )
                target.accessories.set(accessories)

            job = ensure_production_job_for_item(target, actor=auth_actor)
            required_qty = max(0, target.ordered_quantity - target.allocated_from_surplus_quantity)
            job_fields: list[str] = []
            if target.category == ItemCategory.LANYARD:
                cap = resolve_lanyard_batch_capacity(target)
                plan = calculate_lanyard_batch_plan(required_qty, cap)
                job.batch_capacity = plan["batch_capacity"]
                job.calculated_batches = plan["calculated_batches"]
                job.calculated_planned_quantity = plan["calculated_planned_quantity"]
                job.calculated_expected_surplus = plan["calculated_expected_surplus"]
                job.planned_assembly_quantity = required_qty
                job_fields.extend(
                    [
                        "batch_capacity",
                        "calculated_batches",
                        "calculated_planned_quantity",
                        "calculated_expected_surplus",
                        "planned_assembly_quantity",
                    ]
                )
                if not job.is_plan_overridden:
                    job.planned_batches = plan["calculated_batches"]
                    job.planned_printing_quantity = plan["calculated_planned_quantity"]
                    job.expected_surplus_quantity = plan["calculated_expected_surplus"]
                    job_fields.extend(
                        [
                            "planned_batches",
                            "planned_printing_quantity",
                            "expected_surplus_quantity",
                        ]
                    )
            else:
                job.calculated_planned_quantity = required_qty
                job_fields.append("calculated_planned_quantity")
                if not job.is_plan_overridden:
                    job.planned_printing_quantity = required_qty
                    job_fields.append("planned_printing_quantity")

            if job.is_production_completed:
                job.ready_for_packing_quantity = target.ordered_quantity
                job_fields.append("ready_for_packing_quantity")
                target.prepared_quantity = target.ordered_quantity
                target.save(update_fields=["prepared_quantity", "updated_at"])

            if job_fields:
                job.save(update_fields=sorted(set(job_fields + ["updated_at"])))

            if new_qty != old_qty:
                change_descriptions.append(f"{target.item_name} ({old_qty} -> {new_qty} pcs)")
            else:
                change_descriptions.append(f"{target.item_name} details")

    locked_order.updated_by = auth_actor
    locked_order.full_clean()
    locked_order.save()
    _sync_order_status_from_remaining_items(locked_order, actor=auth_actor)

    only_remarks = updated_top_fields == ["notes"] and items_payload is None
    if only_remarks:
        action_code = "ORDER_REMARKS_UPDATED"
        stage_badge = "Remarks Updated"
        summary_text = f"Updated remarks on order {locked_order.order_number}."
    else:
        action_code = "ORDER_UPDATED"
        stage_badge = "Order Edited"
        summary_text = (
            f"Updated {locked_order.order_number}: {', '.join(change_descriptions)}."
            if change_descriptions
            else f"Updated order {locked_order.order_number} details."
        )

    record_audit_log(
        action=action_code,
        module="orders",
        summary=summary_text,
        actor=auth_actor,
        target_type="Order",
        target_id=str(locked_order.id),
        metadata={
            "order_id": str(locked_order.id),
            "order_number": locked_order.order_number,
            "stage_label": stage_badge,
            "updated_fields": sorted(set(updated_top_fields + (["items"] if items_payload is not None else []))),
        },
        request=request,
    )
    return locked_order
