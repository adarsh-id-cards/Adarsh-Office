"""API views for Phase 3 Production Management."""
import uuid
from typing import Any

from django.db.models import Count, Prefetch, Q, QuerySet
from django.shortcuts import get_object_or_404
from django.utils.dateparse import parse_date
from rest_framework import generics, permissions, status
from rest_framework.exceptions import ValidationError as DRFValidationError
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.permissions import HasModulePermission
from apps.orders.models import OrderItem, OrderStatus

from .models import (
    AssemblyStatus,
    DesignStatus,
    MakingAssignment,
    MakingStatus,
    PrintingRun,
    PrintingStatus,
    ProductionJob,
)
from .serializers import (
    PrintingRunCompleteInputSerializer,
    PrintingRunCreateInputSerializer,
    PrintingRunSerializer,
    ProductionJobDetailSerializer,
    ProductionJobListSerializer,
)
from .services import (
    approve_design,
    complete_design,
    complete_id_card_production,
    complete_lanyard_assembly,
    complete_printing_run,
    create_printing_run,
    ensure_production_job_for_item,
    mark_lanyard_assembly_ready,
    override_lanyard_printing_plan,
    set_making_assignments,
    start_design,
    start_lanyard_assembly,
    submit_design_for_review,
    update_making_stage,
    update_printing_status_quick,
    update_single_making_assignment_status,
)


def _is_valid_uuid(value: str) -> bool:
    try:
        uuid.UUID(value)
        return True
    except (ValueError, TypeError):
        return False


def _require_dict_payload(request: Request) -> dict[str, Any]:
    if not isinstance(request.data, dict):
        raise DRFValidationError({"detail": "Request payload must be a JSON object."})
    return request.data


def _parse_int_field(
    raw: Any,
    field_name: str,
    *,
    required: bool = False,
    default: int | None = None,
) -> int | None:
    if raw is None or (isinstance(raw, str) and not raw.strip()):
        if required:
            raise DRFValidationError({field_name: f"'{field_name}' is required and must be an integer."})
        return default
    if isinstance(raw, bool):
        raise DRFValidationError({field_name: f"'{field_name}' must be an integer."})
    try:
        return int(raw)
    except (ValueError, TypeError) as exc:
        raise DRFValidationError({field_name: f"'{field_name}' must be a valid integer."}) from exc


def ensure_jobs_for_active_order_items() -> None:
    """Ensure every non-cancelled OrderItem has an initialized ProductionJob."""
    missing_items = (
        OrderItem.objects.select_related("order", "lanyard_size_option")
        .filter(production_job__isnull=True)
        .exclude(order__status=OrderStatus.CANCELLED)
    )
    for item in missing_items:
        ensure_production_job_for_item(item)


def build_production_job_queryset() -> QuerySet[ProductionJob]:
    """Optimized queryset for listing and inspecting ProductionJobs without N+1 queries."""
    return (
        ProductionJob.objects.select_related(
            "order_item",
            "order_item__order",
            "order_item__order__client",
            "order_item__card_type_option",
            "order_item__lanyard_size_option",
            "order_item__holder_option",
            "order_item__hook_option",
            "design_responsible",
            "printing_responsible",
            "assembly_responsible",
            "plan_overridden_by",
            "making_labourer",
        )
        .prefetch_related(
            "order_item__accessories",
            Prefetch(
                "order_item__replacement_items",
                queryset=OrderItem.objects.select_related("order"),
            ),
            "printing_runs",
            "history",
            "making_assignments__labourer",
        )
        .exclude(order_item__order__status=OrderStatus.CANCELLED)
    )


