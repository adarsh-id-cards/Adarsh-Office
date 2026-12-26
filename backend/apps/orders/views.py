"""Views for Orders, OrderItems, Replacement Orders, and Status Transitions."""
import uuid

from django.db import transaction
from django.db.models import (
    Case,
    Count,
    DateField,
    DateTimeField,
    Exists,
    F,
    IntegerField,
    OuterRef,
    Prefetch,
    Q,
    QuerySet,
    Subquery,
    Sum,
    Value,
    When,
)
from django.db.models.functions import Coalesce
from django.shortcuts import get_object_or_404
from django.utils.dateparse import parse_date
from rest_framework import generics, permissions, status
from rest_framework.exceptions import PermissionDenied, ValidationError as DRFValidationError
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.permissions import HasModulePermission
from apps.audit_logs.services import record_audit_log
from apps.clients.models import Client

from .models import ItemCategory, Order, OrderItem, OrderStatus, OrderStatusHistory, OrderType
from .serializers import (
    OrderCreateSerializer,
    OrderDetailSerializer,
    OrderItemQuantityUpdateSerializer,
    OrderItemReadSerializer,
    OrderItemReplacementSummarySerializer,
    OrderListSerializer,
    OrderStatusHistorySerializer,
    OrderUpdateSerializer,
    ReplacementOrderCreateSerializer,
)
from .services import (
    compute_order_stage,
    create_original_order,
    create_replacement_order,
    delete_order,
    delete_order_item,
    get_pending_remaining_by_client_summary,
    sync_order_status_after_item_dispatch,
    transition_order_status,
    update_order_with_items,
)

VALID_ORDER_STAGE_KEYS = {
    "draft",
    "in_queue",
    "in_printing",
    "in_making",
    "ready_to_dispatch",
    "partial_dispatch",
    "completed",
    "cancelled",
}


def _get_user_allowed_categories(user) -> list[str] | None:
    """Return restricted category list for non-admin Managers, or None for full access."""
    if not user or not getattr(user, "is_authenticated", False):
        return []
    if getattr(user, "is_owner_admin", False):
        return None
    if hasattr(user, "get_allowed_item_categories"):
        cats = list(user.get_allowed_item_categories())
        # Both enabled => no restriction needed
        if set(cats) >= {ItemCategory.ID_CARD, ItemCategory.LANYARD}:
            return None
        return cats
    return None


