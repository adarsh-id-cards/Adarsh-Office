"""Comprehensive tests for Phase 3 Production Management (`apps.production`)."""
import pytest
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APIClient

from apps.accounts.models import RolePermission, User, UserRole
from apps.catalog.models import ApplicableProduct, CatalogCategory, CatalogOption
from apps.production.models import (
    AssemblyStatus,
    PrintingStatus,
    ProductionJob,
    ProductionStage,
)


@pytest.mark.django_db
class TestProductionManagement:
    def setup_method(self) -> None:
        self.user = User.objects.create_user(
            username="production.staff",
            email="prod@adarshidcards.local",
            full_name="Production Officer",
            password="SecurePassword123!",
            role=UserRole.OFFICE_WORKER,
        )
        self.api = APIClient()
        self.api.force_authenticate(user=self.user)

        # Ensure lanyard size catalog options with configurable capacities exist
        self.size_12mm, _ = CatalogOption.objects.update_or_create(
            code="lanyard_12mm",
            defaults={
                "category": CatalogCategory.LANYARD_SIZE,
                "name": "12 mm",
                "applicable_to": ApplicableProduct.LANYARD,
                "batch_capacity": 37,
                "sort_order": 1,
            },
        )
        self.size_16mm, _ = CatalogOption.objects.update_or_create(
            code="lanyard_16mm",
            defaults={
                "category": CatalogCategory.LANYARD_SIZE,
                "name": "16 mm",
                "applicable_to": ApplicableProduct.LANYARD,
                "batch_capacity": 30,
                "sort_order": 2,
            },
        )
        self.size_20mm, _ = CatalogOption.objects.update_or_create(
            code="lanyard_20mm",
            defaults={
                "category": CatalogCategory.LANYARD_SIZE,
                "name": "20 mm",
                "applicable_to": ApplicableProduct.LANYARD,
                "batch_capacity": 25,
                "sort_order": 3,
            },
        )

    def _create_multi_item_order(self) -> dict:
        order_url = reverse("v1:order-list-create")
        res = self.api.post(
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
                    {
                        "item_name": "School Lanyards 16mm",
                        "category": "lanyard",
                        "ordered_quantity": 1000,
                        "lanyard_size_option": str(self.size_16mm.id),
                    },
                ],
            },
            format="json",
        )
        assert res.status_code == status.HTTP_201_CREATED
        return res.json()

    def test_id_card_design_printing_multiple_runs_waste_and_completion(self) -> None:
        order = self._create_multi_item_order()
        student_item = order["items"][0]
        job_id = student_item["production_job"]["id"]

        # 1. Orders enter after design is final, so Printing is immediately ready
        assert student_item["production_job"]["current_stage"] == ProductionStage.PRINTING
        runs_url = reverse("v1:production-job-printing-runs", kwargs={"pk": job_id})

        # 2. Send to Print (in-progress placeholder run) -> Partial printing -> Final run
        sent_run = self.api.post(
            runs_url,
            {
                "planned_quantity": 1000,
                "actual_printed_quantity": 0,
                "rejected_quantity": 0,
                "complete_immediately": False,
                "notes": "Sent to print floor",
            },
            format="json",
        )
        assert sent_run.status_code == status.HTTP_201_CREATED
        assert sent_run.json()["printing_status"] == PrintingStatus.IN_PROGRESS

        # 3. Partial printing across runs (400 completes open placeholder + 350 + 250 = 1,000 good; plus 15 rejected/wasted)
        run1 = self.api.post(
            runs_url,
            {"actual_printed_quantity": 400, "rejected_quantity": 0, "notes": "Batch 1"},
            format="json",
        )
        assert run1.status_code == status.HTTP_201_CREATED
        assert run1.json()["printing_status"] == PrintingStatus.PARTIALLY_PRINTED
        assert run1.json()["successful_printed_quantity"] == 400
        assert run1.json()["printing_runs_count"] == 1

        run2 = self.api.post(
            runs_url,
            {"actual_printed_quantity": 355, "rejected_quantity": 5, "notes": "Batch 2"},
            format="json",
        )
        assert run2.status_code == status.HTTP_201_CREATED
        assert run2.json()["successful_printed_quantity"] == 750
        assert run2.json()["total_rejected_quantity"] == 5

        # Cannot complete ID card production yet (750 < 1,000)
        complete_url = reverse("v1:production-job-complete", kwargs={"pk": job_id})
        premature_comp = self.api.post(complete_url, format="json")
        assert premature_comp.status_code == status.HTTP_400_BAD_REQUEST

        # 3rd run: start in-progress, then complete via /api/v1/printing-runs/{id}/complete/
        run3_start = self.api.post(
            runs_url,
            {
                "planned_quantity": 250,
                "actual_printed_quantity": 0,
                "rejected_quantity": 0,
                "complete_immediately": False,
            },
            format="json",
        )
        assert run3_start.status_code == status.HTTP_201_CREATED
        run3_id = run3_start.json()["printing_runs"][2]["id"]

        run3_comp_url = reverse("v1:printing-run-complete", kwargs={"pk": run3_id})
        run3_comp = self.api.post(
            run3_comp_url,
            {"actual_printed_quantity": 260, "rejected_quantity": 10, "notes": "Batch 3 done"},
            format="json",
        )
        assert run3_comp.status_code == status.HTTP_200_OK
        job_data = run3_comp.json()
        assert job_data["successful_printed_quantity"] == 1000
        assert job_data["total_rejected_quantity"] == 15
        assert job_data["total_printed_quantity"] == 1015
        assert job_data["printing_status"] == PrintingStatus.COMPLETED
        # Customer ordered quantity must NOT be inflated by waste
        assert job_data["required_quantity"] == 1000

        # Attempting to re-complete an immutable completed printing run is rejected
        immutable_retry = self.api.post(
            run3_comp_url,
            {"actual_printed_quantity": 300, "rejected_quantity": 0},
            format="json",
        )
        assert immutable_retry.status_code == status.HTTP_400_BAD_REQUEST

        # 4. Making stage for ID Card: set In Office -> Start -> Complete (or complete endpoint)
        making_url = reverse("v1:production-job-making", kwargs={"pk": job_id})
        mk_start = self.api.post(
            making_url,
            {"making_location": "in_office", "making_status": "in_progress", "making_notes": "Cutting & pasting"},
            format="json",
        )
        assert mk_start.status_code == status.HTTP_200_OK
        assert mk_start.json()["making_location"] == "in_office"
        assert mk_start.json()["making_status"] == "in_progress"

        final_comp = self.api.post(
            making_url,
            {"making_location": "in_office", "making_status": "completed"},
            format="json",
        )
        assert final_comp.status_code == status.HTTP_200_OK
        assert final_comp.json()["is_production_completed"] is True
        assert final_comp.json()["is_ready_for_dispatch"] is True
        assert final_comp.json()["ready_for_packing_quantity"] == 1000
        assert final_comp.json()["making_status"] == "completed"

    def test_lanyard_batch_calculations_for_12mm_16mm_20mm_and_override(self) -> None:
        order_url = reverse("v1:order-list-create")
        res = self.api.post(
            order_url,
            {
                "client_name": "Lanyard Capacity Test School",
                "status": "confirmed",
                "items": [
                    {
                        "item_name": "Lanyard 12mm",
                        "category": "lanyard",
                        "ordered_quantity": 1000,
                        "lanyard_size_option": str(self.size_12mm.id),
                    },
                    {
                        "item_name": "Lanyard 16mm",
                        "category": "lanyard",
                        "ordered_quantity": 1000,
                        "lanyard_size_option": str(self.size_16mm.id),
                    },
                    {
                        "item_name": "Lanyard 20mm",
                        "category": "lanyard",
                        "ordered_quantity": 1000,
                        "lanyard_size_option": str(self.size_20mm.id),
                    },
                ],
            },
            format="json",
        )
        assert res.status_code == status.HTTP_201_CREATED
        items = res.json()["items"]

        # 12 mm: capacity 37 -> ceil(1000/37) = 28 batches -> 1,036 planned -> 36 surplus
        job_12 = items[0]["production_job"]
        assert job_12["batch_capacity"] == 37
        assert job_12["calculated_batches"] == 28
        assert job_12["calculated_planned_quantity"] == 1036
        assert job_12["calculated_expected_surplus"] == 36

        # 16 mm: capacity 30 -> ceil(1000/30) = 34 batches -> 1,020 planned -> 20 surplus
        job_16 = items[1]["production_job"]
        assert job_16["batch_capacity"] == 30
        assert job_16["calculated_batches"] == 34
        assert job_16["calculated_planned_quantity"] == 1020
        assert job_16["calculated_expected_surplus"] == 20

        # 20 mm: capacity 25 -> ceil(1000/25) = 40 batches -> 1,000 planned -> 0 surplus
        job_20 = items[2]["production_job"]
        assert job_20["batch_capacity"] == 25
        assert job_20["calculated_batches"] == 40
        assert job_20["calculated_planned_quantity"] == 1000
        assert job_20["calculated_expected_surplus"] == 0

        # Authorized override on 16mm job (35 batches = 1,050 pcs) preserves calculated values
        override_url = reverse(
            "v1:production-printing-plan-override", kwargs={"pk": job_16["id"]}
        )
        ov_res = self.api.post(
            override_url,
            {
                "planned_batches": 35,
                "override_reason": "Extra buffer batch requested by floor supervisor",
            },
            format="json",
        )
        assert ov_res.status_code == status.HTTP_200_OK
        ov_data = ov_res.json()
        assert ov_data["is_plan_overridden"] is True
        assert ov_data["calculated_batches"] == 34
        assert ov_data["calculated_planned_quantity"] == 1020
        assert ov_data["planned_batches"] == 35
        assert ov_data["planned_printing_quantity"] == 1050
        assert ov_data["expected_surplus_quantity"] == 50

    def test_lanyard_four_stage_workflow_and_independent_item_progress(self) -> None:
        order = self._create_multi_item_order()
        student_job_id = order["items"][0]["production_job"]["id"]
        staff_job_id = order["items"][1]["production_job"]["id"]
        lanyard_job_id = order["items"][2]["production_job"]["id"]

        # Print 34 batches directly (no Design step required; 1,020 gross, 8 rejected = 1,012 good; 12 surplus)
        lanyard_print_res = self.api.post(
            reverse("v1:production-job-printing-runs", kwargs={"pk": lanyard_job_id}),
            {
                "planned_batches": 34,
                "planned_quantity": 1020,
                "actual_printed_quantity": 1020,
                "rejected_quantity": 8,
            },
            format="json",
        )
        assert lanyard_print_res.status_code == status.HTTP_201_CREATED
        l_data = lanyard_print_res.json()
        assert l_data["successful_printed_quantity"] == 1012
        assert l_data["total_rejected_quantity"] == 8
        assert l_data["actual_printed_surplus"] == 12
        assert l_data["assembly_status"] == AssemblyStatus.READY_FOR_ASSEMBLY
        assert l_data["is_assembly_ready"] is True

        # Assign Lanyard making By Labour & mark In Progress
        mk_res = self.api.post(
            reverse("v1:production-job-making", kwargs={"pk": lanyard_job_id}),
            {"making_location": "by_labour", "making_status": "in_progress", "making_notes": "Ramesh Labour"},
            format="json",
        )
        assert mk_res.status_code == status.HTTP_200_OK
        assert mk_res.json()["making_location"] == "by_labour"
        assert mk_res.json()["making_status"] == "in_progress"

        # Meanwhile, check Student ID and Staff ID remain untouched waiting at Printing
        student_detail = self.api.get(
            reverse("v1:production-job-detail", kwargs={"pk": student_job_id})
        ).json()
        staff_detail = self.api.get(
            reverse("v1:production-job-detail", kwargs={"pk": staff_job_id})
        ).json()
        assert student_detail["printing_status"] == PrintingStatus.NOT_STARTED
        assert staff_detail["printing_status"] == PrintingStatus.NOT_STARTED

        # Complete Lanyard assembly (1,000 units)
        asm_comp_res = self.api.post(
            reverse("v1:production-assembly-complete", kwargs={"pk": lanyard_job_id}),
            {"completed_assembly_quantity": 1000, "notes": "All 1,000 lanyards assembled"},
            format="json",
        )
        assert asm_comp_res.status_code == status.HTTP_200_OK
        assert asm_comp_res.json()["assembly_status"] == AssemblyStatus.COMPLETED
        assert asm_comp_res.json()["current_stage"] == ProductionStage.DISPATCH
        assert asm_comp_res.json()["is_production_completed"] is True
        assert asm_comp_res.json()["is_ready_for_dispatch"] is True

    def test_replacement_items_enter_production_and_permissions_enforced(self) -> None:
        order = self._create_multi_item_order()
        orig_order_id = order["id"]
        student_item_id = order["items"][0]["id"]

        # Create a replacement order for 10 Student IDs
        rep_res = self.api.post(
            reverse("v1:order-replacements", kwargs={"pk": orig_order_id}),
            {
                "status": "confirmed",
                "items": [
                    {
                        "original_item": student_item_id,
                        "ordered_quantity": 10,
                        "replacement_reason": "lost",
                    }
                ],
            },
            format="json",
        )
        assert rep_res.status_code == status.HTTP_201_CREATED
        rep_item = rep_res.json()["items"][0]
        assert rep_item["production_job"] is not None
        rep_job_id = rep_item["production_job"]["id"]
        assert ProductionJob.objects.filter(pk=rep_job_id).exists()

        # Verify overview endpoint
        overview_res = self.api.get(reverse("v1:production-overview"))
        assert overview_res.status_code == status.HTTP_200_OK
        assert overview_res.json()["total_active_jobs"] == 4

        # Revoke production.manage from office_worker and verify 403 Forbidden
        RolePermission.objects.create(
            role=UserRole.OFFICE_WORKER,
            permission_code="production.manage",
            is_granted=False,
        )
        forbidden_res = self.api.post(
            reverse("v1:production-design-start", kwargs={"pk": rep_job_id}),
            format="json",
        )
        assert forbidden_res.status_code == status.HTTP_403_FORBIDDEN

    def test_production_filters_invalid_inputs_and_approved_design_stage(self) -> None:
        order = self._create_multi_item_order()
        card_job_id = order["items"][0]["production_job"]["id"]
        lanyard_job_id = order["items"][2]["production_job"]["id"]

        queue_url = reverse("v1:production-queue")
        assert self.api.get(queue_url, {"client": "not-a-uuid"}).status_code == status.HTTP_400_BAD_REQUEST
        assert self.api.get(queue_url, {"date_from": "2026-02-31"}).status_code == status.HTTP_400_BAD_REQUEST

        # Code-based lanyard_size filter resolves cleanly instead of raising ValidationError 500
        code_res = self.api.get(queue_url, {"lanyard_size": "lanyard_16mm"})
        assert code_res.status_code == status.HTTP_200_OK
        assert code_res.json()["count"] == 1

        # Workflow stages exclude removed Design step and show Printing -> Making -> Completed & Dispatch
        detail_res = self.api.get(reverse("v1:production-job-detail", kwargs={"pk": card_job_id}))
        assert detail_res.status_code == status.HTTP_200_OK
        stage_keys = [s["key"] for s in detail_res.json()["workflow_stages"]]
        assert stage_keys == ["printing", "making", "dispatch"]

        # Reject invalid making_location
        bad_making = self.api.post(
            reverse("v1:production-job-making", kwargs={"pk": card_job_id}),
            {"making_location": "unknown_place"},
            format="json",
        )
        assert bad_making.status_code == status.HTTP_400_BAD_REQUEST

        # Non-integer numeric inputs return 400 Validation Error instead of ValueError 500
        bad_run = self.api.post(
            reverse("v1:production-job-printing-runs", kwargs={"pk": card_job_id}),
            {"actual_printed_quantity": "abc"},
            format="json",
        )
        assert bad_run.status_code == status.HTTP_400_BAD_REQUEST

        bad_override = self.api.post(
            reverse("v1:production-printing-plan-override", kwargs={"pk": lanyard_job_id}),
            {"planned_batches": "abc", "override_reason": "test"},
            format="json",
        )
        assert bad_override.status_code == status.HTTP_400_BAD_REQUEST

    def test_labour_module_assignment_and_done_not_done_toggles(self) -> None:
        # 1. Create a labourer via /api/v1/labourers/
        lab_list_url = reverse("v1:labour:labourer-list-create")
        lab_res = self.api.post(
            lab_list_url,
            {
                "name": "Ramesh Kumar",
                "contact_number": "9876543210",
                "notes": "Lanyard specialist",
            },
            format="json",
        )
        assert lab_res.status_code == status.HTTP_201_CREATED
        labourer_id = lab_res.json()["id"]

        # 2. Create order and quick-mark printing Done -> then revert back to Not Started -> then Done again
        order = self._create_multi_item_order()
        order_id = order["id"]
        assert order["stage_key"] == "in_queue"
        assert order["stage_label"] == "In Queue"

        lanyard_job_id = order["items"][2]["production_job"]["id"]
        print_status_url = reverse(
            "v1:production-job-printing-status", kwargs={"pk": lanyard_job_id}
        )

        mark_in_print = self.api.post(
            print_status_url, {"printing_status": "in_progress"}, format="json"
        )
        assert mark_in_print.status_code == status.HTTP_200_OK
        order_after_print_start = self.api.get(
            reverse("v1:order-detail", kwargs={"pk": order_id})
        ).json()
        assert order_after_print_start["stage_key"] == "in_printing"
        assert order_after_print_start["stage_label"] == "In Printing"

        mark_printed = self.api.post(
            print_status_url, {"printing_status": "completed"}, format="json"
        )
        assert mark_printed.status_code == status.HTTP_200_OK
        assert mark_printed.json()["printing_status"] == PrintingStatus.COMPLETED
        order_after_printed = self.api.get(
            reverse("v1:order-detail", kwargs={"pk": order_id})
        ).json()
        assert order_after_printed["stage_key"] == "in_making"
        assert order_after_printed["stage_label"] == "At Making"

        undo_printed = self.api.post(
            print_status_url, {"printing_status": "not_started"}, format="json"
        )
        assert undo_printed.status_code == status.HTTP_200_OK
        assert undo_printed.json()["printing_status"] == PrintingStatus.NOT_STARTED
        assert undo_printed.json()["successful_printed_quantity"] == 0

        re_printed = self.api.post(
            print_status_url, {"printing_status": "completed"}, format="json"
        )
        assert re_printed.status_code == status.HTTP_200_OK

        # 3. Assign Making to specific Labourer -> verify appears in Labour module -> mark Done -> mark Not Done
        making_url = reverse("v1:production-job-making", kwargs={"pk": lanyard_job_id})
        assign_res = self.api.post(
            making_url,
            {
                "making_location": "by_labour",
                "making_labourer": labourer_id,
                "making_status": "in_progress",
                "making_notes": "Handle 16mm hooks carefully",
            },
            format="json",
        )
        assert assign_res.status_code == status.HTTP_200_OK
        assert assign_res.json()["making_labourer"] == labourer_id
        assert assign_res.json()["making_labourer_name"] == "Ramesh Kumar"

        # Check Labourer's workload, required materials & jobs list
        lab_detail = self.api.get(
            reverse("v1:labour:labourer-detail", kwargs={"labourer_id": labourer_id})
        ).json()
        assert lab_detail["active_jobs_count"] == 1
        assert lab_detail["active_pieces_count"] == 1000
        mat_names = {m["name"]: m["quantity"] for m in lab_detail["active_materials_summary"]}
        assert "Printed Lanyards (16 mm)" not in mat_names
        assert mat_names["Jointer (16 mm)"] == 1000

        lab_jobs = self.api.get(
            reverse("v1:labour:labourer-jobs", kwargs={"labourer_id": labourer_id})
        ).json()
        assert lab_jobs["count"] == 1
        assert lab_jobs["results"][0]["job_id"] == lanyard_job_id
        assert len(lab_jobs["results"][0]["required_materials"]) >= 2

        # Mark Making Done
        done_res = self.api.post(
            making_url,
            {"making_location": "by_labour", "making_status": "completed"},
            format="json",
        )
        assert done_res.status_code == status.HTTP_200_OK
        assert done_res.json()["making_status"] == "completed"
        assert done_res.json()["is_production_completed"] is True
        assert done_res.json()["is_ready_for_dispatch"] is True

        # Revert Making back to Not Done (In Progress) cleanly since 0 dispatched
        undo_making = self.api.post(
            making_url,
            {"making_location": "by_labour", "making_status": "in_progress"},
            format="json",
        )
        assert undo_making.status_code == status.HTTP_200_OK
        assert undo_making.json()["making_status"] == "in_progress"
        assert undo_making.json()["is_production_completed"] is False
        assert undo_making.json()["is_ready_for_dispatch"] is False

        # Switching to In Office clears making_labourer
        office_res = self.api.post(
            making_url,
            {"making_location": "in_office", "making_status": "completed"},
            format="json",
        )
        assert office_res.status_code == status.HTTP_200_OK
        assert office_res.json()["making_location"] == "in_office"
        assert office_res.json()["making_labourer"] is None

        # 4. Divide/split Making across 3 workers (2 labourers + In Office)
        # First revert Making back to In Progress so split can be edited
        self.api.post(
            making_url,
            {"making_location": "in_office", "making_status": "in_progress"},
            format="json",
        )
        lab2_res = self.api.post(
            lab_list_url,
            {"name": "Suresh Patel", "contact_number": "9988776655"},
            format="json",
        )
        assert lab2_res.status_code == status.HTTP_201_CREATED
        labourer2_id = lab2_res.json()["id"]

        split_url = reverse(
            "v1:production-job-making-assignments", kwargs={"pk": lanyard_job_id}
        )
        # Over-allocation rejected
        bad_split = self.api.post(
            split_url,
            {
                "assignments": [
                    {"location": "by_labour", "labourer": labourer_id, "quantity": 600},
                    {"location": "by_labour", "labourer": labourer2_id, "quantity": 500},
                ]
            },
            format="json",
        )
        assert bad_split.status_code == status.HTTP_400_BAD_REQUEST

        # Valid 3-way split: 400 Ramesh, 350 Suresh, 250 In Office = 1,000
        split_res = self.api.post(
            split_url,
            {
                "assignments": [
                    {"location": "by_labour", "labourer": labourer_id, "quantity": 400},
                    {"location": "by_labour", "labourer": labourer2_id, "quantity": 350},
                    {"location": "in_office", "quantity": 250},
                ]
            },
            format="json",
        )
        assert split_res.status_code == status.HTTP_200_OK
        split_data = split_res.json()
        assert len(split_data["making_assignments"]) == 3
        assert split_data["is_production_completed"] is False

        # Verify each labourer sees ONLY their share & proportional materials
        ramesh_detail = self.api.get(
            reverse("v1:labour:labourer-detail", kwargs={"labourer_id": labourer_id})
        ).json()
        assert ramesh_detail["active_pieces_count"] == 400
        ramesh_mats = {
            m["name"]: m["quantity"] for m in ramesh_detail["active_materials_summary"]
        }
        assert "Printed Lanyards (16 mm)" not in ramesh_mats
        assert ramesh_mats["Jointer (16 mm)"] == 400

        suresh_detail = self.api.get(
            reverse("v1:labour:labourer-detail", kwargs={"labourer_id": labourer2_id})
        ).json()
        assert suresh_detail["active_pieces_count"] == 350

        # Mark 1st & 2nd split done -> still incomplete until 3rd finishes
        asg_ids = [a["id"] for a in split_data["making_assignments"]]
        for aid in asg_ids[:2]:
            r = self.api.post(
                reverse(
                    "v1:making-assignment-status", kwargs={"assignment_id": aid}
                ),
                {"status": "completed"},
                format="json",
            )
            assert r.status_code == status.HTTP_200_OK
            assert r.json()["is_production_completed"] is False

        # Mark 3rd split done -> job completes & becomes ready for dispatch
        final_r = self.api.post(
            reverse(
                "v1:making-assignment-status", kwargs={"assignment_id": asg_ids[2]}
            ),
            {"status": "completed"},
            format="json",
        )
        assert final_r.status_code == status.HTTP_200_OK
        assert final_r.json()["is_production_completed"] is True
        assert final_r.json()["is_ready_for_dispatch"] is True

    def test_labour_custom_material_balances_shortfall_and_consumption(self) -> None:
        order_res = self.api.post(
            reverse("v1:order-list-create"),
            {
                "client_name": "Material Balance Academy",
                "status": "confirmed",
                "items": [
                    {
                        "item_name": "Material Check Lanyards",
                        "category": "lanyard",
                        "ordered_quantity": 500,
                        "lanyard_size_option": str(self.size_16mm.id),
                    }
                ],
            },
            format="json",
        )
        assert order_res.status_code == status.HTTP_201_CREATED
        lanyard_job_id = order_res.json()["items"][0]["production_job"]["id"]

        self.api.post(
            reverse("v1:production-job-printing-status", kwargs={"pk": lanyard_job_id}),
            {"printing_status": "completed"},
            format="json",
        )

        lab_res = self.api.post(
            reverse("v1:labour:labourer-list-create"),
            {"name": "Mahesh Fitting"},
            format="json",
        )
        assert lab_res.status_code == status.HTTP_201_CREATED
        lab_id = lab_res.json()["id"]

        assign_res = self.api.post(
            reverse("v1:production-job-making", kwargs={"pk": lanyard_job_id}),
            {"making_location": "by_labour", "making_labourer": lab_id, "making_status": "in_progress"},
            format="json",
        )
        assert assign_res.status_code == status.HTTP_200_OK
        asg_id = assign_res.json()["making_assignments"][0]["id"]

        mat_url = reverse("v1:labour:labourer-materials", kwargs={"labourer_id": lab_id})

        # Initially: 500 needed, 0 has, 500 more to give
        ledger0 = self.api.get(mat_url).json()
        bal0 = {b["name"]: b for b in ledger0["balances"]}
        assert bal0["Jointer (16 mm)"]["required_quantity"] == 500
        assert bal0["Jointer (16 mm)"]["on_hand_quantity"] == 0
        assert bal0["Jointer (16 mm)"]["more_to_give_quantity"] == 500

        # Give partial 300 Jointers -> Has 300, Still To Give 200
        give1 = self.api.post(
            mat_url,
            {
                "material_name": "Jointer (16 mm)",
                "unit": "pcs",
                "quantity": 300,
                "transaction_type": "given",
                "notes": "Morning batch",
            },
            format="json",
        )
        assert give1.status_code == status.HTTP_201_CREATED
        ledger1 = self.api.get(mat_url).json()
        bal1 = {b["name"]: b for b in ledger1["balances"]}
        assert bal1["Jointer (16 mm)"]["on_hand_quantity"] == 300
        assert bal1["Jointer (16 mm)"]["more_to_give_quantity"] == 200

        # Give custom material + custom decimal qty + custom unit
        custom_res = self.api.post(
            mat_url,
            {
                "material_name": "Satin Extra Thread",
                "unit": "bundles",
                "quantity": 3.5,
                "transaction_type": "given",
            },
            format="json",
        )
        assert custom_res.status_code == status.HTTP_201_CREATED
        custom_tx_id = custom_res.json()["transaction"]["id"]

        # Give another 400 Jointers (total 700 -> 200 extra above 500 needed)
        self.api.post(
            mat_url,
            {"material_name": "jointer (16 mm)", "unit": "pcs", "quantity": 400, "transaction_type": "given"},
            format="json",
        )
        ledger2 = self.api.get(mat_url).json()
        bal2 = {b["name"]: b for b in ledger2["balances"]}
        assert bal2["Jointer (16 mm)"]["on_hand_quantity"] == 700
        assert bal2["Jointer (16 mm)"]["more_to_give_quantity"] == 0
        assert bal2["Jointer (16 mm)"]["extra_on_hand_quantity"] == 200
        assert bal2["Satin Extra Thread"]["is_custom"] is True
        assert bal2["Satin Extra Thread"]["unit"] == "bundles"
        assert bal2["Satin Extra Thread"]["on_hand_quantity"] == 3.5

        # Mark assignment Done -> consumes 500 Jointers, leaving 200 on hand!
        done_res = self.api.post(
            reverse("v1:making-assignment-status", kwargs={"assignment_id": asg_id}),
            {"status": "completed"},
            format="json",
        )
        assert done_res.status_code == status.HTTP_200_OK
        ledger3 = self.api.get(mat_url).json()
        bal3 = {b["name"]: b for b in ledger3["balances"]}
        assert bal3["Jointer (16 mm)"]["required_quantity"] == 0
        assert bal3["Jointer (16 mm)"]["total_used_quantity"] == 500
        assert bal3["Jointer (16 mm)"]["on_hand_quantity"] == 200

        # Undo Done -> restores 700 Jointers on hand & 500 needed again
        self.api.post(
            reverse("v1:making-assignment-status", kwargs={"assignment_id": asg_id}),
            {"status": "in_progress"},
            format="json",
        )
        ledger4 = self.api.get(mat_url).json()
        bal4 = {b["name"]: b for b in ledger4["balances"]}
        assert bal4["Jointer (16 mm)"]["total_used_quantity"] == 0
        assert bal4["Jointer (16 mm)"]["on_hand_quantity"] == 700

        # Return 100 Jointers -> 600 on hand
        self.api.post(
            mat_url,
            {"material_name": "Jointer (16 mm)", "unit": "pcs", "quantity": 100, "transaction_type": "returned"},
            format="json",
        )
        ledger5 = self.api.get(mat_url).json()
        bal5 = {b["name"]: b for b in ledger5["balances"]}
        assert bal5["Jointer (16 mm)"]["total_returned_quantity"] == 100
        assert bal5["Jointer (16 mm)"]["on_hand_quantity"] == 600

        # Delete manual custom entry cleanly
        del_res = self.api.delete(
            reverse(
                "v1:labour:labourer-material-detail",
                kwargs={"labourer_id": lab_id, "tx_id": custom_tx_id},
            )
        )
        assert del_res.status_code == status.HTTP_204_NO_CONTENT

    def test_lanyard_assembly_ready_and_start_do_not_crash_or_prematurely_complete_making(self) -> None:
        order = self._create_multi_item_order()
        lanyard_job_id = order["items"][2]["production_job"]["id"]

        # Complete printing so assembly endpoints are eligible
        self.api.post(
            reverse("v1:production-job-printing-status", kwargs={"pk": lanyard_job_id}),
            {"printing_status": "completed"},
            format="json",
        )
        # Assign to office in_progress
        self.api.post(
            reverse("v1:production-job-making", kwargs={"pk": lanyard_job_id}),
            {"making_location": "in_office", "making_status": "in_progress"},
            format="json",
        )

        # Marking assembly ready must NOT raise NameError or mark making_assignments completed
        ready_res = self.api.post(
            reverse("v1:production-assembly-ready", kwargs={"pk": lanyard_job_id}),
            {"planned_assembly_quantity": 1000},
            format="json",
        )
        assert ready_res.status_code == status.HTTP_200_OK
        assert all(a["status"] != "completed" for a in ready_res.json()["making_assignments"])

        # Starting assembly must NOT mark making_assignments completed
        start_res = self.api.post(
            reverse("v1:production-assembly-start", kwargs={"pk": lanyard_job_id}),
            {"completed_assembly_quantity": 250},
            format="json",
        )
        assert start_res.status_code == status.HTTP_200_OK
        assert all(a["status"] != "completed" for a in start_res.json()["making_assignments"])

        # Overview includes aggregated making counters
        ov = self.api.get(reverse("v1:production-overview"))
        assert ov.status_code == status.HTTP_200_OK
        assert "in_making" in ov.json()
        assert "making_in_progress" in ov.json()

        # Non-dict JSON body returns 400 (not 500)
        bad = self.api.post(
            reverse("v1:production-job-printing-status", kwargs={"pk": lanyard_job_id}),
            ["bad"],
            format="json",
        )
        assert bad.status_code == status.HTTP_400_BAD_REQUEST

    def test_by_labour_cannot_complete_without_labourer_or_pending_split_assignments(self) -> None:
        order_res = self.api.post(
            reverse("v1:order-list-create"),
            {
                "client_name": "Labour Gate Academy",
                "status": "confirmed",
                "items": [
                    {
                        "item_name": "Gate Lanyards",
                        "category": "lanyard",
                        "ordered_quantity": 200,
                        "lanyard_size_option": str(self.size_16mm.id),
                    }
                ],
            },
            format="json",
        )
        assert order_res.status_code == status.HTTP_201_CREATED
        job_id = order_res.json()["items"][0]["production_job"]["id"]

        # Move printing to completed (At Fitting)
        self.api.post(
            reverse("v1:production-job-printing-status", kwargs={"pk": job_id}),
            {"printing_status": "in_progress"},
            format="json",
        )
        self.api.post(
            reverse("v1:production-job-printing-status", kwargs={"pk": job_id}),
            {"printing_status": "completed"},
            format="json",
        )

        # Direct By Labour -> completed without assigning any labourer MUST be rejected
        making_url = reverse("v1:production-job-making", kwargs={"pk": job_id})
        unassigned_res = self.api.post(
            making_url,
            {"making_location": "by_labour", "making_status": "completed"},
            format="json",
        )
        assert unassigned_res.status_code == status.HTTP_400_BAD_REQUEST

        # Create 2 labourers and split job; direct completion while split workers incomplete MUST be rejected
        l1 = self.api.post(
            reverse("v1:labour:labourer-list-create"),
            {"name": "Gate Worker One"},
            format="json",
        ).json()["id"]
        l2 = self.api.post(
            reverse("v1:labour:labourer-list-create"),
            {"name": "Gate Worker Two"},
            format="json",
        ).json()["id"]

        split_res = self.api.post(
            reverse("v1:production-job-making-assignments", kwargs={"pk": job_id}),
            {
                "assignments": [
                    {"location": "by_labour", "labourer": l1, "quantity": 100},
                    {"location": "by_labour", "labourer": l2, "quantity": 100},
                ]
            },
            format="json",
        )
        assert split_res.status_code == status.HTTP_200_OK

        # Direct /making/ completed while split workers are incomplete -> rejected 400
        bypass_res = self.api.post(
            making_url,
            {"making_location": "by_labour", "making_status": "completed"},
            format="json",
        )
        assert bypass_res.status_code == status.HTTP_400_BAD_REQUEST

        # Mark both split workers received via Send To Labour per-worker endpoint -> succeeds cleanly
        for asg in split_res.json()["making_assignments"]:
            r = self.api.post(
                reverse("v1:making-assignment-status", kwargs={"assignment_id": asg["id"]}),
                {"status": "completed"},
                format="json",
            )
            assert r.status_code == status.HTTP_200_OK
        final_job = self.api.get(reverse("v1:production-job-detail", kwargs={"pk": job_id})).json()
        assert final_job["is_ready_for_dispatch"] is True

    def test_undo_fitting_or_switch_to_office_preserves_given_labour_materials(self) -> None:
        from apps.labour.models import LabourMaterialTransaction, MaterialTransactionType

        order_res = self.api.post(
            reverse("v1:order-list-create"),
            {
                "client_name": "Preserve Ledger School",
                "status": "confirmed",
                "items": [
                    {
                        "item_name": "Lanyards",
                        "category": "lanyard",
                        "ordered_quantity": 100,
                        "lanyard_size_option": str(self.size_16mm.id),
                    }
                ],
            },
            format="json",
        )
        assert order_res.status_code == status.HTTP_201_CREATED
        job_id = order_res.json()["items"][0]["production_job"]["id"]

        self.api.post(
            reverse("v1:production-job-printing-status", kwargs={"pk": job_id}),
            {"printing_status": "in_progress"},
            format="json",
        )
        self.api.post(
            reverse("v1:production-job-printing-status", kwargs={"pk": job_id}),
            {"printing_status": "completed"},
            format="json",
        )
        worker_id = self.api.post(
            reverse("v1:labour:labourer-list-create"),
            {"name": "Ledger Keep Worker"},
            format="json",
        ).json()["id"]
        self.api.post(
            reverse("v1:production-job-making", kwargs={"pk": job_id}),
            {"making_location": "by_labour", "making_labourer": worker_id, "making_status": "in_progress"},
            format="json",
        )

        # Give material linked to this job
        give_res = self.api.post(
            reverse("v1:labour:labourer-materials", kwargs={"labourer_id": worker_id}),
            {
                "material_name": "Jointer (16 mm)",
                "unit": "pcs",
                "quantity": 120,
                "transaction_type": "given",
                "production_job": job_id,
            },
            format="json",
        )
        assert give_res.status_code == status.HTTP_201_CREATED
        tx_id = give_res.json()["transaction"]["id"]

        # Switch fitting from By Labour -> In Office
        switch_res = self.api.post(
            reverse("v1:production-job-making", kwargs={"pk": job_id}),
            {"making_location": "in_office", "making_labourer": None, "making_status": "in_progress"},
            format="json",
        )
        assert switch_res.status_code == status.HTTP_200_OK

        # GIVEN transaction must still exist on labourer's general ledger (detached from job)
        tx = LabourMaterialTransaction.objects.get(pk=tx_id)
        assert tx.transaction_type == MaterialTransactionType.GIVEN
        assert tx.production_job_id is None
        assert tx.quantity == 120