def filter_production_jobs_queryset(
    queryset: QuerySet[ProductionJob], request: Request
) -> QuerySet[ProductionJob]:
    """Apply Production Queue filters (Section 8)."""
    params = request.query_params

    search = (params.get("search") or "").strip()
    if search:
        queryset = queryset.filter(
            Q(order_item__item_name__icontains=search)
            | Q(order_item__order__order_number__icontains=search)
            | Q(order_item__order__client__name__icontains=search)
        )

    category = (params.get("category") or "").strip()
    if category:
        queryset = queryset.filter(order_item__category=category)

    client_id = (params.get("client") or params.get("client_id") or "").strip()
    if client_id:
        if not _is_valid_uuid(client_id):
            raise DRFValidationError({"client": "Invalid client identifier."})
        queryset = queryset.filter(order_item__order__client_id=client_id)

    order_number = (params.get("order_number") or "").strip()
    if order_number:
        queryset = queryset.filter(order_item__order__order_number__icontains=order_number)

    lanyard_size = (params.get("lanyard_size") or "").strip()
    if lanyard_size:
        if _is_valid_uuid(lanyard_size):
            queryset = queryset.filter(
                Q(order_item__lanyard_size_option_id=lanyard_size)
                | Q(order_item__lanyard_size_option__code=lanyard_size)
            )
        else:
            queryset = queryset.filter(order_item__lanyard_size_option__code=lanyard_size)

    stage = (params.get("stage") or "").strip()
    if stage:
        queryset = queryset.filter(current_stage=stage)

    design_status = (params.get("design_status") or "").strip()
    if design_status:
        queryset = queryset.filter(design_status=design_status)

    printing_status = (params.get("printing_status") or "").strip()
    if printing_status:
        queryset = queryset.filter(printing_status=printing_status)

    assembly_status = (params.get("assembly_status") or "").strip()
    if assembly_status:
        queryset = queryset.filter(assembly_status=assembly_status)

    bucket = (params.get("bucket") or "").strip()
    if bucket == "awaiting_design":
        queryset = queryset.filter(design_status=DesignStatus.NOT_STARTED)
    elif bucket == "under_design":
        queryset = queryset.filter(
            design_status__in=[
                DesignStatus.IN_PROGRESS,
                DesignStatus.REVIEW_REQUIRED,
                DesignStatus.APPROVED,
            ]
        )
    elif bucket == "awaiting_printing":
        queryset = queryset.filter(printing_status=PrintingStatus.NOT_STARTED)
    elif bucket == "currently_printing":
        queryset = queryset.filter(
            printing_status__in=[
                PrintingStatus.IN_PROGRESS,
                PrintingStatus.PARTIALLY_PRINTED,
            ]
        )
    elif bucket == "lanyards_ready_for_assembly":
        queryset = queryset.filter(
            order_item__category="lanyard",
            assembly_status__in=[
                AssemblyStatus.READY_FOR_ASSEMBLY,
                AssemblyStatus.IN_PROGRESS,
                AssemblyStatus.PARTIALLY_COMPLETED,
            ],
        )
    elif bucket == "in_making":
        queryset = queryset.filter(
            printing_status=PrintingStatus.COMPLETED,
            is_production_completed=False,
        )
    elif bucket == "incomplete_production":
        queryset = queryset.filter(is_production_completed=False)
    elif bucket == "ready_for_dispatch":
        queryset = queryset.filter(is_ready_for_dispatch=True)

    date_from = (params.get("date_from") or "").strip()
    if date_from:
        try:
            parsed_from = parse_date(date_from)
        except ValueError:
            parsed_from = None
        if parsed_from is None:
            raise DRFValidationError({"date_from": "Invalid date format. Use YYYY-MM-DD."})
        queryset = queryset.filter(order_item__order__order_date__gte=parsed_from)

    date_to = (params.get("date_to") or "").strip()
    if date_to:
        try:
            parsed_to = parse_date(date_to)
        except ValueError:
            parsed_to = None
        if parsed_to is None:
            raise DRFValidationError({"date_to": "Invalid date format. Use YYYY-MM-DD."})
        queryset = queryset.filter(order_item__order__order_date__lte=parsed_to)

    return queryset.order_by(
        "-order_item__order__order_date",
        "-order_item__order__created_at",
        "order_item__line_number",
    )