def build_order_list_queryset(allowed_categories: list[str] | None = None) -> QuerySet[Order]:
    """Optimized queryset for listing orders with item counts and quantity totals (no N+1 or join inflation)."""
    item_scope_q = (
        Q(category__in=allowed_categories) if allowed_categories is not None else Q()
    )
    ordered_subquery = (
        OrderItem.objects.filter(Q(order_id=OuterRef("pk")) & item_scope_q)
        .values("order_id")
        .annotate(total=Sum("ordered_quantity"))
        .values("total")[:1]
    )
    dispatched_subquery = (
        OrderItem.objects.filter(Q(order_id=OuterRef("pk")) & item_scope_q)
        .values("order_id")
        .annotate(total=Sum("dispatched_quantity"))
        .values("total")[:1]
    )
    nil_subquery = (
        OrderItem.objects.filter(Q(order_id=OuterRef("pk")) & item_scope_q)
        .values("order_id")
        .annotate(total=Sum("nil_quantity"))
        .values("total")[:1]
    )
    active_labour_exists = Exists(
        OrderItem.objects.filter(
            Q(
                order_id=OuterRef("pk"),
                category="lanyard",
                production_job__printing_status="completed",
                production_job__is_production_completed=False,
                production_job__making_location="by_labour",
            )
            & item_scope_q
        ).exclude(order__status=OrderStatus.CANCELLED)
    )
    any_labour_exists = Exists(
        OrderItem.objects.filter(
            Q(
                order_id=OuterRef("pk"),
                category="lanyard",
                production_job__making_location="by_labour",
            )
            & item_scope_q
        ).exclude(order__status=OrderStatus.CANCELLED)
    )
    dispatch_ready_exists = Exists(
        OrderItem.objects.filter(
            Q(
                order_id=OuterRef("pk"),
                ordered_quantity__gt=F("dispatched_quantity") + F("nil_quantity"),
            )
            & item_scope_q
        )
        .filter(
            Q(production_job__is_ready_for_dispatch=True)
            | Q(production_job__is_production_completed=True)
        )
        .exclude(order__status__in=[OrderStatus.DRAFT, OrderStatus.CANCELLED])
    )
    undispatched_client_orders = (
        Order.objects.filter(client_id=OuterRef("client_id"))
        .exclude(status__in=[OrderStatus.COMPLETED, OrderStatus.CANCELLED])
        .order_by("-order_date", "-created_at")
    )
    is_undispatched_expr = ~Q(status__in=[OrderStatus.COMPLETED, OrderStatus.CANCELLED])
    items_qs = OrderItem.objects.select_related(
        "order",
        "lanyard_size_option",
        "hook_option",
        "holder_option",
        "production_job",
        "production_job__making_labourer",
    ).prefetch_related("production_job__making_assignments__labourer")
    if allowed_categories is not None:
        items_qs = items_qs.filter(category__in=allowed_categories)

    base_qs = Order.objects.all()
    if allowed_categories is not None:
        base_qs = base_qs.filter(items__category__in=allowed_categories).distinct()

    return (
        base_qs.select_related(
            "client",
            "original_order",
            "created_by",
            "updated_by",
        )
        .prefetch_related(
            Prefetch("items", queryset=items_qs),
            Prefetch(
                "items__replacement_items",
                queryset=OrderItem.objects.select_related("order"),
            ),
        )
        .annotate(
            item_count=Count(
                "items",
                filter=(Q(items__category__in=allowed_categories) if allowed_categories is not None else Q()),
                distinct=True,
            ),
            total_ordered_quantity=Coalesce(Subquery(ordered_subquery), Value(0)),
            total_dispatched_quantity=Coalesce(Subquery(dispatched_subquery), Value(0)),
            total_nil_quantity=Coalesce(Subquery(nil_subquery), Value(0)),
            has_active_labour=active_labour_exists,
            has_any_labour=any_labour_exists,
            has_dispatch_ready=dispatch_ready_exists,
            is_undispatched_group=Case(
                When(is_undispatched_expr, then=Value(1)),
                default=Value(0),
                output_field=IntegerField(),
            ),
            sort_group_date=Case(
                When(
                    is_undispatched_expr,
                    then=Coalesce(
                        Subquery(undispatched_client_orders.values("order_date")[:1]),
                        F("order_date"),
                    ),
                ),
                default=F("order_date"),
                output_field=DateField(),
            ),
            sort_group_created_at=Case(
                When(
                    is_undispatched_expr,
                    then=Coalesce(
                        Subquery(undispatched_client_orders.values("created_at")[:1]),
                        F("created_at"),
                    ),
                ),
                default=F("created_at"),
                output_field=DateTimeField(),
            ),
            replacement_orders_count=Count(
                "replacement_orders",
                filter=Q(replacement_orders__order_type=OrderType.REPLACEMENT)
                & ~Q(replacement_orders__status=OrderStatus.CANCELLED),
                distinct=True,
            ),
        )
    )


def build_order_detail_queryset(allowed_categories: list[str] | None = None) -> QuerySet[Order]:
    """Optimized queryset for retrieving a full order detail graph without N+1 queries."""
    detail_items_qs = OrderItem.objects.select_related(
        "order",
        "original_item",
        "card_type_option",
        "lanyard_size_option",
        "holder_option",
        "hook_option",
        "production_job",
        "production_job__making_labourer",
    ).prefetch_related(
        "accessories",
        "production_job__making_assignments__labourer",
        Prefetch(
            "replacement_items",
            queryset=OrderItem.objects.select_related("order").order_by("-created_at"),
        ),
    )
    if allowed_categories is not None:
        detail_items_qs = detail_items_qs.filter(category__in=allowed_categories)

    items_prefetch = Prefetch(
        "items",
        queryset=detail_items_qs,
    )
    replacement_orders_prefetch = Prefetch(
        "replacement_orders",
        queryset=Order.objects.prefetch_related("items", "items__production_job").order_by(
            "-order_date", "-created_at"
        ),
    )
    base_qs = Order.objects.all()
    if allowed_categories is not None:
        base_qs = base_qs.filter(items__category__in=allowed_categories).distinct()
    return base_qs.select_related(
        "client",
        "original_order",
        "created_by",
        "updated_by",
    ).prefetch_related(
        items_prefetch,
        replacement_orders_prefetch,
        "status_history",
    )


