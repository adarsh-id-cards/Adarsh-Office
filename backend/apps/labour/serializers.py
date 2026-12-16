"""Serializers for the office-managed Labour directory and labour making assignments."""
from rest_framework import serializers

from apps.orders.models import ItemCategory, OrderStatus
from apps.production.models import MakingAssignment, MakingLocation, MakingStatus

from .models import Labourer, LabourMaterialTransaction, MaterialTransactionType
from .services import (
    calculate_required_materials,
    compute_labourer_material_balances,
    to_clean_number,
)


class LabourerSerializer(serializers.ModelSerializer):
    """Read serializer for Labourer directory including active & completed split assignments."""

    active_jobs_count = serializers.SerializerMethodField()
    completed_jobs_count = serializers.SerializerMethodField()
    active_pieces_count = serializers.SerializerMethodField()
    active_jobs = serializers.SerializerMethodField()
    active_materials_summary = serializers.SerializerMethodField()
    material_balances = serializers.SerializerMethodField()

    class Meta:
        model = Labourer
        fields = [
            "id",
            "name",
            "contact_number",
            "is_active",
            "is_archived",
            "joined_date",
            "notes",
            "active_jobs_count",
            "completed_jobs_count",
            "active_pieces_count",
            "active_jobs",
            "active_materials_summary",
            "material_balances",
            "created_at",
            "updated_at",
        ]
        read_only_fields = fields

    def get_active_jobs_count(self, obj: Labourer) -> int:
        if hasattr(obj, "annotated_active_jobs_count"):
            return int(obj.annotated_active_jobs_count or 0)
        return (
            obj.making_assignments.filter(location=MakingLocation.BY_LABOUR)
            .exclude(status=MakingStatus.COMPLETED)
            .exclude(production_job__order_item__order__status=OrderStatus.CANCELLED)
            .count()
        )

    def get_completed_jobs_count(self, obj: Labourer) -> int:
        if hasattr(obj, "annotated_completed_jobs_count"):
            return int(obj.annotated_completed_jobs_count or 0)
        return (
            obj.making_assignments.filter(
                location=MakingLocation.BY_LABOUR,
                status=MakingStatus.COMPLETED,
            )
            .exclude(production_job__order_item__order__status=OrderStatus.CANCELLED)
            .count()
        )

    def get_active_pieces_count(self, obj: Labourer) -> int:
        if hasattr(obj, "annotated_active_pieces_count"):
            return int(obj.annotated_active_pieces_count or 0)
        assignments = (
            obj.making_assignments.filter(location=MakingLocation.BY_LABOUR)
            .exclude(status=MakingStatus.COMPLETED)
            .exclude(production_job__order_item__order__status=OrderStatus.CANCELLED)
        )
        return sum(a.quantity for a in assignments)

    def _get_active_assignment_objects(self, obj: Labourer) -> list[MakingAssignment]:
        prefetched = getattr(obj, "_prefetched_objects_cache", {}).get(
            "active_making_assignments"
        )
        if prefetched is None:
            prefetched = list(
                obj.making_assignments.select_related(
                    "production_job",
                    "production_job__order_item",
                    "production_job__order_item__order",
                    "production_job__order_item__order__client",
                    "production_job__order_item__lanyard_size_option",
                    "production_job__order_item__hook_option",
                    "production_job__order_item__holder_option",
                    "production_job__order_item__card_type_option",
                )
                .prefetch_related("production_job__order_item__accessories")
                .filter(location=MakingLocation.BY_LABOUR)
                .exclude(status=MakingStatus.COMPLETED)
                .exclude(production_job__order_item__order__status=OrderStatus.CANCELLED)
                .order_by("-assigned_at", "-updated_at")
            )
        return prefetched

    def get_active_jobs(self, obj: Labourer) -> list[dict]:
        assignments = self._get_active_assignment_objects(obj)
        return [
            {
                "assignment_id": str(a.id),
                "job_id": str(a.production_job_id),
                "order_id": str(a.production_job.order_item.order_id),
                "order_number": a.production_job.order_item.order.order_number,
                "client_name": a.production_job.order_item.order.client.name,
                "item_name": a.production_job.order_item.item_name,
                "assigned_quantity": a.quantity,
                "ordered_quantity": a.production_job.order_item.ordered_quantity,
                "printing_status": a.production_job.printing_status,
                "printing_status_label": a.production_job.get_printing_status_display(),
                "making_status": a.status,
                "making_status_label": a.get_status_display(),
                "making_assigned_at": a.assigned_at.isoformat() if a.assigned_at else None,
                "updated_at": a.updated_at.isoformat(),
                "required_materials": calculate_required_materials(
                    a.production_job, quantity_override=a.quantity
                ),
            }
            for a in assignments
        ]

    def _get_balances(self, obj: Labourer) -> list[dict[str, object]]:
        if not hasattr(obj, "_cached_material_balances"):
            active_assignments = self._get_active_assignment_objects(obj)
            txs = list(obj.material_transactions.all())
            obj._cached_material_balances = compute_labourer_material_balances(
                obj,
                active_assignments=active_assignments,
                transactions=txs,
            )
        return obj._cached_material_balances

    def get_material_balances(self, obj: Labourer) -> list[dict[str, object]]:
        return self._get_balances(obj)

    def get_active_materials_summary(self, obj: Labourer) -> list[dict[str, object]]:
        totals: dict[str, dict[str, object]] = {}
        balances_by_key = {
            str(b["key"]): b for b in self._get_balances(obj)
        }
        for a in self._get_active_assignment_objects(obj):
            for mat in calculate_required_materials(
                a.production_job, quantity_override=a.quantity
            ):
                key = str(mat["key"])
                if key not in totals:
                    totals[key] = dict(mat)
                else:
                    totals[key]["quantity"] = int(totals[key]["quantity"]) + int(mat["quantity"])
        for mat_row in totals.values():
            norm_key = f"{' '.join(str(mat_row['name']).strip().split()).lower()}::{' '.join(str(mat_row['unit']).strip().split()).lower() or 'pcs'}"
            bal = balances_by_key.get(norm_key)
            mat_row["on_hand_quantity"] = bal["on_hand_quantity"] if bal else 0
            mat_row["more_to_give_quantity"] = (
                bal["more_to_give_quantity"] if bal else mat_row["quantity"]
            )
        return list(totals.values())