class ProductionOverviewAPIView(APIView):
    """Return operational counts for the Production Overview dashboard (`GET /api/v1/production/overview/`)."""

    permission_classes = [permissions.IsAuthenticated, HasModulePermission]
    required_permission = "production.view"

    def get(self, request: Request, *args, **kwargs) -> Response:
        ensure_jobs_for_active_order_items()
        base_qs = ProductionJob.objects.exclude(
            order_item__order__status__in=[OrderStatus.CANCELLED, OrderStatus.DRAFT]
        )

        counts = base_qs.aggregate(
            total_active_jobs=Count("id"),
            awaiting_design=Count("id", filter=Q(design_status=DesignStatus.NOT_STARTED)),
            under_design=Count(
                "id",
                filter=Q(
                    design_status__in=[
                        DesignStatus.IN_PROGRESS,
                        DesignStatus.REVIEW_REQUIRED,
                        DesignStatus.APPROVED,
                    ]
                ),
            ),
            awaiting_printing=Count("id", filter=Q(printing_status=PrintingStatus.NOT_STARTED)),
            currently_printing=Count(
                "id",
                filter=Q(
                    printing_status__in=[
                        PrintingStatus.IN_PROGRESS,
                        PrintingStatus.PARTIALLY_PRINTED,
                    ]
                ),
            ),
            lanyards_ready_for_assembly=Count(
                "id",
                filter=Q(
                    order_item__category="lanyard",
                    assembly_status__in=[
                        AssemblyStatus.READY_FOR_ASSEMBLY,
                        AssemblyStatus.IN_PROGRESS,
                        AssemblyStatus.PARTIALLY_COMPLETED,
                    ],
                ),
            ),
            in_making=Count(
                "id",
                filter=Q(
                    printing_status=PrintingStatus.COMPLETED,
                    is_production_completed=False,
                ),
            ),
            making_in_progress=Count(
                "id",
                filter=Q(making_status=MakingStatus.IN_PROGRESS, is_production_completed=False),
            ),
            incomplete_production=Count("id", filter=Q(is_production_completed=False)),
            ready_for_dispatch=Count("id", filter=Q(is_ready_for_dispatch=True)),
        )

        return Response(counts, status=status.HTTP_200_OK)


class ProductionJobListAPIView(generics.ListAPIView):
    """List and filter production jobs (`GET /api/v1/production/jobs/` & `/api/v1/production/queue/`)."""

    serializer_class = ProductionJobListSerializer
    permission_classes = [permissions.IsAuthenticated, HasModulePermission]
    required_permission = "production.view"

    def get_queryset(self) -> QuerySet[ProductionJob]:
        ensure_jobs_for_active_order_items()
        return filter_production_jobs_queryset(build_production_job_queryset(), self.request)


class ProductionJobDetailAPIView(generics.RetrieveAPIView):
    """Retrieve full details for a single ProductionJob (`GET /api/v1/production/jobs/{id}/`)."""

    serializer_class = ProductionJobDetailSerializer
    permission_classes = [permissions.IsAuthenticated, HasModulePermission]
    required_permission = "production.view"

    def get_queryset(self) -> QuerySet[ProductionJob]:
        return build_production_job_queryset()


class DesignStartAPIView(APIView):
    """Start design work on a ProductionJob (`POST /api/v1/production/jobs/{id}/design/start/`)."""

    permission_classes = [permissions.IsAuthenticated, HasModulePermission]
    required_permission = "production.manage"

    def post(self, request: Request, pk: str, *args, **kwargs) -> Response:
        data = _require_dict_payload(request)
        job = get_object_or_404(build_production_job_queryset(), pk=pk)
        start_design(
            job=job,
            notes=str(data.get("notes") or ""),
            design_reference=str(data.get("design_reference") or ""),
            actor=request.user,
            request=request,
        )
        refreshed = build_production_job_queryset().get(pk=job.pk)
        return Response(ProductionJobDetailSerializer(refreshed).data, status=status.HTTP_200_OK)


class DesignReviewAPIView(APIView):
    """Mark design as Review Required (`POST /api/v1/production/jobs/{id}/design/review/`)."""

    permission_classes = [permissions.IsAuthenticated, HasModulePermission]
    required_permission = "production.manage"

    def post(self, request: Request, pk: str, *args, **kwargs) -> Response:
        data = _require_dict_payload(request)
        job = get_object_or_404(build_production_job_queryset(), pk=pk)
        submit_design_for_review(
            job=job,
            notes=str(data.get("notes") or ""),
            design_reference=str(data.get("design_reference") or ""),
            actor=request.user,
            request=request,
        )
        refreshed = build_production_job_queryset().get(pk=job.pk)
        return Response(ProductionJobDetailSerializer(refreshed).data, status=status.HTTP_200_OK)


class DesignApproveAPIView(APIView):
    """Approve design on a ProductionJob (`POST /api/v1/production/jobs/{id}/design/approve/`)."""

    permission_classes = [permissions.IsAuthenticated, HasModulePermission]
    required_permission = "production.manage"

    def post(self, request: Request, pk: str, *args, **kwargs) -> Response:
        data = _require_dict_payload(request)
        job = get_object_or_404(build_production_job_queryset(), pk=pk)
        approve_design(
            job=job,
            notes=str(data.get("notes") or ""),
            design_reference=str(data.get("design_reference") or ""),
            actor=request.user,
            request=request,
        )
        refreshed = build_production_job_queryset().get(pk=job.pk)
        return Response(ProductionJobDetailSerializer(refreshed).data, status=status.HTTP_200_OK)


