"""Tests for Labour management, archive/restore, validation, and material ledger permissions."""
import pytest
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APIClient

from apps.accounts.models import RolePermission, User, UserRole
from apps.labour.models import Labourer, LabourMaterialTransaction, MaterialTransactionType


@pytest.mark.django_db
class TestLabourEndpoints:
    def setup_method(self) -> None:
        self.user = User.objects.create_user(
            username="labour_staff",
            email="labour_staff@example.com",
            full_name="Labour Staff",
            role=UserRole.OFFICE_WORKER,
            password="StrongPassword#2026",
        )
        self.api = APIClient()
        self.api.force_authenticate(user=self.user)

    def test_labourer_create_archive_unarchive_and_bool_parsing(self) -> None:
        list_url = reverse("v1:labour:labourer-list-create")
        res = self.api.post(
            list_url,
            {"name": "Vikram Singh", "contact_number": "9876543210"},
            format="json",
        )
        assert res.status_code == status.HTTP_201_CREATED
        lab_id = res.json()["id"]

        # Duplicate normalized name rejected
        dup = self.api.post(list_url, {"name": "  vikram   singh "}, format="json")
        assert dup.status_code == status.HTTP_400_BAD_REQUEST

        detail_url = reverse("v1:labour:labourer-detail", kwargs={"labourer_id": lab_id})

        # String "false" must NOT archive the labourer
        no_arch = self.api.patch(detail_url, {"is_archived": "false"}, format="json")
        assert no_arch.status_code == status.HTTP_200_OK
        assert no_arch.json()["is_archived"] is False

        # Invalid boolean returns 400
        bad_bool = self.api.patch(detail_url, {"is_archived": "maybe"}, format="json")
        assert bad_bool.status_code == status.HTTP_400_BAD_REQUEST

        # Invalid joined_date returns 400
        bad_date = self.api.patch(detail_url, {"joined_date": "not-a-date"}, format="json")
        assert bad_date.status_code == status.HTTP_400_BAD_REQUEST

        # Non-dict JSON body returns 400 (not 500)
        bad_body = self.api.patch(detail_url, ["not", "a", "dict"], format="json")
        assert bad_body.status_code == status.HTTP_400_BAD_REQUEST

        # Archive works cleanly (regression for archive(actor=...) TypeError)
        arch = self.api.patch(
            detail_url,
            {"is_archived": True, "archive_reason": "Moved away"},
            format="json",
        )
        assert arch.status_code == status.HTTP_200_OK
        assert arch.json()["is_archived"] is True

        # Unarchive works cleanly (regression for missing restore() AttributeError)
        unarch = self.api.patch(detail_url, {"is_archived": False}, format="json")
        assert unarch.status_code == status.HTTP_200_OK
        assert unarch.json()["is_archived"] is False

    def test_labourer_material_delete_guard_and_permissions(self) -> None:
        lab = Labourer.objects.create(name="Material Guard Worker", created_by=self.user)
        used_tx = LabourMaterialTransaction.objects.create(
            labourer=lab,
            transaction_type=MaterialTransactionType.USED,
            material_name="Jointer (16 mm)",
            unit="pcs",
            quantity=100,
            created_by=self.user,
        )
        del_url = reverse(
            "v1:labour:labourer-material-detail",
            kwargs={"labourer_id": lab.id, "tx_id": used_tx.id},
        )
        # Auto-consumed USED rows cannot be deleted manually
        blocked = self.api.delete(del_url)
        assert blocked.status_code == status.HTTP_400_BAD_REQUEST

        # Revoking labour.manage blocks POST /labourers/
        RolePermission.objects.create(
            role=UserRole.OFFICE_WORKER,
            permission_code="labour.manage",
            is_granted=False,
        )
        forbidden = self.api.post(
            reverse("v1:labour:labourer-list-create"),
            {"name": "Blocked Worker"},
            format="json",
        )
        assert forbidden.status_code == status.HTTP_403_FORBIDDEN

    def test_give_and_return_materials_without_any_assigned_order(self) -> None:
        lab = Labourer.objects.create(name="Advance Stock Worker", created_by=self.user)
        mat_url = reverse("v1:labour:labourer-materials", kwargs={"labourer_id": lab.id})

        # Give material with NO order assigned (production_job=None)
        give_res = self.api.post(
            mat_url,
            {
                "material_name": "Jointer (16 mm)",
                "unit": "pcs",
                "quantity": 500,
                "transaction_type": "given",
                "notes": "Advance stock for next week",
                "production_job": None,
            },
            format="json",
        )
        assert give_res.status_code == status.HTTP_201_CREATED
        tx_id = give_res.json()["transaction"]["id"]
        assert give_res.json()["transaction"]["order_number"] == ""
        assert give_res.json()["transaction"]["notes"] == "Advance stock for next week"

        # Return partial material without order
        ret_res = self.api.post(
            mat_url,
            {
                "material_name": "Jointer (16 mm)",
                "unit": "pcs",
                "quantity": 100,
                "transaction_type": "returned",
                "notes": "Returned unused",
                "production_job": None,
            },
            format="json",
        )
        assert ret_res.status_code == status.HTTP_201_CREATED

        # Verify balance reflects 400 on hand with 0 assigned orders
        ledger = self.api.get(mat_url).json()
        assert len(ledger["balances"]) == 1
        assert ledger["balances"][0]["on_hand_quantity"] == 400
        assert ledger["balances"][0]["required_quantity"] == 0

        # Edit quantity cleanly via PATCH (updates balance to 250 - 100 = 150) & reject invalid <= 0
        detail_mat_url = reverse(
            "v1:labour:labourer-material-detail",
            kwargs={"labourer_id": lab.id, "tx_id": tx_id},
        )
        assert self.api.patch(detail_mat_url, {"quantity": 0}, format="json").status_code == status.HTTP_400_BAD_REQUEST
        patch_res = self.api.patch(detail_mat_url, {"quantity": 250}, format="json")
        assert patch_res.status_code == status.HTTP_200_OK
        assert patch_res.json()["transaction"]["quantity"] == 250
        assert patch_res.json()["labourer"]["material_balances"][0]["on_hand_quantity"] == 150

        # Delete manual entry cleanly
        assert self.api.delete(detail_mat_url).status_code == status.HTTP_204_NO_CONTENT