class LabourerWriteSerializer(serializers.Serializer):
    """Input serializer for creating or updating an office-managed Labourer."""

    name = serializers.CharField(max_length=150, trim_whitespace=True)
    contact_number = serializers.CharField(
        max_length=40, required=False, allow_blank=True, default=""
    )
    is_active = serializers.BooleanField(required=False, default=True)
    joined_date = serializers.DateField(required=False, allow_null=True)
    notes = serializers.CharField(required=False, allow_blank=True, default="")


class LabourMakingAssignmentSerializer(serializers.ModelSerializer):
    """Per-assignment summary for a Labourer (supports split quantities across 1, 2, 3+ workers)."""

    assignment_id = serializers.UUIDField(source="id", read_only=True)
    job_id = serializers.UUIDField(source="production_job.id", read_only=True)
    order_id = serializers.UUIDField(source="production_job.order_item.order.id", read_only=True)
    order_number = serializers.CharField(
        source="production_job.order_item.order.order_number", read_only=True
    )
    order_date = serializers.DateField(
        source="production_job.order_item.order.order_date", read_only=True
    )
    order_status = serializers.CharField(
        source="production_job.order_item.order.status", read_only=True
    )
    client_id = serializers.UUIDField(
        source="production_job.order_item.order.client.id", read_only=True
    )
    client_name = serializers.CharField(
        source="production_job.order_item.order.client.name", read_only=True
    )

    order_item_id = serializers.UUIDField(source="production_job.order_item.id", read_only=True)
    line_number = serializers.IntegerField(
        source="production_job.order_item.line_number", read_only=True
    )
    item_name = serializers.CharField(
        source="production_job.order_item.item_name", read_only=True
    )
    category = serializers.CharField(
        source="production_job.order_item.category", read_only=True
    )
    category_label = serializers.CharField(
        source="production_job.order_item.get_category_display", read_only=True
    )
    spec_summary = serializers.SerializerMethodField()
    assigned_quantity = serializers.IntegerField(source="quantity", read_only=True)
    ordered_quantity = serializers.IntegerField(
        source="production_job.order_item.ordered_quantity", read_only=True
    )
    dispatched_quantity = serializers.IntegerField(
        source="production_job.order_item.dispatched_quantity", read_only=True
    )
    remaining_quantity = serializers.IntegerField(
        source="production_job.order_item.remaining_quantity", read_only=True
    )

    printing_status = serializers.CharField(
        source="production_job.printing_status", read_only=True
    )
    printing_status_label = serializers.CharField(
        source="production_job.get_printing_status_display", read_only=True
    )
    successful_printed_quantity = serializers.IntegerField(
        source="production_job.successful_printed_quantity", read_only=True
    )
    making_location = serializers.CharField(source="location", read_only=True)
    making_location_label = serializers.CharField(source="get_location_display", read_only=True)
    making_status = serializers.CharField(source="status", read_only=True)
    making_status_label = serializers.CharField(source="get_status_display", read_only=True)
    making_labourer = serializers.UUIDField(source="labourer_id", read_only=True)
    making_labourer_name = serializers.CharField(
        source="labourer.name", read_only=True, default=""
    )
    making_labourer_contact = serializers.CharField(
        source="labourer.contact_number", read_only=True, default=""
    )
    making_notes = serializers.CharField(source="notes", read_only=True)
    making_assigned_at = serializers.DateTimeField(source="assigned_at", read_only=True)
    making_completed_at = serializers.DateTimeField(source="completed_at", read_only=True)
    is_production_completed = serializers.BooleanField(
        source="production_job.is_production_completed", read_only=True
    )
    is_ready_for_dispatch = serializers.BooleanField(
        source="production_job.is_ready_for_dispatch", read_only=True
    )
    required_quantity = serializers.IntegerField(
        source="production_job.required_quantity", read_only=True
    )
    required_materials = serializers.SerializerMethodField()

    class Meta:
        model = MakingAssignment
        fields = [
            "assignment_id",
            "job_id",
            "order_id",
            "order_number",
            "order_date",
            "order_status",
            "client_id",
            "client_name",
            "order_item_id",
            "line_number",
            "item_name",
            "category",
            "category_label",
            "spec_summary",
            "assigned_quantity",
            "ordered_quantity",
            "required_quantity",
            "required_materials",
            "dispatched_quantity",
            "remaining_quantity",
            "printing_status",
            "printing_status_label",
            "successful_printed_quantity",
            "making_location",
            "making_location_label",
            "making_status",
            "making_status_label",
            "making_labourer",
            "making_labourer_name",
            "making_labourer_contact",
            "making_notes",
            "making_assigned_at",
            "making_completed_at",
            "is_production_completed",
            "is_ready_for_dispatch",
            "updated_at",
        ]
        read_only_fields = fields

    def get_required_materials(self, obj: MakingAssignment) -> list[dict[str, object]]:
        return calculate_required_materials(obj.production_job, quantity_override=obj.quantity)

    def get_spec_summary(self, obj: MakingAssignment) -> str:
        item = obj.production_job.order_item
        if item.category == ItemCategory.ID_CARD:
            parts = [
                item.get_card_orientation_display(),
                item.get_card_printing_display(),
            ]
            if item.holder_option:
                parts.append(item.holder_option.name)
            elif item.holder_requirement == "required":
                parts.append("Holder")
            return " • ".join(p for p in parts if p)
        size_name = item.lanyard_size_option.name if item.lanyard_size_option else "16 mm"
        parts = [size_name]
        if item.hook_option:
            parts.append(item.hook_option.name)
        elif item.hook_requirement == "required":
            parts.append("Hook")
        if item.holder_option:
            parts.append(item.holder_option.name)
        return " • ".join(p for p in parts if p)