class DesignCompleteAPIView(APIView):
    """Complete design on a ProductionJob (`POST /api/v1/production/jobs/{id}/design/complete/`)."""

    permission_classes = [permissions.IsAuthenticated, HasModulePermission]
    required_permission = "production.manage"

    def post(self, request: Request, pk: str, *args, **kwargs) -> Response:
        data = _require_dict_payload(request)
        job = get_object_or_404(build_production_job_queryset(), pk=pk)
        complete_design(
            job=job,
            notes=str(data.get("notes") or ""),
            design_reference=str(data.get("design_reference") or ""),
            actor=request.user,
            request=request,
        )
        refreshed = build_production_job_queryset().get(pk=job.pk)
        return Response(ProductionJobDetailSerializer(refreshed).data, status=status.HTTP_200_OK)


class PrintingPlanOverrideAPIView(APIView):
    """Override calculated lanyard batch printing plan with mandatory reason (`POST /api/v1/production/jobs/{id}/printing-plan/override/`)."""

    permission_classes = [permissions.IsAuthenticated, HasModulePermission]
    required_permission = "production.manage"

    def post(self, request: Request, pk: str, *args, **kwargs) -> Response:
        data = _require_dict_payload(request)
        job = get_object_or_404(build_production_job_queryset(), pk=pk)
        planned_batches = _parse_int_field(
            data.get("planned_batches"),
            "planned_batches",
            required=True,
        )
        planned_qty = _parse_int_field(
            data.get("planned_printing_quantity"),
            "planned_printing_quantity",
            required=False,
        )
        override_reason = str(data.get("override_reason") or "")

        override_lanyard_printing_plan(
            job=job,
            planned_batches=planned_batches or 0,
            planned_printing_quantity=planned_qty,
            override_reason=override_reason,
            actor=request.user,
            request=request,
        )
        refreshed = build_production_job_queryset().get(pk=job.pk)
        return Response(ProductionJobDetailSerializer(refreshed).data, status=status.HTTP_200_OK)


class JobPrintingRunListCreateAPIView(APIView):
    """List or record printing runs for a ProductionJob (`GET/POST /api/v1/production/jobs/{id}/printing-runs/`)."""

    permission_classes = [permissions.IsAuthenticated, HasModulePermission]

    @property
    def required_permission(self) -> str:
        if self.request.method == "POST":
            return "production.manage"
        return "production.view"

    def get(self, request: Request, pk: str, *args, **kwargs) -> Response:
        job = get_object_or_404(ProductionJob, pk=pk)
        runs = job.printing_runs.order_by("run_number", "created_at")
        return Response(PrintingRunSerializer(runs, many=True).data, status=status.HTTP_200_OK)

    def post(self, request: Request, pk: str, *args, **kwargs) -> Response:
        job = get_object_or_404(build_production_job_queryset(), pk=pk)
        serializer = PrintingRunCreateInputSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        create_printing_run(
            job=job,
            validated_data=serializer.validated_data,
            actor=request.user,
            request=request,
        )
        refreshed = build_production_job_queryset().get(pk=job.pk)
        return Response(
            ProductionJobDetailSerializer(refreshed).data,
            status=status.HTTP_201_CREATED,
        )


class PrintingRunCompleteAPIView(APIView):
    """Complete an in-progress PrintingRun (`POST /api/v1/printing-runs/{id}/complete/`)."""

    permission_classes = [permissions.IsAuthenticated, HasModulePermission]
    required_permission = "production.manage"

    def post(self, request: Request, pk: str, *args, **kwargs) -> Response:
        run = get_object_or_404(
            PrintingRun.objects.select_related("production_job__order_item__order"),
            pk=pk,
        )
        serializer = PrintingRunCompleteInputSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        complete_printing_run(
            run=run,
            actual_printed_quantity=data.get("actual_printed_quantity"),
            rejected_quantity=data.get("rejected_quantity"),
            successful_quantity=data.get("successful_quantity"),
            notes=data.get("notes"),
            actor=request.user,
            request=request,
        )
        refreshed = build_production_job_queryset().get(pk=run.production_job_id)
        return Response(ProductionJobDetailSerializer(refreshed).data, status=status.HTTP_200_OK)


