"""API views for retrieving and creating configurable product specification catalogs."""
import uuid

from django.db.models import QuerySet
from django.shortcuts import get_object_or_404
from django.utils.text import slugify
from rest_framework import generics, permissions, status
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.permissions import HasModulePermission
from apps.audit_logs.services import record_audit_log
from apps.common.utils import collapse_whitespace

from .models import ApplicableProduct, CatalogCategory, CatalogOption
from .serializers import CatalogOptionCreateSerializer, CatalogOptionSerializer


DEFAULT_APPLICABLE_BY_CATEGORY = {
    CatalogCategory.CARD_TYPE: ApplicableProduct.ID_CARD,
    CatalogCategory.LANYARD_SIZE: ApplicableProduct.LANYARD,
    CatalogCategory.HOOK: ApplicableProduct.LANYARD,
    CatalogCategory.HOLDER: ApplicableProduct.BOTH,
    CatalogCategory.ACCESSORY: ApplicableProduct.BOTH,
}


class CatalogOverviewAPIView(APIView):
    """GET all active catalog options or POST a custom option (`GET/POST /api/v1/catalog/`)."""

    permission_classes = [permissions.IsAuthenticated, HasModulePermission]

    @property
    def required_permission(self) -> str:
        return "orders.manage" if self.request.method == "POST" else "orders.view"

    def get(self, request: Request, *args, **kwargs) -> Response:
        options = CatalogOption.objects.active().order_by("category", "sort_order", "name")
        serialized = CatalogOptionSerializer(options, many=True).data

        grouped: dict[str, list[dict]] = {
            "card_types": [],
            "lanyard_sizes": [],
            "holders": [],
            "hooks": [],
            "accessories": [],
        }
        category_map = {
            CatalogCategory.CARD_TYPE: "card_types",
            CatalogCategory.LANYARD_SIZE: "lanyard_sizes",
            CatalogCategory.HOLDER: "holders",
            CatalogCategory.HOOK: "hooks",
            CatalogCategory.ACCESSORY: "accessories",
        }
        for item in serialized:
            bucket = category_map.get(item["category"])
            if bucket:
                grouped[bucket].append(item)

        return Response(grouped)

    def post(self, request: Request, *args, **kwargs) -> Response:
        serializer = CatalogOptionCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        v = serializer.validated_data

        category = v["category"]
        name = collapse_whitespace(v["name"])
        existing = CatalogOption.objects.active().filter(
            category=category,
            name__iexact=name,
        ).first()
        if existing is not None:
            return Response(CatalogOptionSerializer(existing).data, status=status.HTTP_200_OK)

        applicable_to = v.get("applicable_to") or DEFAULT_APPLICABLE_BY_CATEGORY.get(
            category, ApplicableProduct.BOTH
        )
        batch_capacity = v.get("batch_capacity")
        if category == CatalogCategory.LANYARD_SIZE and batch_capacity is None:
            batch_capacity = 30

        base_slug = slugify(name)[:32] or "item"
        code = f"custom_{category}_{base_slug}_{uuid.uuid4().hex[:6]}"
        option = CatalogOption.objects.create(
            category=category,
            code=code,
            name=name,
            description=(v.get("description") or "").strip(),
            applicable_to=applicable_to,
            sort_order=100,
            batch_capacity=batch_capacity,
        )
        record_audit_log(
            action="catalog_option_created",
            module="orders",
            summary=f"Added custom {option.get_category_display()} option '{option.name}'.",
            actor=request.user,
            target_type="CatalogOption",
            target_id=str(option.id),
            request=request,
        )
        return Response(CatalogOptionSerializer(option).data, status=status.HTTP_201_CREATED)


class CardTypeCatalogListAPIView(generics.ListAPIView):
    """List active ID card type catalog options (`GET /api/v1/catalog/card-types/`)."""

    serializer_class = CatalogOptionSerializer
    permission_classes = [permissions.IsAuthenticated, HasModulePermission]
    required_permission = "orders.view"
    pagination_class = None

    def get_queryset(self) -> QuerySet[CatalogOption]:
        return CatalogOption.objects.active().filter(category=CatalogCategory.CARD_TYPE)


class LanyardSizeCatalogListAPIView(generics.ListAPIView):
    """List active lanyard size catalog options (`GET /api/v1/catalog/lanyard-sizes/`)."""

    serializer_class = CatalogOptionSerializer
    permission_classes = [permissions.IsAuthenticated, HasModulePermission]
    required_permission = "orders.view"
    pagination_class = None

    def get_queryset(self) -> QuerySet[CatalogOption]:
        return CatalogOption.objects.active().filter(category=CatalogCategory.LANYARD_SIZE)


class AccessoryCatalogListAPIView(generics.ListAPIView):
    """List active holder, hook, and accessory options (`GET /api/v1/catalog/accessories/`)."""

    serializer_class = CatalogOptionSerializer
    permission_classes = [permissions.IsAuthenticated, HasModulePermission]
    required_permission = "orders.view"
    pagination_class = None

    def get_queryset(self) -> QuerySet[CatalogOption]:
        queryset = CatalogOption.objects.active().filter(
            category__in=[
                CatalogCategory.HOLDER,
                CatalogCategory.HOOK,
                CatalogCategory.ACCESSORY,
            ]
        )
        category = (self.request.query_params.get("category") or "").strip()
        applicable_to = (self.request.query_params.get("applicable_to") or "").strip()
        if category:
            queryset = queryset.filter(category=category)
        if applicable_to and applicable_to != "both":
            queryset = queryset.filter(applicable_to__in=[applicable_to, "both"])
        return queryset


class CatalogOptionDetailAPIView(APIView):
    """Archive/remove a catalog specification option (`DELETE /api/v1/catalog/{id}/`)."""

    permission_classes = [permissions.IsAuthenticated, HasModulePermission]
    required_permission = "orders.manage"

    def delete(self, request: Request, pk: str, *args, **kwargs) -> Response:
        option = get_object_or_404(CatalogOption.objects.active(), pk=pk)
        option.archive(user=request.user, reason="Removed from catalog options list.")
        record_audit_log(
            action="catalog_option_removed",
            module="orders",
            summary=f"Removed {option.get_category_display()} option '{option.name}'.",
            actor=request.user,
            target_type="CatalogOption",
            target_id=str(option.id),
            request=request,
        )
        return Response(status=status.HTTP_204_NO_CONTENT)