class LabourMaterialTransactionSerializer(serializers.ModelSerializer):
    """Serializer for raw material ledger rows given to, returned by, or used by a labourer."""

    transaction_type_label = serializers.CharField(
        source="get_transaction_type_display", read_only=True
    )
    quantity = serializers.SerializerMethodField()
    order_number = serializers.CharField(
        source="production_job.order_item.order.order_number", read_only=True, default=""
    )
    item_name = serializers.CharField(
        source="production_job.order_item.item_name", read_only=True, default=""
    )
    created_by_username = serializers.CharField(
        source="created_by.username", read_only=True, default=""
    )

    class Meta:
        model = LabourMaterialTransaction
        fields = [
            "id",
            "labourer",
            "transaction_type",
            "transaction_type_label",
            "material_name",
            "unit",
            "quantity",
            "production_job",
            "order_number",
            "item_name",
            "notes",
            "recorded_at",
            "created_by_username",
            "created_at",
        ]
        read_only_fields = fields

    def get_quantity(self, obj: LabourMaterialTransaction) -> int | float:
        return to_clean_number(obj.quantity)


class LabourMaterialTransactionWriteSerializer(serializers.Serializer):
    """Input serializer for recording custom or order-linked raw material given/returned."""

    material_name = serializers.CharField(max_length=150, trim_whitespace=True)
    unit = serializers.CharField(max_length=32, required=False, default="pcs", trim_whitespace=True)
    quantity = serializers.DecimalField(max_digits=12, decimal_places=2)
    transaction_type = serializers.ChoiceField(
        choices=[MaterialTransactionType.GIVEN, MaterialTransactionType.RETURNED],
        default=MaterialTransactionType.GIVEN,
    )
    notes = serializers.CharField(required=False, allow_blank=True, default="")
    recorded_at = serializers.DateTimeField(required=False, allow_null=True)
    production_job = serializers.UUIDField(required=False, allow_null=True)