class JobAssemblyOverviewAPIView(APIView):
    """Inspect assembly readiness and status for a ProductionJob (`GET /api/v1/production/jobs/{id}/assembly/`)."""

    permission_classes = [permissions.IsAuthenticated, HasModulePermission]
    required_permission = "production.view"

    def get(self, request: Request, pk: str, *args, **kwargs) -> Response:
        job = get_object_or_404(build_production_job_queryset(), pk=pk)
        return Response(
            {
                "production_job_id": str(job.id),
                "category": job.order_item.category,
                "assembly_status": job.assembly_status,
                "assembly_status_label": job.get_assembly_status_display(),
                "is_assembly_ready": job.is_assembly_ready,
                "required_quantity": job.required_quantity,
                "successful_printed_quantity": job.successful_printed_quantity,
                "planned_assembly_quantity": job.planned_assembly_quantity,
                "completed_assembly_quantity": job.completed_assembly_quantity,
                "assembly_started_at": job.assembly_started_at,
                "assembly_completed_at": job.assembly_completed_at,
                "assembly_notes": job.assembly_notes,
            },
            status=status.HTTP_200_OK,
        )


class JobAssemblyReadyAPIView(APIView):
    """Mark a Lanyard job Ready for Assembly (`POST /api/v1/production/jobs/{id}/assembly/ready/`)."""

    permission_classes = [permissions.IsAuthenticated, HasModulePermission]
    required_permission = "production.manage"

    def post(self, request: Request, pk: str, *args, **kwargs) -> Response:
        data = _require_dict_payload(request)
        job = get_object_or_404(build_production_job_queryset(), pk=pk)
        planned_qty = _parse_int_field(
            data.get("planned_assembly_quantity"),
            "planned_assembly_quantity",
            required=False,
        )
        mark_lanyard_assembly_ready(
            job=job,
            planned_assembly_quantity=planned_qty,
            notes=str(data.get("notes") or ""),
            actor=request.user,
            request=request,
        )
        refreshed = build_production_job_queryset().get(pk=job.pk)
        return Response(ProductionJobDetailSerializer(refreshed).data, status=status.HTTP_200_OK)


class JobAssemblyStartAPIView(APIView):
    """Start or update partial progress on Lanyard Assembly (`POST /api/v1/production/jobs/{id}/assembly/start/`)."""

    permission_classes = [permissions.IsAuthenticated, HasModulePermission]
    required_permission = "production.manage"

    def post(self, request: Request, pk: str, *args, **kwargs) -> Response:
        data = _require_dict_payload(request)
        job = get_object_or_404(build_production_job_queryset(), pk=pk)
        comp_qty = _parse_int_field(
            data.get("completed_assembly_quantity"),
            "completed_assembly_quantity",
            required=False,
        )
        start_lanyard_assembly(
            job=job,
            completed_assembly_quantity=comp_qty,
            notes=str(data.get("notes") or ""),
            actor=request.user,
            request=request,
        )
        refreshed = build_production_job_queryset().get(pk=job.pk)
        return Response(ProductionJobDetailSerializer(refreshed).data, status=status.HTTP_200_OK)


class JobAssemblyCompleteAPIView(APIView):
    """Complete Lanyard Assembly and advance to Stage 4 Dispatch readiness (`POST /api/v1/production/jobs/{id}/assembly/complete/`)."""

    permission_classes = [permissions.IsAuthenticated, HasModulePermission]
    required_permission = "production.manage"

    def post(self, request: Request, pk: str, *args, **kwargs) -> Response:
        data = _require_dict_payload(request)
        job = get_object_or_404(build_production_job_queryset(), pk=pk)
        comp_qty = _parse_int_field(
            data.get("completed_assembly_quantity"),
            "completed_assembly_quantity",
            required=False,
        )
        complete_lanyard_assembly(
            job=job,
            completed_assembly_quantity=comp_qty,
            notes=str(data.get("notes") or ""),
            actor=request.user,
            request=request,
        )
        refreshed = build_production_job_queryset().get(pk=job.pk)
        return Response(ProductionJobDetailSerializer(refreshed).data, status=status.HTTP_200_OK)


class JobCompleteProductionAPIView(APIView):
    """Mark an ID Card item as Production Completed and Ready for Packing/Dispatch (`POST /api/v1/production/jobs/{id}/complete/`)."""

    permission_classes = [permissions.IsAuthenticated, HasModulePermission]
    required_permission = "production.manage"

    def post(self, request: Request, pk: str, *args, **kwargs) -> Response:
        data = _require_dict_payload(request)
        job = get_object_or_404(build_production_job_queryset(), pk=pk)
        packing_qty = _parse_int_field(
            data.get("ready_for_packing_quantity"),
            "ready_for_packing_quantity",
            required=False,
        )
        complete_id_card_production(
            job=job,
            ready_for_packing_quantity=packing_qty,
            notes=str(data.get("notes") or ""),
            actor=request.user,
            request=request,
        )
        refreshed = build_production_job_queryset().get(pk=job.pk)
        return Response(ProductionJobDetailSerializer(refreshed).data, status=status.HTTP_200_OK)


