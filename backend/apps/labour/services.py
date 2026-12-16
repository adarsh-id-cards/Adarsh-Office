"""Domain helpers for calculating labourer material balances, shortfalls, and ledger entries."""
from collections import defaultdict
from decimal import Decimal
from typing import Any

from django.db import transaction
from django.http import HttpRequest
from django.utils import timezone
from rest_framework.exceptions import ValidationError as DRFValidationError

from apps.audit_logs.services import record_audit_log
from apps.orders.models import AccessoryRequirement, AttachmentParty, ItemCategory
from apps.production.models import (
    MakingAssignment,
    MakingLocation,
    MakingStatus,
    ProductionJob,
)

from .models import (
    Labourer,
    LabourMaterialTransaction,
    MaterialTransactionType,
    clean_material_text,
    normalize_material_text,
)


def to_clean_number(value: Decimal | int | float) -> int | float:
    dec = Decimal(value) if not isinstance(value, Decimal) else value
    if dec == dec.to_integral_value():
        return int(dec)
    return float(dec.quantize(Decimal("0.01")))


def calculate_required_materials(
    job: ProductionJob,
    quantity_override: int | None = None,
) -> list[dict[str, object]]:
    """Calculate raw materials & accessories needed for a labourer to build this share."""
    item = job.order_item
    if quantity_override is not None:
        qty = int(quantity_override)
    else:
        qty = int(job.required_quantity) if job.required_quantity > 0 else int(item.ordered_quantity)
    if qty <= 0:
        return []

    materials: list[dict[str, object]] = []
    client_attaches_own = item.attachment_party == AttachmentParty.COMPLETED_BY_CLIENT

    if item.category == ItemCategory.LANYARD:
        size_name = item.lanyard_size_option.name if item.lanyard_size_option else "16 mm"
        materials.append(
            {
                "key": f"lanyard_strip:{size_name}",
                "name": f"Printed Lanyards ({size_name})",
                "quantity": qty,
                "unit": "pcs",
            }
        )
        # Only need jointers / clamps if Adarsh / Labour performs the fitting/assembly
        if not client_attaches_own:
            materials.append(
                {
                    "key": f"jointer:{size_name}",
                    "name": f"Jointer ({size_name})",
                    "quantity": qty,
                    "unit": "pcs",
                }
            )
    else:
        card_label = (
            item.card_type_option.name
            if item.card_type_option
            else (item.card_type_custom_name or "PVC ID Cards")
        )
        materials.append(
            {
                "key": f"card:{card_label}",
                "name": card_label,
                "quantity": qty,
                "unit": "pcs",
            }
        )

    if item.category == ItemCategory.LANYARD and not client_attaches_own:
        if item.hook_requirement != AccessoryRequirement.NOT_REQUIRED:
            hook_name = item.hook_option.name if item.hook_option else "Hook"
            materials.append(
                {
                    "key": f"hook:{hook_name}",
                    "name": hook_name,
                    "quantity": qty,
                    "unit": "pcs",
                }
            )

        # Holder type may be set on the lanyard item itself or on a sibling ID Card item in the same order.
        holder_opt = item.holder_option
        holder_req = item.holder_requirement
        if holder_opt is None and holder_req != AccessoryRequirement.NOT_REQUIRED:
            sibling_card = next(
                (
                    sib
                    for sib in item.order.items.all()
                    if sib.category == ItemCategory.ID_CARD
                    and (sib.holder_option_id or sib.holder_requirement == AccessoryRequirement.REQUIRED)
                ),
                None,
            )
            if sibling_card is not None:
                holder_opt = sibling_card.holder_option
                holder_req = sibling_card.holder_requirement

        if holder_opt is not None or holder_req == AccessoryRequirement.REQUIRED:
            holder_name = holder_opt.name if holder_opt else "ID Card Holder"
            materials.append(
                {
                    "key": f"holder:{holder_name}",
                    "name": holder_name,
                    "quantity": qty,
                    "unit": "pcs",
                }
            )
    elif not client_attaches_own:
        if item.hook_requirement == AccessoryRequirement.REQUIRED:
            hook_name = item.hook_option.name if item.hook_option else "Hook"
            materials.append(
                {
                    "key": f"hook:{hook_name}",
                    "name": hook_name,
                    "quantity": qty,
                    "unit": "pcs",
                }
            )

        if item.holder_requirement == AccessoryRequirement.REQUIRED:
            holder_name = item.holder_option.name if item.holder_option else "ID Card Holder"
            materials.append(
                {
                    "key": f"holder:{holder_name}",
                    "name": holder_name,
                    "quantity": qty,
                    "unit": "pcs",
                }
            )

    if not client_attaches_own:
        for acc in item.accessories.all():
            materials.append(
                {
                    "key": f"acc:{acc.name}",
                    "name": acc.name,
                    "quantity": qty,
                    "unit": "pcs",
                }
            )

    return materials


