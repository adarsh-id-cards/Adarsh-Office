"""API views for retrieving and creating configurable product specification catalogs."""
import uuid

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db.models import Count, QuerySet
from django.shortcuts import get_object_or_404
from django.utils.text import slugify
from rest_framework import generics, permissions, status
from rest_framework.exceptions import ValidationError as DRFValidationError
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.permissions import HasModulePermission
from apps.audit_logs.services import record_audit_log
from apps.common.utils import collapse_whitespace

from .models import ApplicableProduct, CatalogCategory, CatalogOption
from .serializers import (
    CatalogOptionCreateSerializer,
    CatalogOptionSerializer,
    CatalogOptionUpdateSerializer,
)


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
        return "catalog.manage" if self.request.method == "POST" else "orders.view"

    def get(self, request: Request, *args, **kwargs) -> Response:
        options = (
            CatalogOption.objects.active()
            .annotate(
                _card_cnt=Count("card_type_order_items", distinct=True),
                _size_cnt=Count("lanyard_size_order_items", distinct=True),
                _holder_cnt=Count("holder_order_items", distinct=True),
                _hook_cnt=Count("hook_order_items", distinct=True),
                _acc_cnt=Count("accessory_order_items", distinct=True),
            )
            .order_by("category", "sort_order", "name")
        )
        for opt in options:
            opt.usage_count = (
                opt._card_cnt + opt._size_cnt + opt._holder_cnt + opt._hook_cnt + opt._acc_cnt
            )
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
        if not name:
            raise DRFValidationError({"name": "Item option name cannot be blank."})

        existing = CatalogOption.objects.active().filter(
            category=category,
            name__iexact=name,
        ).first()
        if existing is not None:
            if request.data.get("strict"):
                raise DRFValidationError(
                    {"name": f"'{existing.name}' already exists in {existing.get_category_display()}."}
                )
            return Response(CatalogOptionSerializer(existing).data, status=status.HTTP_200_OK)

        applicable_to = v.get("applicable_to") or DEFAULT_APPLICABLE_BY_CATEGORY.get(
            category, ApplicableProduct.BOTH
        )
        batch_capacity = v.get("batch_capacity")
        if category == CatalogCategory.LANYARD_SIZE and batch_capacity is None:
            batch_capacity = 30

        archived_match = (
            CatalogOption.objects.filter(
                category=category,
                name__iexact=name,
                is_archived=True,
            )
            .first()
        )
        if archived_match is not None:
            archived_match.name = name
            archived_match.is_archived = False
            archived_match.archived_at = None
            archived_match.archived_by = None
            archived_match.archive_reason = ""
            archived_match.description = (v.get("description") or "").strip()
            archived_match.applicable_to = applicable_to
            archived_match.batch_capacity = batch_capacity
            archived_match.save()
            record_audit_log(
                action="catalog_option_restored",
                module="orders",
                summary=f"Restored {archived_match.get_category_display()} option '{archived_match.name}'.",
                actor=request.user,
                target_type="CatalogOption",
                target_id=str(archived_match.id),
                request=request,
            )
            return Response(CatalogOptionSerializer(archived_match).data, status=status.HTTP_201_CREATED)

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
    """Update or archive/remove a catalog specification option (`PATCH/DELETE /api/v1/catalog/{id}/`)."""

    permission_classes = [permissions.IsAuthenticated, HasModulePermission]
    required_permission = "catalog.manage"

    def patch(self, request: Request, pk: str, *args, **kwargs) -> Response:
        option = get_object_or_404(CatalogOption.objects.active(), pk=pk)
        serializer = CatalogOptionUpdateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        v = serializer.validated_data

        if "name" in v:
            cleaned_name = collapse_whitespace(v["name"])
            if not cleaned_name:
                raise DRFValidationError({"name": "Item option name cannot be blank."})
            dup = (
                CatalogOption.objects.active()
                .filter(category=option.category, name__iexact=cleaned_name)
                .exclude(pk=option.pk)
                .first()
            )
            if dup is not None:
                raise DRFValidationError(
                    {"name": f"'{dup.name}' already exists in {option.get_category_display()}."}
                )
            option.name = cleaned_name

        if "description" in v:
            option.description = (v["description"] or "").strip()

        if "batch_capacity" in v and option.category == CatalogCategory.LANYARD_SIZE:
            option.batch_capacity = v["batch_capacity"]

        try:
            option.full_clean()
        except DjangoValidationError as exc:
            raise DRFValidationError(
                exc.message_dict if hasattr(exc, "message_dict") else exc.messages
            ) from exc
        option.save()

        record_audit_log(
            action="catalog_option_updated",
            module="orders",
            summary=f"Updated {option.get_category_display()} option '{option.name}'.",
            actor=request.user,
            target_type="CatalogOption",
            target_id=str(option.id),
            request=request,
        )
        return Response(CatalogOptionSerializer(option).data, status=status.HTTP_200_OK)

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