def filter_orders_queryset(queryset: QuerySet[Order], request: Request) -> QuerySet[Order]:
    """Apply search and filter query parameters consistently."""
    params = request.query_params

    search = (params.get("search") or "").strip()
    if search:
        queryset = queryset.filter(
            Q(order_number__icontains=search)
            | Q(client__name__icontains=search)
            | Q(items__item_name__icontains=search)
            | Q(notes__icontains=search)
        ).distinct()

    client_id = (params.get("client") or params.get("client_id") or "").strip()
    if client_id:
        try:
            uuid.UUID(client_id)
        except ValueError as exc:
            raise DRFValidationError({"client": "Invalid client identifier."}) from exc
        queryset = queryset.filter(client_id=client_id)

    status_param = (params.get("status") or "").strip()
    if status_param:
        if status_param == "active":
            queryset = queryset.exclude(status__in=[OrderStatus.COMPLETED, OrderStatus.CANCELLED])
        else:
            queryset = queryset.filter(status=status_param)

    in_office_param = (params.get("in_office") or "").strip().lower()
    if in_office_param in {"1", "true", "yes"}:
        queryset = (
            queryset.exclude(status__in=[OrderStatus.DRAFT, OrderStatus.CANCELLED])
            .filter(
                Q(items__ordered_quantity__gt=F("items__dispatched_quantity") + F("items__nil_quantity"))
                & (
                    Q(items__production_job__is_ready_for_dispatch=True)
                    | Q(items__production_job__is_production_completed=True)
                    | Q(status=OrderStatus.PARTIALLY_COMPLETED)
                )
            )
            .distinct()
        )

    stage_param = (params.get("stage") or "").strip()
    if stage_param:
        if stage_param not in VALID_ORDER_STAGE_KEYS:
            raise DRFValidationError({"stage": "Invalid order stage filter."})
        if stage_param == "draft":
            queryset = queryset.filter(status=OrderStatus.DRAFT)
        elif stage_param == "cancelled":
            queryset = queryset.filter(status=OrderStatus.CANCELLED)
        else:
            candidates = queryset.exclude(
                status__in=[OrderStatus.DRAFT, OrderStatus.CANCELLED]
            )
            matching_ids = [
                order.id
                for order in candidates
                if compute_order_stage(order)["stage_key"] == stage_param
            ]
            queryset = queryset.filter(id__in=matching_ids)

    order_type = (params.get("order_type") or "").strip()
    if order_type:
        queryset = queryset.filter(order_type=order_type)

    audience_type = (params.get("audience_type") or "").strip()
    if audience_type:
        queryset = queryset.filter(audience_type=audience_type)

    category = (params.get("category") or "").strip()
    if category:
        if category not in {ItemCategory.ID_CARD, ItemCategory.LANYARD}:
            raise DRFValidationError({"category": "Invalid item category filter."})
        queryset = queryset.filter(items__category=category).distinct()

    date_from = (params.get("date_from") or "").strip()
    if date_from:
        try:
            parsed_from = parse_date(date_from)
        except ValueError:
            parsed_from = None
        if parsed_from is None:
            raise DRFValidationError({"date_from": "Invalid date format. Use YYYY-MM-DD."})
        queryset = queryset.filter(order_date__gte=parsed_from)

    date_to = (params.get("date_to") or "").strip()
    if date_to:
        try:
            parsed_to = parse_date(date_to)
        except ValueError:
            parsed_to = None
        if parsed_to is None:
            raise DRFValidationError({"date_to": "Invalid date format. Use YYYY-MM-DD."})
        queryset = queryset.filter(order_date__lte=parsed_to)

    ordering = (params.get("ordering") or "order_desc").strip()
    if ordering == "order_asc":
        return queryset.order_by("order_date", "created_at")
    if ordering == "qty_desc":
        return queryset.order_by("-total_ordered_quantity", "-order_date", "-created_at")
    if ordering == "qty_asc":
        return queryset.order_by("total_ordered_quantity", "-order_date", "-created_at")
    if ordering == "labour_assigned":
        return queryset.order_by("-has_active_labour", "-has_any_labour", "-order_date", "-created_at")
    if ordering == "labour_unassigned":
        return queryset.order_by("has_any_labour", "has_active_labour", "-order_date", "-created_at")
    if ordering == "dispatch_ready":
        return queryset.order_by("-has_dispatch_ready", "-order_date", "-created_at")
    if ordering == "dispatch_not_ready":
        return queryset.order_by("has_dispatch_ready", "-order_date", "-created_at")
    return queryset.order_by(
        "-sort_group_date",
        "-sort_group_created_at",
        "-is_undispatched_group",
        "client_id",
        "-order_date",
        "-created_at",
    )


