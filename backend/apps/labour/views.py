"""Views for `/api/v1/labourers/*`."""
from datetime import date
from decimal import Decimal, InvalidOperation

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import Case, Count, IntegerField, Prefetch, Q, QuerySet, Sum, Value, When
from django.db.models.functions import Coalesce
from django.shortcuts import get_object_or_404
from django.utils.dateparse import parse_date
from rest_framework import permissions, status
from rest_framework.exceptions import ValidationError as DRFValidationError
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.permissions import HasModulePermission
from apps.audit_logs.services import record_audit_log
from apps.orders.models import OrderStatus
from apps.production.models import MakingAssignment, MakingLocation, MakingStatus

from .models import Labourer, LabourMaterialTransaction, MaterialTransactionType
from .serializers import (
    LabourerSerializer,
    LabourerWriteSerializer,
    LabourMakingAssignmentSerializer,
    LabourMaterialTransactionSerializer,
    LabourMaterialTransactionWriteSerializer,
)
from .services import compute_labourer_material_balances, record_labour_material_transaction


def _annotated_labourer_queryset() -> QuerySet[Labourer]:
    active_filter = Q(
        making_assignments__location=MakingLocation.BY_LABOUR,
    ) & ~Q(making_assignments__status=MakingStatus.COMPLETED) & ~Q(
        making_assignments__production_job__order_item__order__status=OrderStatus.CANCELLED
    )
    completed_filter = Q(
        making_assignments__location=MakingLocation.BY_LABOUR,
        making_assignments__status=MakingStatus.COMPLETED,
    ) & ~Q(making_assignments__production_job__order_item__order__status=OrderStatus.CANCELLED)

    return Labourer.objects.prefetch_related(
        "material_transactions",
        Prefetch(
            "making_assignments",
            queryset=MakingAssignment.objects.select_related(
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
            .order_by("-assigned_at", "-updated_at"),
            to_attr="active_making_assignments",
        )
    ).annotate(
        annotated_active_jobs_count=Count("making_assignments", filter=active_filter, distinct=True),
        annotated_completed_jobs_count=Count(
            "making_assignments", filter=completed_filter, distinct=True
        ),
        annotated_active_pieces_count=Coalesce(
            Sum("making_assignments__quantity", filter=active_filter),
            Value(0),
        ),
    )


def _build_assignments_queryset() -> QuerySet[MakingAssignment]:
    return (
        MakingAssignment.objects.select_related(
            "labourer",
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
        .filter(Q(location=MakingLocation.BY_LABOUR) | Q(labourer__isnull=False))
        .exclude(production_job__order_item__order__status=OrderStatus.CANCELLED)
        .annotate(
            is_active_sort=Case(
                When(status=MakingStatus.COMPLETED, then=Value(1)),
                default=Value(0),
                output_field=IntegerField(),
            )
        )
        .order_by("is_active_sort", "-assigned_at", "-updated_at")
    )


class LabourerListCreateView(APIView):
    """GET / POST `/api/v1/labourers/`."""

    permission_classes = [permissions.IsAuthenticated, HasModulePermission]

    @property
    def required_permission(self) -> str:
        return "labour.manage" if self.request.method == "POST" else "labour.view"

    def get(self, request: Request) -> Response:
        qs = _annotated_labourer_queryset()
        include_archived = (
            request.query_params.get("include_archived", "").strip().lower()
            in {"1", "true", "yes"}
        )
        if not include_archived:
            qs = qs.filter(is_archived=False)

        active_param = (request.query_params.get("is_active") or "").strip().lower()
        if active_param in {"1", "true", "yes"}:
            qs = qs.filter(is_active=True)
        elif active_param in {"0", "false", "no"}:
            qs = qs.filter(is_active=False)

        search = (request.query_params.get("search") or "").strip()
        if search:
            qs = qs.filter(Q(name__icontains=search) | Q(contact_number__icontains=search))

        qs = qs.order_by("-is_active", "name")
        data = LabourerSerializer(qs, many=True).data
        return Response({"count": len(data), "results": data}, status=status.HTTP_200_OK)

    def post(self, request: Request) -> Response:
        serializer = LabourerWriteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        v = serializer.validated_data

        labourer = Labourer(
            name=v["name"],
            contact_number=v.get("contact_number", "").strip(),
            is_active=v.get("is_active", True),
            notes=v.get("notes", "").strip(),
            created_by=request.user,
        )
        if v.get("joined_date"):
            labourer.joined_date = v["joined_date"]

        try:
            labourer.save()
        except DjangoValidationError as exc:
            raise DRFValidationError(
                exc.message_dict if hasattr(exc, "message_dict") else exc.messages
            ) from exc

        record_audit_log(
            action="labourer_created",
            module="labour",
            summary=f"Created labourer '{labourer.name}'.",
            actor=request.user,
            target_type="Labourer",
            target_id=str(labourer.id),
            request=request,
        )
        refreshed = _annotated_labourer_queryset().get(pk=labourer.pk)
        return Response(LabourerSerializer(refreshed).data, status=status.HTTP_201_CREATED)


def _parse_bool(value, field_name: str) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, str):
        lowered = value.strip().lower()
        if lowered in {"true", "1", "yes"}:
            return True
        if lowered in {"false", "0", "no"}:
            return False
    raise DRFValidationError({field_name: f"Invalid boolean value for '{field_name}'."})


class LabourerDetailView(APIView):
    """GET / PATCH `/api/v1/labourers/{id}/`."""

    permission_classes = [permissions.IsAuthenticated, HasModulePermission]

    @property
    def required_permission(self) -> str:
        return "labour.manage" if self.request.method in {"PATCH", "PUT"} else "labour.view"

    def get(self, request: Request, labourer_id) -> Response:
        labourer = get_object_or_404(_annotated_labourer_queryset(), pk=labourer_id)
        return Response(LabourerSerializer(labourer).data, status=status.HTTP_200_OK)

    @transaction.atomic
    def patch(self, request: Request, labourer_id) -> Response:
        if not isinstance(request.data, dict):
            raise DRFValidationError({"detail": "Request payload must be a JSON object."})

        labourer = get_object_or_404(Labourer.objects.select_for_update(), pk=labourer_id)

        if "name" in request.data:
            labourer.name = str(request.data.get("name") or "")
        if "contact_number" in request.data:
            labourer.contact_number = str(request.data.get("contact_number") or "").strip()
        if "notes" in request.data:
            labourer.notes = str(request.data.get("notes") or "").strip()
        if "is_active" in request.data:
            labourer.is_active = _parse_bool(request.data.get("is_active"), "is_active")
        if "joined_date" in request.data:
            raw_joined = request.data.get("joined_date")
            if raw_joined:
                if isinstance(raw_joined, date):
                    labourer.joined_date = raw_joined
                elif isinstance(raw_joined, str):
                    parsed = parse_date(raw_joined.strip())
                    if not parsed:
                        raise DRFValidationError({"joined_date": "Invalid date format. Use YYYY-MM-DD."})
                    labourer.joined_date = parsed
                else:
                    raise DRFValidationError({"joined_date": "Invalid date format. Use YYYY-MM-DD."})
        if "is_archived" in request.data:
            is_arch = _parse_bool(request.data.get("is_archived"), "is_archived")
            if is_arch and not labourer.is_archived:
                labourer.archive(
                    user=request.user,
                    reason=str(request.data.get("archive_reason") or "Archived by office staff"),
                )
            elif not is_arch and labourer.is_archived:
                labourer.unarchive()

        try:
            labourer.save()
        except DjangoValidationError as exc:
            raise DRFValidationError(
                exc.message_dict if hasattr(exc, "message_dict") else exc.messages
            ) from exc

        record_audit_log(
            action="labourer_updated",
            module="labour",
            summary=f"Updated labourer '{labourer.name}' (active={labourer.is_active}, archived={labourer.is_archived}).",
            actor=request.user,
            target_type="Labourer",
            target_id=str(labourer.id),
            request=request,
        )
        refreshed = _annotated_labourer_queryset().get(pk=labourer.pk)
        return Response(LabourerSerializer(refreshed).data, status=status.HTTP_200_OK)


class LabourerJobsView(APIView):
    """GET `/api/v1/labourers/{id}/jobs/`."""

    permission_classes = [permissions.IsAuthenticated, HasModulePermission]
    required_permission = "labour.view"

    def get(self, request: Request, labourer_id) -> Response:
        labourer = get_object_or_404(Labourer, pk=labourer_id)
        qs = _build_assignments_queryset().filter(labourer=labourer)
        status_filter = (request.query_params.get("status") or "").strip().lower()
        if status_filter == "active":
            qs = qs.exclude(status=MakingStatus.COMPLETED)
        elif status_filter == "completed":
            qs = qs.filter(status=MakingStatus.COMPLETED)

        data = LabourMakingAssignmentSerializer(qs, many=True).data
        return Response({"count": len(data), "results": data}, status=status.HTTP_200_OK)


class LabourerMaterialsView(APIView):
    """GET / POST `/api/v1/labourers/{id}/materials/` — balances & custom given/returned log."""

    permission_classes = [permissions.IsAuthenticated, HasModulePermission]

    @property
    def required_permission(self) -> str:
        return "labour.manage" if self.request.method == "POST" else "labour.view"

    def get(self, request: Request, labourer_id) -> Response:
        labourer = get_object_or_404(_annotated_labourer_queryset(), pk=labourer_id)
        txs = list(
            labourer.material_transactions.select_related(
                "production_job",
                "production_job__order_item",
                "production_job__order_item__order",
                "created_by",
            ).order_by("-recorded_at", "-created_at")
        )
        serializer_ctx = LabourerSerializer(labourer)
        balances = compute_labourer_material_balances(
            labourer,
            active_assignments=serializer_ctx._get_active_assignment_objects(labourer),
            transactions=txs,
        )
        return Response(
            {
                "balances": balances,
                "transactions": LabourMaterialTransactionSerializer(txs, many=True).data,
                "suggested_units": ["pcs", "rolls", "meters", "kg", "boxes", "packets"],
            },
            status=status.HTTP_200_OK,
        )

    def post(self, request: Request, labourer_id) -> Response:
        labourer = get_object_or_404(Labourer, pk=labourer_id)
        serializer = LabourMaterialTransactionWriteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        v = serializer.validated_data

        tx = record_labour_material_transaction(
            labourer=labourer,
            material_name=v["material_name"],
            quantity=v["quantity"],
            unit=v.get("unit") or "pcs",
            transaction_type=v.get("transaction_type") or MaterialTransactionType.GIVEN,
            notes=v.get("notes") or "",
            recorded_at=v.get("recorded_at"),
            production_job_id=str(v["production_job"]) if v.get("production_job") else None,
            actor=request.user,
            request=request,
        )
        refreshed = get_object_or_404(_annotated_labourer_queryset(), pk=labourer.pk)
        return Response(
            {
                "transaction": LabourMaterialTransactionSerializer(tx).data,
                "labourer": LabourerSerializer(refreshed).data,
            },
            status=status.HTTP_201_CREATED,
        )


class LabourerMaterialDetailView(APIView):
    """PATCH / DELETE `/api/v1/labourers/{id}/materials/{tx_id}/` — update or delete a manual material record."""

    permission_classes = [permissions.IsAuthenticated, HasModulePermission]
    required_permission = "labour.manage"

    @transaction.atomic
    def patch(self, request: Request, labourer_id, tx_id) -> Response:
        if not isinstance(request.data, dict):
            raise DRFValidationError({"detail": "Request payload must be a JSON object."})

        labourer = get_object_or_404(Labourer, pk=labourer_id)
        tx = get_object_or_404(
            LabourMaterialTransaction.objects.select_for_update(),
            pk=tx_id,
            labourer=labourer,
        )
        if tx.transaction_type == MaterialTransactionType.USED:
            raise DRFValidationError(
                "Auto-consumed job records cannot be edited directly."
            )

        if "quantity" not in request.data:
            raise DRFValidationError({"quantity": "Quantity is required."})

        raw_qty = request.data.get("quantity")
        try:
            new_qty = Decimal(str(raw_qty))
        except (InvalidOperation, TypeError, ValueError) as exc:
            raise DRFValidationError({"quantity": "Enter a valid positive number."}) from exc

        if not new_qty.is_finite() or new_qty <= 0:
            raise DRFValidationError({"quantity": "Quantity must be greater than zero."})

        old_qty = tx.quantity
        tx.quantity = new_qty
        if "notes" in request.data:
            tx.notes = str(request.data.get("notes") or "").strip()

        try:
            tx.save()
        except DjangoValidationError as exc:
            raise DRFValidationError(
                exc.message_dict if hasattr(exc, "message_dict") else exc.messages
            ) from exc

        record_audit_log(
            action="labour_material_updated",
            module="labour",
            summary=(
                f"Updated material entry ({tx.get_transaction_type_display()}: "
                f"{old_qty} -> {tx.quantity} {tx.unit} of '{tx.material_name}') for {labourer.name}."
            ),
            actor=request.user,
            target_type="Labourer",
            target_id=str(labourer.id),
            request=request,
        )
        refreshed = get_object_or_404(_annotated_labourer_queryset(), pk=labourer.pk)
        return Response(
            {
                "transaction": LabourMaterialTransactionSerializer(tx).data,
                "labourer": LabourerSerializer(refreshed).data,
            },
            status=status.HTTP_200_OK,
        )

    def delete(self, request: Request, labourer_id, tx_id) -> Response:
        labourer = get_object_or_404(Labourer, pk=labourer_id)
        tx = get_object_or_404(LabourMaterialTransaction, pk=tx_id, labourer=labourer)
        if tx.transaction_type == MaterialTransactionType.USED:
            raise DRFValidationError(
                "Auto-consumed job records cannot be deleted directly. Mark the order Share as Not Done instead."
            )
        summary = f"Deleted material entry ({tx.get_transaction_type_display()}: {tx.quantity} {tx.unit} of '{tx.material_name}') for {labourer.name}."
        tx.delete()
        record_audit_log(
            action="labour_material_deleted",
            module="labour",
            summary=summary,
            actor=request.user,
            target_type="Labourer",
            target_id=str(labourer.id),
            request=request,
        )
        return Response(status=status.HTTP_204_NO_CONTENT)

