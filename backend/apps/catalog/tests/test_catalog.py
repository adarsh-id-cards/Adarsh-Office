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
        assert "card_types" in res.json()
        assert "lanyard_sizes" in res.json()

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