class OrderListCreateAPIView(generics.ListCreateAPIView):
    """List/filter orders or create a new Original Order (`GET/POST /api/v1/orders/`)."""

    permission_classes = [permissions.IsAuthenticated, HasModulePermission]

    @property
    def required_permission(self) -> str:
        if self.request.method == "POST":
            return "orders.manage"
        return "orders.view"

    def get_queryset(self) -> QuerySet[Order]:
        allowed = _get_user_allowed_categories(self.request.user)
        return filter_orders_queryset(
            build_order_list_queryset(allowed_categories=allowed), self.request
        )

    def get_serializer_class(self):
        if self.request.method == "POST":
            return OrderCreateSerializer
        return OrderListSerializer

    def create(self, request: Request, *args, **kwargs) -> Response:
        if not request.user.has_module_permission("orders.create"):
            raise PermissionDenied("You do not have permission to create orders.")
        serializer = OrderCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        allowed = _get_user_allowed_categories(request.user)
        if allowed is not None:
            for item_data in serializer.validated_data.get("items", []):
                if item_data.get("category") not in allowed:
                    raise PermissionDenied(
                        "You do not have permission to create orders for this product category."
                    )
        order = create_original_order(
            validated_data=serializer.validated_data,
            actor=request.user,
            request=request,
        )
        detailed = build_order_detail_queryset(allowed_categories=allowed).get(pk=order.pk)
        return Response(
            OrderDetailSerializer(detailed).data,
            status=status.HTTP_201_CREATED,
        )