class JobPrintingStatusAPIView(APIView):
    """Quick-toggle Printing status (`POST /api/v1/production/jobs/{id}/printing/status/`)."""

    permission_classes = [permissions.IsAuthenticated, HasModulePermission]
    required_permission = "production.manage"

    def post(self, request: Request, pk: str, *args, **kwargs) -> Response:
        data = _require_dict_payload(request)
        job = get_object_or_404(build_production_job_queryset(), pk=pk)
        raw_status = data.get("printing_status")
        if raw_status is None:
            raise DRFValidationError({"printing_status": "'printing_status' is required."})
        update_printing_status_quick(
            job=job,
            printing_status=str(raw_status),
            actor=request.user,
            request=request,
        )
        refreshed = build_production_job_queryset().get(pk=job.pk)
        return Response(ProductionJobDetailSerializer(refreshed).data, status=status.HTTP_200_OK)


class JobMakingUpdateAPIView(APIView):
    """Update Making mode (In Office vs By Labour), labourer, & status (`POST /api/v1/production/jobs/{id}/making/`)."""

    permission_classes = [permissions.IsAuthenticated, HasModulePermission]
    required_permission = "production.manage"

    def post(self, request: Request, pk: str, *args, **kwargs) -> Response:
        data = _require_dict_payload(request)
        job = get_object_or_404(build_production_job_queryset(), pk=pk)
        comp_qty = _parse_int_field(
            data.get("completed_quantity"),
            "completed_quantity",
            required=False,
        )
        raw_loc = data.get("making_location")
        raw_status = data.get("making_status")
        raw_notes = data.get("making_notes")
        kwargs_making: dict[str, Any] = {
            "job": job,
            "making_location": str(raw_loc) if raw_loc is not None else None,
            "making_status": str(raw_status) if raw_status is not None else None,
            "making_notes": str(raw_notes) if raw_notes is not None else None,
            "completed_quantity": comp_qty,
            "actor": request.user,
            "request": request,
        }
        if "making_labourer" in data:
            kwargs_making["making_labourer_id"] = data.get("making_labourer")

        update_making_stage(**kwargs_making)
        refreshed = build_production_job_queryset().get(pk=job.pk)
        return Response(ProductionJobDetailSerializer(refreshed).data, status=status.HTTP_200_OK)


class JobMakingAssignmentsAPIView(APIView):
    """Split / assign Making across 1, 2, 3+ labourers or Office (`POST /api/v1/production/jobs/{id}/making/assignments/`)."""

    permission_classes = [permissions.IsAuthenticated, HasModulePermission]
    required_permission = "production.manage"

    def post(self, request: Request, pk: str, *args, **kwargs) -> Response:
        data = _require_dict_payload(request)
        job = get_object_or_404(build_production_job_queryset(), pk=pk)
        raw_assignments = data.get("assignments")
        set_making_assignments(
            job=job,
            assignments_data=raw_assignments,
            actor=request.user,
            request=request,
        )
        refreshed = build_production_job_queryset().get(pk=job.pk)
        return Response(ProductionJobDetailSerializer(refreshed).data, status=status.HTTP_200_OK)


class MakingAssignmentStatusAPIView(APIView):
    """Toggle Done / Not Done for an individual split MakingAssignment (`POST /api/v1/production/making-assignments/{assignment_id}/status/`)."""

    permission_classes = [permissions.IsAuthenticated, HasModulePermission]
    required_permission = "production.manage"

    def post(self, request: Request, assignment_id: str, *args, **kwargs) -> Response:
        data = _require_dict_payload(request)
        assignment = get_object_or_404(MakingAssignment, pk=assignment_id)
        raw_status = data.get("status")
        if raw_status is None:
            raise DRFValidationError({"status": "'status' is required."})
        updated = update_single_making_assignment_status(
            assignment=assignment,
            target_status=str(raw_status),
            actor=request.user,
            request=request,
        )
        refreshed = build_production_job_queryset().get(pk=updated.production_job_id)
        return Response(ProductionJobDetailSerializer(refreshed).data, status=status.HTTP_200_OK)
