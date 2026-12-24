"""Tests for Catalog overview, filtered sub-endpoints, custom option creation, and permissions."""
import pytest
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APIClient

from apps.accounts.models import RolePermission, User, UserRole
from apps.catalog.models import CatalogCategory, CatalogOption


@pytest.mark.django_db
class TestCatalogEndpoints:
    def setup_method(self) -> None:
        self.user = User.objects.create_user(
            username="catalog_staff",
            email="catalog_staff@example.com",
            full_name="Catalog Staff",
            role=UserRole.OFFICE_WORKER,
            password="StrongPassword#2026",
        )
        self.api = APIClient()
        self.api.force_authenticate(user=self.user)

    def test_catalog_overview_subendpoints_and_custom_dedup(self) -> None:
        overview_url = reverse("v1:catalog-overview")
        res = self.api.get(overview_url)
        assert res.status_code == status.HTTP_200_OK
        assert res.json()["card_types"] == []
        assert res.json()["lanyard_sizes"] == []
        assert res.json()["holders"] == []
        assert res.json()["hooks"] == []
        assert res.json()["accessories"] == []

        # Create custom hook option
        create1 = self.api.post(
            overview_url,
            {"category": CatalogCategory.HOOK, "name": "Swivel Dog Hook"},
            format="json",
        )
        assert create1.status_code == status.HTTP_201_CREATED

        # Duplicate normalized name returns 200 OK with existing option
        create2 = self.api.post(
            overview_url,
            {"category": CatalogCategory.HOOK, "name": "  swivel  dog hook "},
            format="json",
        )
        assert create2.status_code == status.HTTP_200_OK
        assert create2.json()["id"] == create1.json()["id"]

        # Filtered sub-endpoints return HTTP 200 lists
        assert self.api.get(reverse("v1:catalog-card-types")).status_code == status.HTTP_200_OK
        assert self.api.get(reverse("v1:catalog-lanyard-sizes")).status_code == status.HTTP_200_OK
        assert self.api.get(reverse("v1:catalog-accessories")).status_code == status.HTTP_200_OK

        # Delete/archive custom hook option removes it from active overview while keeping DB row archived
        created_id = create1.json()["id"]
        # PATCH rename + duplicate guard
        patch_res = self.api.patch(
            reverse("v1:catalog-detail", kwargs={"pk": created_id}),
            {"name": "Heavy Swivel Hook"},
            format="json",
        )
        assert patch_res.status_code == status.HTTP_200_OK
        assert patch_res.json()["name"] == "Heavy Swivel Hook"

        strict_dup = self.api.post(
            overview_url,
            {"category": CatalogCategory.HOOK, "name": "heavy swivel hook", "strict": True},
            format="json",
        )
        assert strict_dup.status_code == status.HTTP_400_BAD_REQUEST

        del_res = self.api.delete(reverse("v1:catalog-detail", kwargs={"pk": created_id}))
        assert del_res.status_code == status.HTTP_204_NO_CONTENT
        overview_after = self.api.get(overview_url).json()
        assert all(h["id"] != created_id for h in overview_after["hooks"])
        assert CatalogOption.objects.get(pk=created_id).is_archived is True

        # Re-adding archived option name restores the unique record instead of creating a duplicate
        restore_res = self.api.post(
            overview_url,
            {"category": CatalogCategory.HOOK, "name": "Heavy Swivel Hook"},
            format="json",
        )
        assert restore_res.status_code == status.HTTP_201_CREATED
        assert restore_res.json()["id"] == created_id
        assert CatalogOption.objects.get(pk=created_id).is_archived is False

        # Permission enforcement on POST /catalog/
        RolePermission.objects.create(
            role=UserRole.OFFICE_WORKER,
            permission_code="orders.manage",
            is_granted=False,
        )
        blocked = self.api.post(
            overview_url,
            {"category": CatalogCategory.CARD_TYPE, "name": "Blocked Type"},
            format="json",
        )
        assert blocked.status_code == status.HTTP_403_FORBIDDEN
        assert not CatalogOption.objects.filter(name="Blocked Type").exists()