class OrderRetrieveUpdateAPIView(generics.RetrieveUpdateDestroyAPIView):
    """Retrieve, update permitted metadata, or delete an order (`GET/PATCH/DELETE /api/v1/orders/{id}/`)."""

    permission_classes = [permissions.IsAuthenticated, HasModulePermission]
    http_method_names = ["get", "patch", "delete", "head", "options"]

    @property
    def required_permission(self) -> str:
        if self.request.method in {"PATCH", "DELETE"}:
            return "orders.manage"
        return "orders.view"

    def get_queryset(self) -> QuerySet[Order]:
        allowed = _get_user_allowed_categories(self.request.user)
        return build_order_detail_queryset(allowed_categories=allowed)

    def get_serializer_class(self):
        if self.request.method == "PATCH":
            return OrderUpdateSerializer
        return OrderDetailSerializer

    def partial_update(self, request: Request, *args, **kwargs) -> Response:
        order: Order = self.get_object()
        serializer = OrderUpdateSerializer(order, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        updated_order = update_order_with_items(
            order=order,
            validated_data=serializer.validated_data,
            actor=request.user,
            request=request,
        )
        refreshed = self.get_queryset().get(pk=updated_order.pk)
        return Response(OrderDetailSerializer(refreshed).data, status=status.HTTP_200_OK)

    def destroy(self, request: Request, *args, **kwargs) -> Response:
        if not request.user.has_module_permission("orders.delete"):
            raise PermissionDenied("You do not have permission to delete orders.")
        order: Order = self.get_object()
        delete_order(order=order, actor=request.user, request=request)
        return Response(status=status.HTTP_204_NO_CONTENT)


class OrderConfirmAPIView(APIView):
    """Transition a Draft order to Confirmed status (`POST /api/v1/orders/{id}/confirm/`)."""

    permission_classes = [permissions.IsAuthenticated, HasModulePermission]
    required_permission = "orders.manage"

    def post(self, request: Request, pk: str, *args, **kwargs) -> Response:
        if not isinstance(request.data, dict):
            raise DRFValidationError({"detail": "Request payload must be a JSON object."})
        order = get_object_or_404(Order, pk=pk)
        raw_reason = request.data.get("reason")
        reason = str(raw_reason).strip() if raw_reason is not None else "Order confirmed."
        transition_order_status(
            order=order,
            target_status=OrderStatus.CONFIRMED,
            reason=reason,
            actor=request.user,
            request=request,
        )
        refreshed = build_order_detail_queryset().get(pk=order.pk)
        return Response(OrderDetailSerializer(refreshed).data, status=status.HTTP_200_OK)


class OrderCancelAPIView(APIView):
    """Cancel an order with a mandatory reason (`POST /api/v1/orders/{id}/cancel/`)."""

    permission_classes = [permissions.IsAuthenticated, HasModulePermission]
    required_permission = "orders.manage"

    def post(self, request: Request, pk: str, *args, **kwargs) -> Response:
        if not isinstance(request.data, dict):
            raise DRFValidationError({"detail": "Request payload must be a JSON object."})
        order = get_object_or_404(Order, pk=pk)
        raw_reason = request.data.get("reason")
        reason = str(raw_reason).strip() if raw_reason is not None else ""
        transition_order_status(
            order=order,
            target_status=OrderStatus.CANCELLED,
            reason=reason,
            actor=request.user,
            request=request,
        )
        refreshed = build_order_detail_queryset().get(pk=order.pk)
        return Response(OrderDetailSerializer(refreshed).data, status=status.HTTP_200_OK)


class OrderStatusTransitionAPIView(APIView):
    """Controlled lifecycle status transition endpoint (`POST /api/v1/orders/{id}/transition/`)."""

    permission_classes = [permissions.IsAuthenticated, HasModulePermission]
    required_permission = "orders.manage"

    def post(self, request: Request, pk: str, *args, **kwargs) -> Response:
        if not isinstance(request.data, dict):
            raise DRFValidationError({"detail": "Request payload must be a JSON object."})
        order = get_object_or_404(Order, pk=pk)
        raw_status = request.data.get("status")
        raw_reason = request.data.get("reason")
        target_status = str(raw_status).strip() if raw_status is not None else ""
        reason = str(raw_reason).strip() if raw_reason is not None else ""
        transition_order_status(
            order=order,
            target_status=target_status,
            reason=reason,
            actor=request.user,
            request=request,
        )
        refreshed = build_order_detail_queryset().get(pk=order.pk)
        return Response(OrderDetailSerializer(refreshed).data, status=status.HTTP_200_OK)


class OrderHistoryListAPIView(generics.ListAPIView):
    """Retrieve status transition history for an order (`GET /api/v1/orders/{id}/history/`)."""

    serializer_class = OrderStatusHistorySerializer
    permission_classes = [permissions.IsAuthenticated, HasModulePermission]
    required_permission = "orders.view"
    pagination_class = None

    def get_queryset(self) -> QuerySet[OrderStatusHistory]:
        order = get_object_or_404(Order, pk=self.kwargs["pk"])
        return order.status_history.select_related("changed_by").order_by("-created_at")


class OrderReplacementsListCreateAPIView(APIView):
    """List or create Replacement Orders for an Original Order (`GET/POST /api/v1/orders/{id}/replacements/`)."""

    permission_classes = [permissions.IsAuthenticated, HasModulePermission]

    @property
    def required_permission(self) -> str:
        if self.request.method == "POST":
            return "orders.manage"
        return "orders.view"

    def get(self, request: Request, pk: str, *args, **kwargs) -> Response:
        original_order = get_object_or_404(Order, pk=pk)
        replacements = (
            build_order_list_queryset()
            .filter(original_order=original_order, order_type=OrderType.REPLACEMENT)
            .order_by("-order_date", "-created_at")
        )
        return Response(OrderListSerializer(replacements, many=True).data)

    def post(self, request: Request, pk: str, *args, **kwargs) -> Response:
        original_order = get_object_or_404(
            Order.objects.select_related("client"),
            pk=pk,
        )
        serializer = ReplacementOrderCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        replacement_order = create_replacement_order(
            original_order=original_order,
            validated_data=serializer.validated_data,
            actor=request.user,
            request=request,
        )
        detailed = build_order_detail_queryset().get(pk=replacement_order.pk)
        return Response(
            OrderDetailSerializer(detailed).data,
            status=status.HTTP_201_CREATED,
        )


class OrderItemReplacementsListAPIView(generics.ListAPIView):
    """List replacement item records referencing a specific Original OrderItem (`GET /api/v1/order-items/{id}/replacements/`)."""

    serializer_class = OrderItemReplacementSummarySerializer
    permission_classes = [permissions.IsAuthenticated, HasModulePermission]
    required_permission = "orders.view"
    pagination_class = None

    def get_queryset(self) -> QuerySet[OrderItem]:
        original_item = get_object_or_404(OrderItem, pk=self.kwargs["pk"])
        return original_item.replacement_items.select_related("order").order_by("-created_at")


class OrderItemQuantityUpdateAPIView(generics.UpdateAPIView):
    """Update quantities/notes or delete an OrderItem (`PATCH/DELETE /api/v1/order-items/{id}/`)."""

    serializer_class = OrderItemQuantityUpdateSerializer
    permission_classes = [permissions.IsAuthenticated, HasModulePermission]
    required_permission = "orders.manage"
    http_method_names = ["patch", "delete", "options"]
    queryset = OrderItem.objects.select_related(
        "order",
        "original_item",
        "card_type_option",
        "lanyard_size_option",
        "holder_option",
        "hook_option",
        "production_job",
        "production_job__making_labourer",
    ).prefetch_related(
        "accessories",
        "replacement_items__order",
        "production_job__making_assignments__labourer",
    )

    @transaction.atomic
    def partial_update(self, request: Request, *args, **kwargs) -> Response:
        item = get_object_or_404(
            OrderItem.objects.select_for_update().select_related("order"),
            pk=self.kwargs["pk"],
        )
        if not request.user.can_access_item_category(item.category):
            raise PermissionDenied(
                "You do not have permission to modify items in this product category."
            )
        Order.objects.select_for_update().filter(pk=item.order_id).first()
        prev_nil = item.nil_quantity
        prev_dispatched = item.dispatched_quantity
        serializer = self.get_serializer(item, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        if (
            "dispatched_quantity" in serializer.validated_data
            or "nil_quantity" in serializer.validated_data
        ) and not request.user.has_module_permission("orders.dispatch"):
            raise PermissionDenied(
                "You do not have permission to dispatch orders."
            )
        serializer.save()

        if "dispatched_quantity" in serializer.validated_data or "nil_quantity" in serializer.validated_data:
            sync_order_status_after_item_dispatch(item=item, actor=request.user)

        made_nil = item.nil_quantity > prev_nil
        undid_dispatch = item.dispatched_quantity < prev_dispatched or item.nil_quantity < prev_nil
        dispatched_delta = item.dispatched_quantity - prev_dispatched
        is_fully_closed = (item.dispatched_quantity + item.nil_quantity) >= item.ordered_quantity
        action_code = (
            "ORDER_ITEM_DISPATCH_UNDONE"
            if undid_dispatch
            else "ORDER_ITEM_REMAINING_MADE_NIL"
            if made_nil
            else "ORDER_ITEM_DISPATCHED"
            if dispatched_delta > 0
            else "ORDER_ITEM_QUANTITIES_UPDATED"
        )
        stage_badge = (
            "Dispatch Undone"
            if undid_dispatch
            else "Dispatched (Nil Cleared)"
            if made_nil
            else ("Dispatched" if is_fully_closed else "Partial Dispatch")
            if dispatched_delta > 0
            else "Quantities Updated"
        )
        summary_msg = (
            f"Undid dispatch on '{item.item_name}' ({item.order.order_number}): "
            f"restored {prev_dispatched} dispatched and {prev_nil} nil pcs back to office."
            if undid_dispatch
            else f"Marked remaining {item.nil_quantity - prev_nil} pcs nil on '{item.item_name}' "
            f"({item.order.order_number}): {item.dispatched_quantity} dispatched, {item.nil_quantity} nil."
            if made_nil
            else f"Dispatched {dispatched_delta} pcs of '{item.item_name}' "
            f"({item.order.order_number}) — {item.dispatched_quantity}/{item.ordered_quantity} total."
            if dispatched_delta > 0
            else f"Updated quantities on '{item.item_name}' ({item.order.order_number}): "
            f"prepared={item.prepared_quantity}, dispatched={item.dispatched_quantity}, nil={item.nil_quantity}."
        )
        record_audit_log(
            action=action_code,
            module="orders",
            summary=summary_msg,
            actor=request.user,
            target_type="OrderItem",
            target_id=str(item.id),
            metadata={
                "order_id": str(item.order_id),
                "order_number": item.order.order_number,
                "item_name": item.item_name,
                "stage_label": stage_badge,
                "ordered_quantity": item.ordered_quantity,
                "prepared_quantity": item.prepared_quantity,
                "dispatched_quantity": item.dispatched_quantity,
                "nil_quantity": item.nil_quantity,
            },
            request=request,
        )

        refreshed = self.get_queryset().get(pk=item.pk)
        return Response(OrderItemReadSerializer(refreshed).data, status=status.HTTP_200_OK)

    def delete(self, request: Request, *args, **kwargs) -> Response:
        item = get_object_or_404(OrderItem, pk=self.kwargs["pk"])
        if not request.user.can_access_item_category(item.category):
            raise PermissionDenied(
                "You do not have permission to delete items in this product category."
            )
        result = delete_order_item(item=item, actor=request.user, request=request)
        return Response(result, status=status.HTTP_200_OK)


class PendingInOfficeSummaryAPIView(APIView):
    """Return clients & orders ordered by highest remaining quantity in office (`GET /api/v1/orders/pending-summary/`)."""

    permission_classes = [permissions.IsAuthenticated, HasModulePermission]
    required_permission = "orders.view"

    def get(self, request: Request, *args, **kwargs) -> Response:
        client_id = (request.query_params.get("client") or request.query_params.get("client_id") or "").strip()
        if client_id:
            try:
                uuid.UUID(client_id)
            except ValueError as exc:
                raise DRFValidationError({"client": "Invalid client identifier."}) from exc
        return Response(
            get_pending_remaining_by_client_summary(client_id=client_id or None),
            status=status.HTTP_200_OK,
        )


class ClientOrderListAPIView(generics.ListAPIView):
    """List orders belonging to a specific client (`GET /api/v1/clients/{id}/orders/`)."""

    serializer_class = OrderListSerializer
    permission_classes = [permissions.IsAuthenticated, HasModulePermission]
    required_permission = "orders.view"

    def get_queryset(self) -> QuerySet[Order]:
        client = get_object_or_404(Client, pk=self.kwargs["pk"])
        allowed = _get_user_allowed_categories(self.request.user)
        queryset = build_order_list_queryset(allowed_categories=allowed).filter(client=client)
        return filter_orders_queryset(queryset, self.request)