def compute_labourer_material_balances(
    labourer: Labourer,
    active_assignments: list[MakingAssignment] | None = None,
    transactions: list[LabourMaterialTransaction] | None = None,
) -> list[dict[str, object]]:
    """
    Combine active order material requirements with the labourer's recorded given/returned/used ledger
    so office staff see how much each labourer currently has and how much more to give.
    """
    if active_assignments is None:
        from apps.orders.models import OrderStatus

        active_assignments = list(
            labourer.making_assignments.select_related(
                "production_job",
                "production_job__order_item",
                "production_job__order_item__order",
                "production_job__order_item__lanyard_size_option",
                "production_job__order_item__hook_option",
                "production_job__order_item__holder_option",
                "production_job__order_item__card_type_option",
            )
            .prefetch_related(
                "production_job__order_item__accessories",
                "production_job__order_item__order__items__holder_option",
            )
            .filter(location=MakingLocation.BY_LABOUR)
            .exclude(status=MakingStatus.COMPLETED)
            .exclude(production_job__order_item__order__status=OrderStatus.CANCELLED)
        )

    if transactions is None:
        transactions = list(labourer.material_transactions.all())

    buckets: dict[tuple[str, str], dict[str, Any]] = {}

    def ensure_bucket(name: str, unit: str) -> dict[str, Any]:
        norm_name = normalize_material_text(name)
        norm_unit = normalize_material_text(unit) or "pcs"
        key = (norm_name, norm_unit)
        if key not in buckets:
            buckets[key] = {
                "key": f"{norm_name}::{norm_unit}",
                "name": clean_material_text(name),
                "normalized_name": norm_name,
                "unit": clean_material_text(unit) or "pcs",
                "required": Decimal("0"),
                "given": Decimal("0"),
                "returned": Decimal("0"),
                "used": Decimal("0"),
            }
        return buckets[key]

    for asg in active_assignments:
        for mat in calculate_required_materials(asg.production_job, quantity_override=asg.quantity):
            entry = ensure_bucket(str(mat["name"]), str(mat["unit"]))
            entry["required"] += Decimal(str(mat["quantity"]))

    for tx in transactions:
        entry = ensure_bucket(tx.material_name, tx.unit)
        # Prefer active required casing when available; otherwise use latest non-empty casing
        if entry["required"] == 0 and tx.material_name:
            entry["name"] = tx.material_name
            entry["unit"] = tx.unit
        qty = Decimal(tx.quantity)
        if tx.transaction_type == MaterialTransactionType.GIVEN:
            entry["given"] += qty
        elif tx.transaction_type == MaterialTransactionType.RETURNED:
            entry["returned"] += qty
        elif tx.transaction_type == MaterialTransactionType.USED:
            entry["used"] += qty

    results: list[dict[str, object]] = []
    for entry in buckets.values():
        required = entry["required"]
        given = entry["given"]
        returned = entry["returned"]
        used = entry["used"]
        net_on_hand = given - returned - used
        positive_on_hand = max(Decimal("0"), net_on_hand)
        more_to_give = max(Decimal("0"), required - positive_on_hand)
        extra_on_hand = max(Decimal("0"), positive_on_hand - required)

        results.append(
            {
                "key": entry["key"],
                "name": entry["name"],
                "unit": entry["unit"],
                "is_custom": required == 0,
                "required_quantity": to_clean_number(required),
                "on_hand_quantity": to_clean_number(net_on_hand),
                "total_given_quantity": to_clean_number(given),
                "total_returned_quantity": to_clean_number(returned),
                "total_used_quantity": to_clean_number(used),
                "more_to_give_quantity": to_clean_number(more_to_give),
                "extra_on_hand_quantity": to_clean_number(extra_on_hand),
            }
        )

    results.sort(
        key=lambda row: (
            0 if float(row["more_to_give_quantity"]) > 0 else (1 if float(row["on_hand_quantity"]) != 0 else 2),
            -float(row["more_to_give_quantity"]),
            str(row["name"]).lower(),
        )
    )
    return results


