"""Comprehensive tests for Phase 2 Orders, OrderItems, Specifications, Replacements, Quantities, and Lifecycle."""
import pytest
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APIClient

from apps.accounts.models import RolePermission, User, UserRole
from apps.catalog.models import ApplicableProduct, CatalogCategory, CatalogOption
from apps.clients.models import Client
from apps.orders.models import Order, OrderItem, OrderStatus, OrderType


@pytest.mark.django_db
class TestOrdersAndReplacements:
    def setup_method(self) -> None:
        self.user = User.objects.create_user(
            username="adarsh.staff",
            email="staff@adarshidcards.local",
            full_name="Adarsh Office Staff",
            password="SecurePassword123!",
            role=UserRole.OFFICE_WORKER,
        )
        self.api = APIClient()
        self.api.force_authenticate(user=self.user)

        # Ensure baseline catalog options exist for test assertions
        self.card_type_pvc, _ = CatalogOption.objects.get_or_create(
            code="card_pvc_cr80",
            defaults={
                "category": CatalogCategory.CARD_TYPE,
                "name": "Standard PVC CR80 Card",
                "applicable_to": ApplicableProduct.ID_CARD,
                "sort_order": 1,
            },
        )
        self.size_12mm, _ = CatalogOption.objects.get_or_create(
            code="lanyard_12mm",
            defaults={
                "category": CatalogCategory.LANYARD_SIZE,
                "name": "12 mm",
                "applicable_to": ApplicableProduct.LANYARD,
                "sort_order": 1,
            },
        )
        self.size_16mm, _ = CatalogOption.objects.get_or_create(
            code="lanyard_16mm",
            defaults={
                "category": CatalogCategory.LANYARD_SIZE,
                "name": "16 mm",
                "applicable_to": ApplicableProduct.LANYARD,
                "sort_order": 2,
            },
        )
        self.size_20mm, _ = CatalogOption.objects.get_or_create(
            code="lanyard_20mm",
            defaults={
                "category": CatalogCategory.LANYARD_SIZE,
                "name": "20 mm",
                "applicable_to": ApplicableProduct.LANYARD,
                "sort_order": 3,
            },
        )
        self.holder_soft, _ = CatalogOption.objects.get_or_create(
            code="holder_soft_pvc",
            defaults={
                "category": CatalogCategory.HOLDER,
                "name": "Transparent Soft PVC Holder",
                "applicable_to": ApplicableProduct.BOTH,
                "sort_order": 1,
            },
        )
        self.hook_dog, _ = CatalogOption.objects.get_or_create(
            code="hook_dog_metal",
            defaults={
                "category": CatalogCategory.HOOK,
                "name": "Metal Dog Hook",
                "applicable_to": ApplicableProduct.LANYARD,
                "sort_order": 1,
            },
        )
        self.acc_yoyo, _ = CatalogOption.objects.get_or_create(
            code="acc_yoyo_reel",
            defaults={
                "category": CatalogCategory.ACCESSORY,
                "name": "Yo-Yo Retractable Reel",
                "applicable_to": ApplicableProduct.BOTH,
                "sort_order": 1,
            },
        )

    def test_create_combined_order_with_inline_client_creation_and_multiple_items(self) -> None:
        url = reverse("v1:order-list-create")
        payload = {
            "client_name": "ABC Public School",
            "status": "confirmed",
            "notes": "Urgent school reopening batch",
            "items": [
                {
                    "item_name": "Student ID Cards",
                    "category": "id_card",
                    "ordered_quantity": 1000,
                    "card_orientation": "vertical",
                    "card_printing": "double_sided",
                    "card_type_option": str(self.card_type_pvc.id),
                    "holder_requirement": "required",
                    "holder_option": str(self.holder_soft.id),
                },
                {
                    "item_name": "Staff ID Cards",
                    "category": "id_card",
                    "ordered_quantity": 50,
                    "card_orientation": "horizontal",
                    "card_printing": "single_sided",
                    "holder_requirement": "not_required",
                },
                {
                    "item_name": "School Lanyards",
                    "category": "lanyard",
                    "ordered_quantity": 1000,
                    "lanyard_size_option": str(self.size_16mm.id),
                    "lanyard_design_requirements": "Navy blue with school crest",
                    "lanyard_printing_specs": "Double-sided multi-colour sublimation",
                    "hook_requirement": "required",
                    "hook_option": str(self.hook_dog.id),
                    "holder_requirement": "attach_later",
                    "attachment_party": "completed_by_adarsh",
                    "accessory_ids": [str(self.acc_yoyo.id)],
                },
            ],
        }

        res = self.api.post(url, payload, format="json")
        assert res.status_code == status.HTTP_201_CREATED
        data = res.json()

        assert data["order_number"].startswith("ORD-")
        assert data["client_name"] == "ABC Public School"
        assert data["order_type"] == OrderType.ORIGINAL
        assert data["total_ordered_quantity"] == 2050
        assert len(data["items"]) == 3

        # Confirm inline client was saved once
        assert Client.objects.filter(normalized_name="abc public school").count() == 1

        # Calling again with same client_name reuses existing client without duplicating
        res2 = self.api.post(
            url,
            {
                "client_name": "  abc   PUBLIC school ",
                "items": [
                    {
                        "item_name": "Visitor Cards",
                        "category": "id_card",
                        "ordered_quantity": 25,
                        "card_orientation": "vertical",
                        "card_printing": "single_sided",
                    }
                ],
            },
            format="json",
        )
        assert res2.status_code == status.HTTP_201_CREATED
        assert Client.objects.filter(normalized_name="abc public school").count() == 1
        assert res2.json()["order_number"] != data["order_number"]

    def test_card_only_and_lanyard_only_orders_are_valid(self) -> None:
        url = reverse("v1:order-list-create")
        client = Client.objects.create(name="Metro Hospital", created_by=self.user)

        # 1. Card-only order with empty holder explicitly 'not_selected' (does not invent accessory)
        card_res = self.api.post(
            url,
            {
                "client_id": str(client.id),
                "items": [
                    {
                        "item_name": "Doctor ID Cards",
                        "category": "id_card",
                        "ordered_quantity": 120,
                        "card_orientation": "vertical",
                        "card_printing": "double_sided",
                        "holder_requirement": "not_selected",
                    }
                ],
            },
            format="json",
        )
        assert card_res.status_code == status.HTTP_201_CREATED
        card_item = card_res.json()["items"][0]
        assert card_item["holder_requirement"] == "not_selected"
        assert card_item["holder_option"] is None

        # 2. Lanyard-only order
        lanyard_res = self.api.post(
            url,
            {
                "client_id": str(client.id),
                "items": [
                    {
                        "item_name": "Printed Lanyards 20mm",
                        "category": "lanyard",
                        "ordered_quantity": 300,
                        "lanyard_size_option": str(self.size_20mm.id),
                        "hook_requirement": "not_required",
                        "holder_requirement": "not_required",
                        "attachment_party": "completed_by_client",
                    }
                ],
            },
            format="json",
        )
        assert lanyard_res.status_code == status.HTTP_201_CREATED
        lanyard_item = lanyard_res.json()["items"][0]
        assert lanyard_item["category"] == "lanyard"
        assert lanyard_item["attachment_party"] == "completed_by_client"

    def test_atomic_rollback_on_invalid_item_specification_or_quantity(self) -> None:
        url = reverse("v1:order-list-create")

        # Item 2 is missing lanyard_size_option -> entire order AND inline client must roll back
        bad_payload = {
            "client_name": "Rollback Test Institute",
            "items": [
                {
                    "item_name": "Valid Card",
                    "category": "id_card",
                    "ordered_quantity": 100,
                    "card_orientation": "vertical",
                    "card_printing": "single_sided",
                },
                {
                    "item_name": "Invalid Lanyard Without Size",
                    "category": "lanyard",
                    "ordered_quantity": 100,
                },
            ],
        }
        res = self.api.post(url, bad_payload, format="json")
        assert res.status_code == status.HTTP_400_BAD_REQUEST
        assert Order.objects.count() == 0
        assert Client.objects.filter(normalized_name="rollback test institute").count() == 0

        # Zero quantity rejected
        zero_qty_res = self.api.post(
            url,
            {
                "client_name": "Zero Qty School",
                "items": [
                    {
                        "item_name": "Cards",
                        "category": "id_card",
                        "ordered_quantity": 0,
                        "card_orientation": "vertical",
                        "card_printing": "single_sided",
                    }
                ],
            },
            format="json",
        )
        assert zero_qty_res.status_code == status.HTTP_400_BAD_REQUEST

    def test_replacement_order_creation_and_independent_quantity_tracking(self) -> None:
        # 1. Create Original Order #1001 for ABC Public School (1,000 Student IDs + 50 Staff IDs)
        order_url = reverse("v1:order-list-create")
        orig_res = self.api.post(
            order_url,
            {
                "client_name": "ABC Public School",
                "status": "confirmed",
                "items": [
                    {
                        "item_name": "Student ID Cards",
                        "category": "id_card",
                        "ordered_quantity": 1000,
                        "card_orientation": "vertical",
                        "card_printing": "double_sided",
                    },
                    {
                        "item_name": "Staff ID Cards",
                        "category": "id_card",
                        "ordered_quantity": 50,
                        "card_orientation": "horizontal",
                        "card_printing": "single_sided",
                    },
                ],
            },
            format="json",
        )
        assert orig_res.status_code == status.HTTP_201_CREATED
        orig_data = orig_res.json()
        orig_order_id = orig_data["id"]
        student_item_id = orig_data["items"][0]["id"]
        staff_item_id = orig_data["items"][1]["id"]

        # 2. Create Replacement Order with 10 Student IDs (lost) and 2 Staff IDs (incorrect_info)
        rep_url = reverse("v1:order-replacements", kwargs={"pk": orig_order_id})
        rep_res = self.api.post(
            rep_url,
            {
                "status": "confirmed",
                "notes": "Mid-term replacement batch",
                "items": [
                    {
                        "original_item": student_item_id,
                        "ordered_quantity": 10,
                        "replacement_reason": "lost",
                        "replacement_reason_notes": "Grade 8 & 9 students",
                    },
                    {
                        "original_item": staff_item_id,
                        "ordered_quantity": 2,
                        "replacement_reason": "incorrect_info",
                        "replacement_reason_notes": "Spelling correction on designation",
                    },
                ],
            },
            format="json",
        )
        assert rep_res.status_code == status.HTTP_201_CREATED
        rep_data = rep_res.json()
        assert rep_data["order_type"] == OrderType.REPLACEMENT
        assert rep_data["original_order"] == orig_order_id
        assert rep_data["total_ordered_quantity"] == 12
        assert len(rep_data["items"]) == 2

        # 3. Verify original order quantities remain 1,000 and 50 (NOT mutated to 1,010 and 52!)
        orig_detail_url = reverse("v1:order-detail", kwargs={"pk": orig_order_id})
        refreshed_orig = self.api.get(orig_detail_url).json()
        assert refreshed_orig["total_ordered_quantity"] == 1050
        assert refreshed_orig["total_replacement_quantity"] == 12

        student_orig_item = refreshed_orig["items"][0]
        staff_orig_item = refreshed_orig["items"][1]
        assert student_orig_item["ordered_quantity"] == 1000
        assert student_orig_item["original_ordered_quantity"] == 1000
        assert student_orig_item["replacement_quantity"] == 10
        assert len(student_orig_item["replacement_items"]) == 1

        assert staff_orig_item["ordered_quantity"] == 50
        assert staff_orig_item["original_ordered_quantity"] == 50
        assert staff_orig_item["replacement_quantity"] == 2

        # 4. Verify `/api/v1/order-items/{id}/replacements/` endpoint
        item_rep_url = reverse("v1:order-item-replacements", kwargs={"pk": student_item_id})
        item_rep_res = self.api.get(item_rep_url)
        assert item_rep_res.status_code == status.HTTP_200_OK
        assert len(item_rep_res.json()) == 1
        assert item_rep_res.json()[0]["ordered_quantity"] == 10

    def test_reject_cross_client_or_cross_order_replacement_associations(self) -> None:
        order_url = reverse("v1:order-list-create")
        order_a = self.api.post(
            order_url,
            {
                "client_name": "Client Alpha",
                "items": [
                    {
                        "item_name": "Alpha Cards",
                        "category": "id_card",
                        "ordered_quantity": 100,
                        "card_orientation": "vertical",
                        "card_printing": "single_sided",
                    }
                ],
            },
            format="json",
        ).json()
        order_b = self.api.post(
            order_url,
            {
                "client_name": "Client Beta",
                "items": [
                    {
                        "item_name": "Beta Cards",
                        "category": "id_card",
                        "ordered_quantity": 200,
                        "card_orientation": "vertical",
                        "card_printing": "single_sided",
                    }
                ],
            },
            format="json",
        ).json()

        rep_url_a = reverse("v1:order-replacements", kwargs={"pk": order_a["id"]})

        # Attempt to pass Client Beta's item into Client Alpha's replacement endpoint
        cross_item_res = self.api.post(
            rep_url_a,
            {
                "items": [
                    {
                        "original_item": order_b["items"][0]["id"],
                        "ordered_quantity": 5,
                        "replacement_reason": "damaged",
                    }
                ],
            },
            format="json",
        )
        assert cross_item_res.status_code == status.HTTP_400_BAD_REQUEST

        # Attempt to pass Client Beta's client_id with Client Alpha's order
        cross_client_res = self.api.post(
            rep_url_a,
            {
                "client_id": order_b["client"],
                "items": [
                    {
                        "original_item": order_a["items"][0]["id"],
                        "ordered_quantity": 5,
                        "replacement_reason": "damaged",
                    }
                ],
            },
            format="json",
        )
        assert cross_client_res.status_code == status.HTTP_400_BAD_REQUEST

    def test_item_dispatch_quantity_limits_and_client_profile_aggregates(self) -> None:
        order_url = reverse("v1:order-list-create")
        created = self.api.post(
            order_url,
            {
                "client_name": "Greenwood High",
                "items": [
                    {
                        "item_name": "Student IDs",
                        "category": "id_card",
                        "ordered_quantity": 100,
                        "card_orientation": "vertical",
                        "card_printing": "double_sided",
                    }
                ],
            },
            format="json",
        ).json()
        item_id = created["items"][0]["id"]
        item_update_url = reverse("v1:order-item-update", kwargs={"pk": item_id})

        # Valid partial dispatch (40 of 100)
        ok_res = self.api.patch(
            item_update_url,
            {"prepared_quantity": 60, "dispatched_quantity": 40},
            format="json",
        )
        assert ok_res.status_code == status.HTTP_200_OK
        assert ok_res.json()["dispatched_quantity"] == 40
        assert ok_res.json()["remaining_quantity"] == 60

        # Exceeding ordered quantity (105 > 100) is rejected
        exceed_res = self.api.patch(
            item_update_url,
            {"dispatched_quantity": 105},
            format="json",
        )
        assert exceed_res.status_code == status.HTTP_400_BAD_REQUEST

        # Verify client profile totals reflect ordered and dispatched quantities
        client_detail_url = reverse("v1:client-detail", kwargs={"pk": created["client"]})
        client_profile = self.api.get(client_detail_url).json()
        assert client_profile["total_ordered_quantity"] == 100
        assert client_profile["total_dispatched_quantity"] == 40

    def test_order_lifecycle_status_transitions_and_history(self) -> None:
        order_url = reverse("v1:order-list-create")
        order = self.api.post(
            order_url,
            {
                "client_name": "Lifecycle College",
                "status": "draft",
                "items": [
                    {
                        "item_name": "Faculty IDs",
                        "category": "id_card",
                        "ordered_quantity": 30,
                        "card_orientation": "horizontal",
                        "card_printing": "single_sided",
                    }
                ],
            },
            format="json",
        ).json()
        order_id = order["id"]

        # Invalid jump directly from Draft to Completed is rejected
        transition_url = reverse("v1:order-transition", kwargs={"pk": order_id})
        bad_jump = self.api.post(
            transition_url,
            {"status": OrderStatus.COMPLETED},
            format="json",
        )
        assert bad_jump.status_code == status.HTTP_400_BAD_REQUEST

        # Confirm order via /confirm/
        confirm_url = reverse("v1:order-confirm", kwargs={"pk": order_id})
        conf_res = self.api.post(
            confirm_url,
            {"reason": "Client approved proofs"},
            format="json",
        )
        assert conf_res.status_code == status.HTTP_200_OK
        assert conf_res.json()["status"] == OrderStatus.CONFIRMED

        # Cancel requires a reason
        cancel_url = reverse("v1:order-cancel", kwargs={"pk": order_id})
        no_reason_res = self.api.post(cancel_url, {"reason": ""}, format="json")
        assert no_reason_res.status_code == status.HTTP_400_BAD_REQUEST

        cancel_res = self.api.post(
            cancel_url,
            {"reason": "Client requested hold and cancellation"},
            format="json",
        )
        assert cancel_res.status_code == status.HTTP_200_OK
        assert cancel_res.json()["status"] == OrderStatus.CANCELLED

        # Verify history endpoint
        history_url = reverse("v1:order-history", kwargs={"pk": order_id})
        hist_res = self.api.get(history_url)
        assert hist_res.status_code == status.HTTP_200_OK
        assert len(hist_res.json()) == 3

    def test_idempotency_and_permission_enforcement(self) -> None:
        order_url = reverse("v1:order-list-create")
        payload = {
            "client_name": "Idempotent School",
            "idempotency_key": "idem-key-12345",
            "items": [
                {
                    "item_name": "Student Cards",
                    "category": "id_card",
                    "ordered_quantity": 50,
                    "card_orientation": "vertical",
                    "card_printing": "single_sided",
                }
            ],
        }
        res1 = self.api.post(order_url, payload, format="json")
        res2 = self.api.post(order_url, payload, format="json")
        assert res1.status_code == status.HTTP_201_CREATED
        assert res2.status_code == status.HTTP_201_CREATED
        assert res1.json()["id"] == res2.json()["id"]
        assert OrderItem.objects.filter(order_id=res1.json()["id"]).count() == 1

        # Revoke orders.manage from office_worker and verify 403 Forbidden on POST
        RolePermission.objects.create(
            role=UserRole.OFFICE_WORKER,
            permission_code="orders.manage",
            is_granted=False,
        )
        forbidden_res = self.api.post(
            order_url,
            {
                "client_name": "Blocked School",
                "items": payload["items"],
            },
            format="json",
        )
        assert forbidden_res.status_code == status.HTTP_403_FORBIDDEN

    def test_order_list_totals_no_cross_join_multiplication_and_dispatch_sync(self) -> None:
        order_url = reverse("v1:order-list-create")
        create_res = self.api.post(
            order_url,
            {
                "client_name": "Cross Join Check School",
                "status": "confirmed",
                "items": [
                    {
                        "item_name": "Cards A",
                        "category": "id_card",
                        "ordered_quantity": 100,
                        "card_orientation": "vertical",
                        "card_printing": "double_sided",
                    },
                    {
                        "item_name": "Cards B",
                        "category": "id_card",
                        "ordered_quantity": 50,
                        "card_orientation": "horizontal",
                        "card_printing": "single_sided",
                    },
                ],
            },
            format="json",
        )
        assert create_res.status_code == status.HTTP_201_CREATED
        orig = create_res.json()
        orig_id = orig["id"]
        item1_id = orig["items"][0]["id"]
        item2_id = orig["items"][1]["id"]

        # Create 2 replacement orders so join multiplication would distort sums if present
        rep_url = reverse("v1:order-replacements", kwargs={"pk": orig_id})
        for qty in (5, 7):
            r = self.api.post(
                rep_url,
                {
                    "status": "confirmed",
                    "items": [
                        {
                            "original_item": item1_id,
                            "ordered_quantity": qty,
                            "replacement_reason": "lost",
                        }
                    ],
                },
                format="json",
            )
            assert r.status_code == status.HTTP_201_CREATED

        # Dispatch partial quantity on item 1 -> status syncs to partially_completed
        patch_res = self.api.patch(
            reverse("v1:order-item-update", kwargs={"pk": item1_id}),
            {"dispatched_quantity": 40},
            format="json",
        )
        assert patch_res.status_code == status.HTTP_200_OK

        list_res = self.api.get(order_url, {"search": orig["order_number"]})
        assert list_res.status_code == status.HTTP_200_OK
        row = list_res.json()["results"][0]
        assert row["total_ordered_quantity"] == 150
        assert row["total_dispatched_quantity"] == 40
        assert row["replacement_orders_count"] == 2
        assert row["status"] == OrderStatus.PARTIALLY_COMPLETED

        # Complete production on both items so full dispatch transitions order to COMPLETED
        for item in orig["items"]:
            job_id = item["production_job"]["id"]
            qty = item["ordered_quantity"]
            self.api.post(reverse("v1:production-design-start", kwargs={"pk": job_id}), format="json")
            self.api.post(reverse("v1:production-design-approve", kwargs={"pk": job_id}), format="json")
            self.api.post(
                reverse("v1:production-job-printing-runs", kwargs={"pk": job_id}),
                {"planned_quantity": qty, "actual_printed_quantity": qty, "rejected_quantity": 0},
                format="json",
            )
            self.api.post(
                reverse("v1:production-job-complete", kwargs={"pk": job_id}),
                {"ready_for_packing_quantity": qty},
                format="json",
            )

        # Finish dispatching remaining items -> auto-completes order
        self.api.patch(
            reverse("v1:order-item-update", kwargs={"pk": item1_id}),
            {"dispatched_quantity": 100},
            format="json",
        )
        self.api.patch(
            reverse("v1:order-item-update", kwargs={"pk": item2_id}),
            {"dispatched_quantity": 50},
            format="json",
        )
        detail = self.api.get(reverse("v1:order-detail", kwargs={"pk": orig_id})).json()
        assert detail["status"] == OrderStatus.COMPLETED

    def test_invalid_filters_draft_dispatch_block_and_client_bool_parsing(self) -> None:
        order_url = reverse("v1:order-list-create")
        assert self.api.get(order_url, {"client": "not-a-uuid"}).status_code == status.HTTP_400_BAD_REQUEST
        assert self.api.get(order_url, {"date_from": "2026-02-31"}).status_code == status.HTTP_400_BAD_REQUEST
        assert self.api.get(order_url, {"date_to": "not-a-date"}).status_code == status.HTTP_400_BAD_REQUEST

        # Draft order blocks item dispatch
        draft_res = self.api.post(
            order_url,
            {
                "client_name": "Draft Guard Client",
                "status": "draft",
                "items": [
                    {
                        "item_name": "Draft Cards",
                        "category": "id_card",
                        "ordered_quantity": 10,
                        "card_orientation": "vertical",
                        "card_printing": "single_sided",
                    }
                ],
            },
            format="json",
        )
        assert draft_res.status_code == status.HTTP_201_CREATED
        draft_data = draft_res.json()
        draft_item_id = draft_data["items"][0]["id"]
        blocked = self.api.patch(
            reverse("v1:order-item-update", kwargs={"pk": draft_item_id}),
            {"dispatched_quantity": 5},
            format="json",
        )
        assert blocked.status_code == status.HTTP_400_BAD_REQUEST

        # Client PATCH "is_archived": "false" does not archive client
        client_id = draft_data["client"]
        c_patch = self.api.patch(
            reverse("v1:client-detail", kwargs={"pk": client_id}),
            {"is_archived": "false"},
            format="json",
        )
        assert c_patch.status_code == status.HTTP_200_OK
        assert c_patch.json()["is_archived"] is False

    def test_pending_in_office_summary_ranks_by_highest_remaining_and_splits_categories(self) -> None:
        order_url = reverse("v1:order-list-create")
        self.api.post(
            order_url,
            {
                "client_name": "Smaller Pending School",
                "status": "confirmed",
                "items": [
                    {
                        "item_name": "Student Cards",
                        "category": "id_card",
                        "ordered_quantity": 40,
                        "card_orientation": "vertical",
                        "card_printing": "single_sided",
                    }
                ],
            },
            format="json",
        )
        big_res = self.api.post(
            order_url,
            {
                "client_name": "Largest Pending Academy",
                "status": "confirmed",
                "items": [
                    {
                        "item_name": "Student ID Cards",
                        "category": "id_card",
                        "ordered_quantity": 200,
                        "card_orientation": "vertical",
                        "card_printing": "double_sided",
                    },
                    {
                        "item_name": "School Lanyards",
                        "category": "lanyard",
                        "ordered_quantity": 150,
                        "lanyard_size_option": str(self.size_16mm.id),
                    },
                ],
            },
            format="json",
        )
        assert big_res.status_code == status.HTTP_201_CREATED
        card_item_id = big_res.json()["items"][0]["id"]
        # Dispatch 50 of 200 ID cards -> 150 ID cards + 150 lanyards = 300 remaining
        self.api.patch(
            reverse("v1:order-item-update", kwargs={"pk": card_item_id}),
            {"dispatched_quantity": 50},
            format="json",
        )

        # Cancelled order should be excluded from pending-summary
        cancel_res = self.api.post(
            order_url,
            {
                "client_name": "Cancelled Academy",
                "status": "confirmed",
                "items": [
                    {
                        "item_name": "Cards",
                        "category": "id_card",
                        "ordered_quantity": 999,
                        "card_orientation": "vertical",
                        "card_printing": "single_sided",
                    }
                ],
            },
            format="json",
        )
        self.api.post(
            reverse("v1:order-cancel", kwargs={"pk": cancel_res.json()["id"]}),
            {"reason": "Cancelled order test"},
            format="json",
        )

        summary_res = self.api.get(reverse("v1:order-pending-summary"))
        assert summary_res.status_code == status.HTTP_200_OK
        body = summary_res.json()
        assert body["total_remaining_quantity"] == 340
        assert body["total_id_card_remaining"] == 190
        assert body["total_lanyard_remaining"] == 150
        assert [c["client_name"] for c in body["clients"]] == [
            "Largest Pending Academy",
            "Smaller Pending School",
        ]
        top_client = body["clients"][0]
        assert top_client["id_card_remaining_quantity"] == 150
        assert top_client["lanyard_remaining_quantity"] == 150
        assert top_client["total_remaining_quantity"] == 300

    def test_continuation_order_carries_over_surplus_and_calculates_min_batch_math(self) -> None:
        order_url = reverse("v1:order-list-create")

        # 1. Order 1: 25 lanyards (16mm, 30/batch) -> print 1 batch = 30 -> dispatch 25 -> 5 remaining in office
        res1 = self.api.post(
            order_url,
            {
                "client_name": "Sunrise Public School",
                "status": "confirmed",
                "items": [
                    {
                        "item_name": "School Lanyards 16mm",
                        "category": "lanyard",
                        "ordered_quantity": 25,
                        "lanyard_size_option": str(self.size_16mm.id),
                    }
                ],
            },
            format="json",
        )
        assert res1.status_code == status.HTTP_201_CREATED
        o1 = res1.json()
        item1 = o1["items"][0]
        job1_id = item1["production_job"]["id"]

        self.api.post(reverse("v1:production-design-approve", kwargs={"pk": job1_id}), {}, format="json")
        self.api.post(
            reverse("v1:production-job-printing-runs", kwargs={"pk": job1_id}),
            {"planned_batches": 1, "planned_quantity": 30, "actual_printed_quantity": 30, "rejected_quantity": 0},
            format="json",
        )
        self.api.post(
            reverse("v1:production-assembly-complete", kwargs={"pk": job1_id}),
            {"completed_assembly_quantity": 25},
            format="json",
        )
        self.api.patch(
            reverse("v1:order-item-update", kwargs={"pk": item1["id"]}),
            {"dispatched_quantity": 25},
            format="json",
        )

        o1_refreshed = self.api.get(reverse("v1:order-detail", kwargs={"pk": o1["id"]})).json()
        assert o1_refreshed["items"][0]["available_surplus_quantity"] == 5

        # 2. Order 2: Continuation of Order 1 needing 10 more lanyards (carries over 5 -> needs 5 -> min 30 batch -> 35 total -> 10 gone -> 25 remaining)
        res2 = self.api.post(
            order_url,
            {
                "client_id": o1["client"],
                "original_order": o1["id"],
                "status": "confirmed",
                "items": [
                    {
                        "item_name": "School Lanyards 16mm",
                        "category": "lanyard",
                        "ordered_quantity": 10,
                        "original_item": item1["id"],
                        "use_remaining_surplus": True,
                        "lanyard_size_option": str(self.size_16mm.id),
                    }
                ],
            },
            format="json",
        )
        assert res2.status_code == status.HTTP_201_CREATED
        o2 = res2.json()
        item2 = o2["items"][0]
        assert o2["order_type"] == "original"
        assert o2["original_order"] == o1["id"]
        assert item2["ordered_quantity"] == 10
        assert item2["allocated_from_surplus_quantity"] == 5
        assert item2["production_required_quantity"] == 5
        assert item2["production_job"]["required_quantity"] == 5
        assert item2["production_job"]["calculated_batches"] == 1
        assert item2["production_job"]["calculated_planned_quantity"] == 30

        # Parent item surplus should immediately drop to 0 once allocated
        o1_after_alloc = self.api.get(reverse("v1:order-detail", kwargs={"pk": o1["id"]})).json()
        assert o1_after_alloc["items"][0]["available_surplus_quantity"] == 0

        # Print 1 batch (30 new good), assemble, dispatch 10 -> 35 total pool, 10 gone, 25 remaining
        job2_id = item2["production_job"]["id"]
        self.api.post(reverse("v1:production-design-approve", kwargs={"pk": job2_id}), {}, format="json")
        self.api.post(
            reverse("v1:production-job-printing-runs", kwargs={"pk": job2_id}),
            {"planned_batches": 1, "planned_quantity": 30, "actual_printed_quantity": 30, "rejected_quantity": 0},
            format="json",
        )
        self.api.post(
            reverse("v1:production-assembly-complete", kwargs={"pk": job2_id}),
            {"completed_assembly_quantity": 5},
            format="json",
        )
        self.api.patch(
            reverse("v1:order-item-update", kwargs={"pk": item2["id"]}),
            {"dispatched_quantity": 10},
            format="json",
        )

        o2_refreshed = self.api.get(reverse("v1:order-detail", kwargs={"pk": o2["id"]})).json()
        assert o2_refreshed["status"] == "completed"
        assert o2_refreshed["items"][0]["total_stock_pool_quantity"] == 35
        assert o2_refreshed["items"][0]["available_surplus_quantity"] == 25

        # 3. Order 3 chains off Order 2 for 4 pcs -> 0 printing needed, ready immediately from leftover
        res3 = self.api.post(
            order_url,
            {
                "client_id": o1["client"],
                "original_order": o2["id"],
                "status": "confirmed",
                "items": [
                    {
                        "item_name": "School Lanyards 16mm",
                        "category": "lanyard",
                        "ordered_quantity": 4,
                        "original_item": item2["id"],
                        "use_remaining_surplus": True,
                        "lanyard_size_option": str(self.size_16mm.id),
                    }
                ],
            },
            format="json",
        )
        assert res3.status_code == status.HTTP_201_CREATED
        o3 = res3.json()
        item3 = o3["items"][0]
        assert item3["allocated_from_surplus_quantity"] == 4
        assert item3["production_required_quantity"] == 0
        assert item3["prepared_quantity"] == 4
        assert item3["production_job"]["is_ready_for_dispatch"] is True
        assert item3["production_job"]["calculated_batches"] == 0

        o2_after_chain = self.api.get(reverse("v1:order-detail", kwargs={"pk": o2["id"]})).json()
        assert o2_after_chain["items"][0]["available_surplus_quantity"] == 21

    def test_filter_orders_by_operational_stage(self) -> None:
        order_url = reverse("v1:order-list-create")
        queue_res = self.api.post(
            order_url,
            {
                "client_name": "Stage Queue School",
                "status": "confirmed",
                "items": [
                    {
                        "item_name": "Queue Cards",
                        "category": "id_card",
                        "ordered_quantity": 100,
                        "card_orientation": "vertical",
                        "card_printing": "double_sided",
                    }
                ],
            },
            format="json",
        )
        assert queue_res.status_code == status.HTTP_201_CREATED
        queue_order = queue_res.json()
        assert queue_order["stage_key"] == "in_queue"
        assert queue_order["stage_label"] == "In Queue"

        # Invalid stage key rejected cleanly
        bad_res = self.api.get(order_url, {"stage": "not_a_real_stage"})
        assert bad_res.status_code == status.HTTP_400_BAD_REQUEST

        # Filtering by in_queue returns queue_order
        in_queue_res = self.api.get(order_url, {"stage": "in_queue"})
        assert in_queue_res.status_code == status.HTTP_200_OK
        assert any(r["id"] == queue_order["id"] for r in in_queue_res.json()["results"])

        # Mark printing complete -> order moves to in_making ("At Making")
        job_id = queue_order["items"][0]["production_job"]["id"]
        print_res = self.api.post(
            reverse("v1:production-job-printing-status", kwargs={"pk": job_id}),
            {"printing_status": "completed"},
            format="json",
        )
        assert print_res.status_code == status.HTTP_200_OK

        in_making_res = self.api.get(order_url, {"stage": "in_making"})
        assert in_making_res.status_code == status.HTTP_200_OK
        making_rows = [r for r in in_making_res.json()["results"] if r["id"] == queue_order["id"]]
        assert len(making_rows) == 1
        assert making_rows[0]["stage_label"] == "At Making"

        # Complete making -> ready_to_dispatch
        making_res = self.api.post(
            reverse("v1:production-job-making", kwargs={"pk": job_id}),
            {"making_location": "in_office", "making_status": "completed"},
            format="json",
        )
        assert making_res.status_code == status.HTTP_200_OK
        ready_res = self.api.get(order_url, {"stage": "ready_to_dispatch"})
        assert ready_res.status_code == status.HTTP_200_OK
        assert any(r["id"] == queue_order["id"] for r in ready_res.json()["results"])

        # Partial dispatch -> partial_dispatch
        item_id = queue_order["items"][0]["id"]
        self.api.patch(
            reverse("v1:order-item-update", kwargs={"pk": item_id}),
            {"dispatched_quantity": 25},
            format="json",
        )
        partial_res = self.api.get(order_url, {"stage": "partial_dispatch"})
        assert partial_res.status_code == status.HTTP_200_OK
        assert any(r["id"] == queue_order["id"] for r in partial_res.json()["results"])

        # Full dispatch -> completed
        self.api.patch(
            reverse("v1:order-item-update", kwargs={"pk": item_id}),
            {"dispatched_quantity": 100},
            format="json",
        )
        done_res = self.api.get(order_url, {"stage": "completed"})
        assert done_res.status_code == status.HTTP_200_OK
        assert any(r["id"] == queue_order["id"] for r in done_res.json()["results"])

    def test_custom_catalog_option_creation_and_order_accessories(self) -> None:
        cat_url = reverse("v1:catalog-overview")

        # Create custom hook & custom accessory
        hook_res = self.api.post(
            cat_url,
            {"category": "hook", "name": "Carabiner Metal Hook"},
            format="json",
        )
        assert hook_res.status_code == status.HTTP_201_CREATED
        custom_hook = hook_res.json()
        assert custom_hook["name"] == "Carabiner Metal Hook"

        # Case-insensitive dedup returns existing 200 OK
        dup_hook_res = self.api.post(
            cat_url,
            {"category": "hook", "name": "  carabiner metal hook  "},
            format="json",
        )
        assert dup_hook_res.status_code == status.HTTP_200_OK
        assert dup_hook_res.json()["id"] == custom_hook["id"]

        acc_res = self.api.post(
            cat_url,
            {"category": "accessory", "name": "Custom Zipper Clip"},
            format="json",
        )
        assert acc_res.status_code == status.HTTP_201_CREATED
        custom_acc = acc_res.json()

        # Verify catalog overview includes newly created items
        overview = self.api.get(cat_url).json()
        assert any(h["id"] == custom_hook["id"] for h in overview["hooks"])
        assert any(a["id"] == custom_acc["id"] for a in overview["accessories"])

        # Create order selecting custom hook + holder + custom accessory -> Labour calculates all
        order_res = self.api.post(
            reverse("v1:order-list-create"),
            {
                "client_name": "Catalog Sync School",
                "status": "confirmed",
                "items": [
                    {
                        "item_name": "Full Kit Lanyards",
                        "category": "lanyard",
                        "ordered_quantity": 200,
                        "lanyard_size_option": str(self.size_16mm.id),
                        "hook_requirement": "required",
                        "hook_option": custom_hook["id"],
                        "holder_requirement": "required",
                        "holder_option": str(self.holder_soft.id),
                        "accessory_ids": [custom_acc["id"]],
                    }
                ],
            },
            format="json",
        )
        assert order_res.status_code == status.HTTP_201_CREATED
        job_id = order_res.json()["items"][0]["production_job"]["id"]

        lab = self.api.post(
            reverse("v1:labour:labourer-list-create"),
            {"name": "Kiran Kit Maker"},
            format="json",
        ).json()
        self.api.post(
            reverse("v1:production-job-printing-status", kwargs={"pk": job_id}),
            {"printing_status": "completed"},
            format="json",
        )
        self.api.post(
            reverse("v1:production-job-making", kwargs={"pk": job_id}),
            {"making_location": "by_labour", "making_labourer": lab["id"], "making_status": "in_progress"},
            format="json",
        )
        lab_detail = self.api.get(
            reverse("v1:labour:labourer-detail", kwargs={"labourer_id": lab["id"]})
        ).json()
        mat_names = {m["name"]: m["more_to_give_quantity"] for m in lab_detail["material_balances"]}
        assert mat_names["Carabiner Metal Hook"] == 200
        assert mat_names[self.holder_soft.name] == 200
        assert mat_names["Custom Zipper Clip"] == 200

        # If Attachment Responsibility is Client-Side, Labour does NOT get jointers/hooks/holders
        client_fit_res = self.api.post(
            reverse("v1:order-list-create"),
            {
                "client_name": "Client Self Fit School",
                "status": "confirmed",
                "items": [
                    {
                        "item_name": "Loose Lanyards",
                        "category": "lanyard",
                        "ordered_quantity": 100,
                        "lanyard_size_option": str(self.size_16mm.id),
                        "hook_requirement": "required",
                        "hook_option": custom_hook["id"],
                        "holder_requirement": "required",
                        "holder_option": str(self.holder_soft.id),
                        "attachment_party": "completed_by_client",
                    }
                ],
            },
            format="json",
        )
        assert client_fit_res.status_code == status.HTTP_201_CREATED
        cf_job_id = client_fit_res.json()["items"][0]["production_job"]["id"]
        lab2 = self.api.post(
            reverse("v1:labour:labourer-list-create"),
            {"name": "Packer Only"},
            format="json",
        ).json()
        self.api.post(
            reverse("v1:production-job-printing-status", kwargs={"pk": cf_job_id}),
            {"printing_status": "completed"},
            format="json",
        )
        self.api.post(
            reverse("v1:production-job-making", kwargs={"pk": cf_job_id}),
            {"making_location": "by_labour", "making_labourer": lab2["id"], "making_status": "in_progress"},
            format="json",
        )
        cf_detail = self.api.get(
            reverse("v1:labour:labourer-detail", kwargs={"labourer_id": lab2["id"]})
        ).json()
        cf_names = {m["name"] for m in cf_detail["material_balances"]}
        assert "Printed Lanyards (16 mm)" not in cf_names
        assert "Jointer (16 mm)" not in cf_names
        assert "Carabiner Metal Hook" not in cf_names
        assert self.holder_soft.name not in cf_names

    def test_continuation_excluded_from_replacements_and_cancel_hardening(self) -> None:
        order_url = reverse("v1:order-list-create")
        orig = self.api.post(
            order_url,
            {
                "client_name": "Replacement Guard School",
                "status": "confirmed",
                "items": [
                    {
                        "item_name": "Cards",
                        "category": "id_card",
                        "ordered_quantity": 100,
                        "card_orientation": "vertical",
                        "card_printing": "double_sided",
                    }
                ],
            },
            format="json",
        ).json()
        orig_id = orig["id"]
        orig_item_id = orig["items"][0]["id"]

        # Create a continuation order (order_type=original, original_order=orig_id)
        cont = self.api.post(
            order_url,
            {
                "client_id": orig["client"],
                "original_order": orig_id,
                "status": "confirmed",
                "items": [
                    {
                        "item_name": "Cards",
                        "category": "id_card",
                        "ordered_quantity": 20,
                        "original_item": orig_item_id,
                        "card_orientation": "vertical",
                        "card_printing": "double_sided",
                    }
                ],
            },
            format="json",
        )
        assert cont.status_code == status.HTTP_201_CREATED

        # Continuation order must NOT pollute /orders/{id}/replacements/ or replacement metrics
        reps = self.api.get(reverse("v1:order-replacements", kwargs={"pk": orig_id}))
        assert reps.status_code == status.HTTP_200_OK
        assert reps.json() == []
        detail = self.api.get(reverse("v1:order-detail", kwargs={"pk": orig_id})).json()
        assert detail["total_replacement_quantity"] == 0
        assert detail["items"][0]["replacement_quantity"] == 0

        # Cancel with null reason or non-dict payload rejected with 400 (never 500 or "None")
        cancel_url = reverse("v1:order-cancel", kwargs={"pk": orig_id})
        assert self.api.post(cancel_url, {"reason": None}, format="json").status_code == status.HTTP_400_BAD_REQUEST
        assert self.api.post(cancel_url, ["invalid"], format="json").status_code == status.HTTP_400_BAD_REQUEST

        # Partial dispatch blocks order cancellation
        self.api.patch(
            reverse("v1:order-item-update", kwargs={"pk": orig_item_id}),
            {"dispatched_quantity": 10},
            format="json",
        )
        blocked_cancel = self.api.post(
            cancel_url,
            {"reason": "Attempt cancel after dispatch"},
            format="json",
        )
        assert blocked_cancel.status_code == status.HTTP_400_BAD_REQUEST

    def test_status_active_in_office_filter_and_pending_summary_office_ready_totals(self) -> None:
        order_url = reverse("v1:order-list-create")
        res = self.api.post(
            order_url,
            {
                "client_name": "Scale Filter School",
                "status": "confirmed",
                "items": [
                    {
                        "item_name": "Cards",
                        "category": "id_card",
                        "ordered_quantity": 100,
                        "card_orientation": "vertical",
                        "card_printing": "double_sided",
                    },
                    {
                        "item_name": "Lanyards",
                        "category": "lanyard",
                        "ordered_quantity": 120,
                        "lanyard_size_option": str(self.size_16mm.id),
                    },
                ],
            },
            format="json",
        )
        assert res.status_code == status.HTTP_201_CREATED
        order = res.json()
        card_item = next(it for it in order["items"] if it["category"] == "id_card")
        card_job_id = card_item["production_job"]["id"]

        # Move ID cards only through printing -> making -> ready_to_dispatch
        self.api.post(
            f"/api/v1/production/jobs/{card_job_id}/printing/status/",
            {"printing_status": "in_progress"},
            format="json",
        )
        self.api.post(
            f"/api/v1/production/jobs/{card_job_id}/printing/status/",
            {"printing_status": "completed"},
            format="json",
        )
        self.api.post(
            f"/api/v1/production/jobs/{card_job_id}/making/",
            {"making_location": "in_office", "making_status": "completed"},
            format="json",
        )
        # Partially dispatch 30 cards -> 70 left in office
        self.api.patch(
            reverse("v1:order-item-update", kwargs={"pk": card_item["id"]}),
            {"dispatched_quantity": 30},
            format="json",
        )

        # Check status=active returns the order cleanly
        active_res = self.api.get(f"{order_url}?status=active")
        assert active_res.status_code == status.HTTP_200_OK
        active_ids = {o["id"] for o in active_res.json()["results"]}
        assert order["id"] in active_ids

        # Check in_office=1 returns the order cleanly (no FieldError / NameError)
        office_res = self.api.get(f"{order_url}?in_office=1")
        assert office_res.status_code == status.HTTP_200_OK
        office_ids = {o["id"] for o in office_res.json()["results"]}
        assert order["id"] in office_ids

        # Check pending-summary office_ready_totals reflects ready ID Cards remaining
        summary_res = self.api.get(reverse("v1:order-pending-summary"))
        assert summary_res.status_code == status.HTTP_200_OK
        totals = summary_res.json()["office_ready_totals"]
        assert totals["id_cards"] >= 70
        assert totals["total"] == totals["id_cards"] + totals["lanyards"]

        # Verify server-side ordering options work cleanly without error
        for ord_key in [
            "order_desc",
            "order_asc",
            "qty_desc",
            "qty_asc",
            "labour_assigned",
            "labour_unassigned",
            "dispatch_ready",
            "dispatch_not_ready",
        ]:
            sort_res = self.api.get(f"{order_url}?ordering={ord_key}")
            assert sort_res.status_code == status.HTTP_200_OK

        # Reject make_remaining_nil if nothing has been dispatched yet on an item
        lanyard_item = next(it for it in order["items"] if it["category"] == "lanyard")
        reject_nil = self.api.patch(
            reverse("v1:order-item-update", kwargs={"pk": lanyard_item["id"]}),
            {"make_remaining_nil": True},
            format="json",
        )
        assert reject_nil.status_code == status.HTTP_400_BAD_REQUEST

        # Complete lanyard making and verify make_remaining_nil only succeeds after partial dispatch
        lanyard_job_id = lanyard_item["production_job"]["id"]
        self.api.post(
            f"/api/v1/production/jobs/{lanyard_job_id}/printing/status/",
            {"printing_status": "in_progress"},
            format="json",
        )
        self.api.post(
            f"/api/v1/production/jobs/{lanyard_job_id}/printing/status/",
            {"printing_status": "completed"},
            format="json",
        )
        self.api.post(
            f"/api/v1/production/jobs/{lanyard_job_id}/making/",
            {"making_location": "in_office", "making_status": "completed"},
            format="json",
        )
        self.api.patch(
            reverse("v1:order-item-update", kwargs={"pk": lanyard_item["id"]}),
            {"dispatched_quantity": 80},
            format="json",
        )

        # Make remaining 70 cards & 40 lanyards nil -> order finishes as completed / 0 remaining in office
        nil_card = self.api.patch(
            reverse("v1:order-item-update", kwargs={"pk": card_item["id"]}),
            {"make_remaining_nil": True},
            format="json",
        )
        assert nil_card.status_code == status.HTTP_200_OK
        assert nil_card.json()["nil_quantity"] == 70
        assert nil_card.json()["remaining_quantity"] == 0

        nil_lanyard = self.api.patch(
            reverse("v1:order-item-update", kwargs={"pk": lanyard_item["id"]}),
            {"make_remaining_nil": True},
            format="json",
        )
        assert nil_lanyard.status_code == status.HTTP_200_OK
        assert nil_lanyard.json()["nil_quantity"] == 40
        assert nil_lanyard.json()["remaining_quantity"] == 0

        detail_after = self.api.get(
            reverse("v1:order-detail", kwargs={"pk": order["id"]})
        ).json()
        assert detail_after["status"] == "completed"
        assert detail_after["total_remaining_quantity"] == 0

        office_res_after = self.api.get(f"{order_url}?in_office=1").json()
        assert order["id"] not in {o["id"] for o in office_res_after["results"]}

    def test_order_audience_type_and_pending_in_office_breakdown(self) -> None:
        order_url = reverse("v1:order-list-create")
        # Create Staff order and Student order for same client
        staff_res = self.api.post(
            order_url,
            {
                "client_name": "Sunrise Public School",
                "audience_type": "staff",
                "status": "confirmed",
                "items": [
                    {
                        "item_name": "ID Cards",
                        "category": "id_card",
                        "ordered_quantity": 40,
                        "card_orientation": "vertical",
                        "card_printing": "double_sided",
                    }
                ],
            },
            format="json",
        )
        assert staff_res.status_code == status.HTTP_201_CREATED
        staff_order = staff_res.json()
        assert staff_order["audience_type"] == "staff"
        assert staff_order["audience_type_label"] == "Staff"
        client_id = staff_order["client"]

        # Move Staff order to Dispatch Ready and dispatch 15 -> 25 Staff left in office
        staff_item = staff_order["items"][0]
        staff_job = staff_item["production_job"]["id"]
        self.api.post(
            f"/api/v1/production/jobs/{staff_job}/printing/status/",
            {"printing_status": "in_progress"},
            format="json",
        )
        self.api.post(
            f"/api/v1/production/jobs/{staff_job}/printing/status/",
            {"printing_status": "completed"},
            format="json",
        )
        self.api.post(
            f"/api/v1/production/jobs/{staff_job}/making/",
            {"making_location": "in_office", "making_status": "completed"},
            format="json",
        )
        self.api.patch(
            reverse("v1:order-item-update", kwargs={"pk": staff_item["id"]}),
            {"dispatched_quantity": 15},
            format="json",
        )

        # Create Student order (already ready) for same client
        student_res = self.api.post(
            order_url,
            {
                "client_id": client_id,
                "audience_type": "student",
                "status": "confirmed",
                "items": [
                    {
                        "item_name": "Lanyards",
                        "category": "lanyard",
                        "ordered_quantity": 60,
                        "lanyard_size_option": str(self.size_16mm.id),
                    }
                ],
            },
            format="json",
        )
        assert student_res.status_code == status.HTTP_201_CREATED
        student_order = student_res.json()
        assert student_order["audience_type"] == "student"

        # Verify audience_type filter works on orders endpoint
        staff_only = self.api.get(f"{order_url}?audience_type=staff").json()["results"]
        assert any(o["id"] == staff_order["id"] for o in staff_only)
        assert all(o["audience_type"] == "staff" for o in staff_only)

        # Verify client-scoped pending-summary reports Staff (25) ready in office separately from Student
        summary = self.api.get(
            f"{reverse('v1:order-pending-summary')}?client={client_id}"
        ).json()
        assert summary["office_ready_totals"]["by_audience"]["staff"]["total"] == 25
        assert summary["office_ready_totals"]["by_audience"]["staff"]["id_cards"] == 25
        assert staff_order["order_number"] in summary["office_ready_totals"]["by_audience"]["staff"]["order_numbers"]
        assert summary["clients"][0]["ready_by_audience"]["staff"]["total"] == 25

    def test_order_and_item_delete_with_linkage_guard_and_remarks_updates(self) -> None:
        from apps.labour.models import Labourer, LabourMaterialTransaction, MaterialTransactionType

        order_url = reverse("v1:order-list-create")
        created = self.api.post(
            order_url,
            {
                "client_name": "Delete & Remarks Academy",
                "status": "confirmed",
                "notes": "Initial urgent remark",
                "items": [
                    {
                        "item_name": "ID Cards",
                        "category": "id_card",
                        "ordered_quantity": 50,
                        "card_orientation": "vertical",
                        "card_printing": "double_sided",
                    },
                    {
                        "item_name": "Lanyards",
                        "category": "lanyard",
                        "ordered_quantity": 50,
                        "lanyard_size_option": str(self.size_16mm.id),
                    },
                ],
            },
            format="json",
        ).json()
        order_id = created["id"]
        card_item = created["items"][0]
        lanyard_item = created["items"][1]

        # Search orders by remarks text
        search_res = self.api.get(order_url, {"search": "urgent remark"})
        assert search_res.status_code == status.HTTP_200_OK
        assert any(o["id"] == order_id for o in search_res.json()["results"])

        # Attach a manual GIVEN labour material transaction to the lanyard production job
        worker = Labourer.objects.create(name="Ledger Safe Worker", created_by=self.user)
        given_tx = LabourMaterialTransaction.objects.create(
            labourer=worker,
            transaction_type=MaterialTransactionType.GIVEN,
            material_name="Jointer (16 mm)",
            unit="pcs",
            quantity=100,
            production_job_id=lanyard_item["production_job"]["id"],
            created_by=self.user,
        )

        # Delete just the Lanyards item -> keeps order & ID Cards item, detaches GIVEN tx safely
        del_item_res = self.api.delete(
            reverse("v1:order-item-update", kwargs={"pk": lanyard_item["id"]})
        )
        assert del_item_res.status_code == status.HTTP_200_OK
        assert del_item_res.json()["deleted_order"] is False
        assert OrderItem.objects.filter(pk=lanyard_item["id"]).exists() is False
        assert OrderItem.objects.filter(pk=card_item["id"]).exists() is True
        given_tx.refresh_from_db()
        assert given_tx.production_job_id is None

        # Complete the remaining ID Card item & dispatch in full -> order becomes COMPLETED
        card_job_id = card_item["production_job"]["id"]
        self.api.post(
            f"/api/v1/production/jobs/{card_job_id}/printing/status/",
            {"printing_status": "in_progress"},
            format="json",
        )
        self.api.post(
            f"/api/v1/production/jobs/{card_job_id}/printing/status/",
            {"printing_status": "completed"},
            format="json",
        )
        self.api.post(
            f"/api/v1/production/jobs/{card_job_id}/making/",
            {"making_location": "in_office", "making_status": "completed"},
            format="json",
        )
        self.api.patch(
            reverse("v1:order-item-update", kwargs={"pk": card_item["id"]}),
            {"dispatched_quantity": 50},
            format="json",
        )

        # Updating ONLY notes (remarks) on a COMPLETED order succeeds, while non-notes fields fail
        detail_url = reverse("v1:order-detail", kwargs={"pk": order_id})
        remark_res = self.api.patch(
            detail_url,
            {"notes": "Delivered and verified by principal"},
            format="json",
        )
        assert remark_res.status_code == status.HTTP_200_OK
        assert remark_res.json()["notes"] == "Delivered and verified by principal"

        non_notes_res = self.api.patch(
            detail_url,
            {"order_date": "2026-12-01"},
            format="json",
        )
        assert non_notes_res.status_code == status.HTTP_400_BAD_REQUEST

        # Create a linked replacement order -> deleting parent order must return clean 400
        rep = self.api.post(
            reverse("v1:order-replacements", kwargs={"pk": order_id}),
            {
                "status": "confirmed",
                "items": [
                    {
                        "original_item": card_item["id"],
                        "ordered_quantity": 5,
                        "replacement_reason": "lost",
                    }
                ],
            },
            format="json",
        ).json()
        blocked_del = self.api.delete(detail_url)
        assert blocked_del.status_code == status.HTTP_400_BAD_REQUEST

        # Deleting the last item on the replacement order cleanly deletes the empty replacement order
        rep_item_id = rep["items"][0]["id"]
        del_last_res = self.api.delete(
            reverse("v1:order-item-update", kwargs={"pk": rep_item_id})
        )
        assert del_last_res.status_code == status.HTTP_200_OK
        assert del_last_res.json()["deleted_order"] is True
        assert Order.objects.filter(pk=rep["id"]).exists() is False

        # Now deleting the parent order succeeds cleanly with 204
        ok_del = self.api.delete(detail_url)
        assert ok_del.status_code == status.HTTP_204_NO_CONTENT
        assert Order.objects.filter(pk=order_id).exists() is False

    def test_default_sort_groups_same_client_undispatched_orders_only(self) -> None:
        """Default sort keeps same-client undispatched orders together while leaving dispatched ones chronological."""
        from django.utils import timezone
        from datetime import timedelta

        client_a = Client.objects.create(name="Alpha Academy", created_by=self.user)
        client_b = Client.objects.create(name="Beta School", created_by=self.user)

        base_ts = timezone.now()

        def make_order(client_obj: Client, day_str: str, offset_mins: int, status_val: str) -> Order:
            ord_res = self.api.post(
                reverse("v1:order-list-create"),
                {
                    "client_id": str(client_obj.id),
                    "order_date": day_str,
                    "status": "confirmed",
                    "items": [
                        {
                            "item_name": "ID Cards",
                            "category": "id_card",
                            "ordered_quantity": 20,
                            "card_orientation": "vertical",
                            "card_printing": "double_sided",
                        }
                    ],
                },
                format="json",
            )
            assert ord_res.status_code == status.HTTP_201_CREATED
            order = Order.objects.get(pk=ord_res.json()["id"])
            Order.objects.filter(pk=order.pk).update(
                created_at=base_ts + timedelta(minutes=offset_mins),
                status=status_val,
            )
            order.refresh_from_db()
            return order

        a_old_undisp = make_order(client_a, "2026-12-01", 1, OrderStatus.IN_PROGRESS)
        a_dispatched = make_order(client_a, "2026-12-02", 2, OrderStatus.COMPLETED)
        b_undisp = make_order(client_b, "2026-12-03", 3, OrderStatus.CONFIRMED)
        a_new_undisp = make_order(client_a, "2026-12-05", 4, OrderStatus.CONFIRMED)
        b_dispatched = make_order(client_b, "2026-12-06", 5, OrderStatus.COMPLETED)

        # Default (All Orders):
        # 1. b_dispatched (Dec 6 completed - newest overall, stays at Dec 6)
        # 2. a_new_undisp (Dec 5 active - Alpha's latest undispatched group)
        # 3. a_old_undisp (Dec 1 active - pulled right below Alpha Dec 5 ahead of Beta Dec 3)
        # 4. b_undisp     (Dec 3 active)
        # 5. a_dispatched (Dec 2 completed - NOT pulled into Alpha's undispatched block)
        all_res = self.api.get(reverse("v1:order-list-create"))
        assert all_res.status_code == status.HTTP_200_OK
        all_ids = [row["id"] for row in all_res.json()["results"]]
        assert all_ids == [
            str(b_dispatched.id),
            str(a_new_undisp.id),
            str(a_old_undisp.id),
            str(b_undisp.id),
            str(a_dispatched.id),
        ]

        # Active Orders scope: only undispatched, grouped for Alpha first then Beta
        active_res = self.api.get(reverse("v1:order-list-create"), {"status": "active"})
        assert active_res.status_code == status.HTTP_200_OK
        active_ids = [row["id"] for row in active_res.json()["results"]]
        assert active_ids == [
            str(a_new_undisp.id),
            str(a_old_undisp.id),
            str(b_undisp.id),
        ]

        # Client A ledger order history keeps undispatched orders grouped together and completed separate
        client_a_res = self.api.get(
            reverse("v1:client-order-list", kwargs={"pk": client_a.id})
        )
        assert client_a_res.status_code == status.HTTP_200_OK
        client_a_ids = [row["id"] for row in client_a_res.json()["results"]]
        assert client_a_ids == [
            str(a_new_undisp.id),
            str(a_old_undisp.id),
            str(a_dispatched.id),
        ]

    def test_undo_dispatch_restores_active_dispatch_ready_and_category_filter(self) -> None:
        """Undoing dispatch/nil restores item & order out of Completed back to Dispatch Ready."""
        order_url = reverse("v1:order-list-create")
        card_only = self.api.post(
            order_url,
            {
                "client_name": "Cards Only Client",
                "status": "confirmed",
                "items": [
                    {
                        "item_name": "ID Cards",
                        "category": "id_card",
                        "ordered_quantity": 40,
                        "card_orientation": "vertical",
                        "card_printing": "single_sided",
                    }
                ],
            },
            format="json",
        ).json()
        lanyard_only = self.api.post(
            order_url,
            {
                "client_name": "Lanyard Undo Client",
                "status": "confirmed",
                "items": [
                    {
                        "item_name": "Lanyards",
                        "category": "lanyard",
                        "ordered_quantity": 80,
                        "lanyard_size_option": str(self.size_16mm.id),
                    }
                ],
            },
            format="json",
        ).json()

        # Verify backend category filter separates id_card vs lanyard orders cleanly
        id_only_res = self.api.get(order_url, {"category": "id_card"}).json()["results"]
        lan_only_res = self.api.get(order_url, {"category": "lanyard"}).json()["results"]
        assert any(o["id"] == card_only["id"] for o in id_only_res)
        assert all(o["id"] != lanyard_only["id"] for o in id_only_res)
        assert any(o["id"] == lanyard_only["id"] for o in lan_only_res)
        assert all(o["id"] != card_only["id"] for o in lan_only_res)

        lan_item = lanyard_only["items"][0]
        lan_job_id = lan_item["production_job"]["id"]
        self.api.post(
            f"/api/v1/production/jobs/{lan_job_id}/printing/status/",
            {"printing_status": "in_progress"},
            format="json",
        )
        self.api.post(
            f"/api/v1/production/jobs/{lan_job_id}/printing/status/",
            {"printing_status": "completed"},
            format="json",
        )
        self.api.post(
            f"/api/v1/production/jobs/{lan_job_id}/making/",
            {"making_location": "in_office", "making_status": "completed"},
            format="json",
        )

        # Partial dispatch + Make It Nil completes the order
        item_url = reverse("v1:order-item-update", kwargs={"pk": lan_item["id"]})
        self.api.patch(item_url, {"dispatched_quantity": 50}, format="json")
        nil_res = self.api.patch(item_url, {"make_remaining_nil": True}, format="json")
        assert nil_res.status_code == status.HTTP_200_OK
        assert nil_res.json()["nil_quantity"] == 30

        detail_url = reverse("v1:order-detail", kwargs={"pk": lanyard_only["id"]})
        assert self.api.get(detail_url).json()["status"] == OrderStatus.COMPLETED

        # Undo Dispatch restores dispatched=0, nil=0, remaining=80, stage=ready_to_dispatch
        undo_res = self.api.patch(item_url, {"undo_dispatch": True}, format="json")
        assert undo_res.status_code == status.HTTP_200_OK
        assert undo_res.json()["dispatched_quantity"] == 0
        assert undo_res.json()["nil_quantity"] == 0
        assert undo_res.json()["remaining_quantity"] == 80

        restored_detail = self.api.get(detail_url).json()
        assert restored_detail["status"] != OrderStatus.COMPLETED
        assert restored_detail["stage_key"] == "ready_to_dispatch"
        # Verify complete chronological stage log timeline on OrderDetailSerializer
        stage_labels = [entry["stage_label"] for entry in restored_detail["activity_logs"]]
        assert "Order Created" in stage_labels
        assert "1. Printing" in stage_labels
        assert "2. At Fitting" in stage_labels
        assert "Dispatch Ready" in stage_labels
        assert "Partial Dispatch" in stage_labels
        assert "Dispatched (Nil Cleared)" in stage_labels
        assert "Dispatch Undone" in stage_labels

        active_res = self.api.get(order_url, {"status": "active"}).json()["results"]
        assert any(o["id"] == lanyard_only["id"] for o in active_res)

    def test_patch_order_edits_existing_item_and_adds_second_category(self) -> None:
        order_url = reverse("v1:order-list-create")

        create_res = self.api.post(
            order_url,
            {
                "client_name": "Edit Order Academy",
                "audience_type": "student",
                "items": [
                    {
                        "item_name": "ID Cards",
                        "category": "id_card",
                        "ordered_quantity": 30,
                        "card_orientation": "vertical",
                        "card_printing": "double_sided",
                    }
                ],
            },
            format="json",
        )
        assert create_res.status_code == status.HTTP_201_CREATED
        order_data = create_res.json()
        detail_url = reverse("v1:order-detail", kwargs={"pk": order_data["id"]})

        # Edit ID Cards qty & specs AND add Lanyards on the same PATCH
        patch_res = self.api.patch(
            detail_url,
            {
                "notes": "Updated via details",
                "items": [
                    {
                        "id": order_data["items"][0]["id"],
                        "category": "id_card",
                        "ordered_quantity": 45,
                        "card_orientation": "horizontal",
                        "card_printing": "single_sided",
                    },
                    {
                        "category": "lanyard",
                        "ordered_quantity": 60,
                        "lanyard_size_option": str(self.size_16mm.id),
                        "attachment_party": "completed_by_adarsh",
                    },
                ],
            },
            format="json",
        )
        assert patch_res.status_code == status.HTTP_200_OK
        updated = patch_res.json()
        assert updated["notes"] == "Updated via details"
        assert len(updated["items"]) == 2
        id_item = next(it for it in updated["items"] if it["category"] == "id_card")
        lan_item = next(it for it in updated["items"] if it["category"] == "lanyard")
        assert id_item["ordered_quantity"] == 45
        assert id_item["card_orientation"] == "horizontal"
        assert lan_item["ordered_quantity"] == 60
        assert lan_item["production_job"]["calculated_batches"] == 2