@transaction.atomic
def record_labour_material_transaction(
    *,
    labourer: Labourer,
    material_name: str,
    quantity: Decimal,
    unit: str = "pcs",
    transaction_type: str = MaterialTransactionType.GIVEN,
    notes: str = "",
    recorded_at: Any = None,
    production_job_id: str | None = None,
    actor: Any = None,
    request: HttpRequest | None = None,
) -> LabourMaterialTransaction:
    if transaction_type not in {MaterialTransactionType.GIVEN, MaterialTransactionType.RETURNED}:
        raise DRFValidationError(
            {"transaction_type": "Type must be 'given' or 'returned'."}
        )

    cleaned_name = clean_material_text(material_name)
    if not cleaned_name:
        raise DRFValidationError({"material_name": "Enter a material name."})

    cleaned_unit = clean_material_text(unit) or "pcs"
    if quantity is None or quantity <= 0:
        raise DRFValidationError({"quantity": "Quantity must be greater than zero."})

    linked_job: ProductionJob | None = None
    if production_job_id:
        linked_job = ProductionJob.objects.filter(pk=production_job_id).first()
        if linked_job is None:
            raise DRFValidationError({"production_job": "Selected order job was not found."})

    auth_actor = actor if getattr(actor, "is_authenticated", False) else None
    tx = LabourMaterialTransaction.objects.create(
        labourer=labourer,
        transaction_type=transaction_type,
        material_name=cleaned_name,
        unit=cleaned_unit,
        quantity=quantity,
        production_job=linked_job,
        notes=(notes or "").strip(),
        recorded_at=recorded_at or timezone.now(),
        created_by=auth_actor,
    )

    verb = "Gave" if transaction_type == MaterialTransactionType.GIVEN else "Recorded return/deduction of"
    record_audit_log(
        action=f"labour_material_{transaction_type}",
        module="labour",
        summary=f"{verb} {to_clean_number(quantity)} {cleaned_unit} of '{cleaned_name}' for {labourer.name}.",
        actor=auth_actor,
        target_type="LabourMaterialTransaction",
        target_id=str(tx.id),
        request=request,
    )
    return tx


def sync_material_consumption_for_job(job: ProductionJob, actor: Any = None) -> None:
    """
    When Making assignments on `job` become Completed or revert to Not Done,
    keep automatic `used` material deductions in sync (never driving balances negative
    for historical jobs without prior logged receipts).
    """
    LabourMaterialTransaction.objects.filter(
        production_job=job,
        transaction_type=MaterialTransactionType.USED,
    ).delete()

    completed_assignments = list(
        job.making_assignments.select_related("labourer")
        .filter(
            location=MakingLocation.BY_LABOUR,
            labourer__isnull=False,
            status=MakingStatus.COMPLETED,
        )
        .order_by("created_at")
    )
    if not completed_assignments:
        return

    auth_actor = actor if getattr(actor, "is_authenticated", False) else None
    now = timezone.now()

    # Lock involved labourers in deterministic PK order to prevent concurrent balance races
    labourer_ids = sorted({a.labourer_id for a in completed_assignments if a.labourer_id})
    list(Labourer.objects.select_for_update().filter(pk__in=labourer_ids).order_by("pk"))
    balances_by_lab: dict[Any, dict[tuple[str, str], Decimal]] = defaultdict(
        lambda: defaultdict(Decimal)
    )
    for tx in LabourMaterialTransaction.objects.filter(labourer_id__in=labourer_ids):
        key = (tx.normalized_name, tx.normalized_unit)
        if tx.transaction_type == MaterialTransactionType.GIVEN:
            balances_by_lab[tx.labourer_id][key] += tx.quantity
        else:
            balances_by_lab[tx.labourer_id][key] -= tx.quantity

    to_create: list[LabourMaterialTransaction] = []
    order_num = job.order_item.order.order_number
    item_name = job.order_item.item_name

    for asg in completed_assignments:
        lab_balances = balances_by_lab[asg.labourer_id]
        for mat in calculate_required_materials(job, quantity_override=asg.quantity):
            mat_name = str(mat["name"])
            mat_unit = str(mat["unit"])
            key = (normalize_material_text(mat_name), normalize_material_text(mat_unit) or "pcs")
            available = max(Decimal("0"), lab_balances[key])
            needed = Decimal(str(mat["quantity"]))
            consume = min(available, needed)
            if consume > 0:
                lab_balances[key] -= consume
                to_create.append(
                    LabourMaterialTransaction(
                        labourer=asg.labourer,
                        transaction_type=MaterialTransactionType.USED,
                        material_name=mat_name,
                        unit=mat_unit,
                        quantity=consume,
                        production_job=job,
                        making_assignment=asg,
                        notes=f"Auto-consumed for {order_num} · {item_name} ({asg.quantity} pcs)",
                        recorded_at=asg.completed_at or now,
                        created_by=auth_actor,
                    )
                )

    for tx in to_create:
        tx.save()
