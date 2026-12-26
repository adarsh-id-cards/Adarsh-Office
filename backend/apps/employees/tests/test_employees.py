"""Unit & API tests for Pro Office Employee eTRK integration."""
from __future__ import annotations

import io
import json
import zipfile
from datetime import timedelta

from django.contrib.auth import get_user_model
from django.test import override_settings
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APITestCase

from apps.employees.models import (
    ActivitySample,
    Employee,
    EmployeeDailySummary,
    EmployeeDevice,
    ProductivityRule,
    generate_device_token,
    hash_device_token,
)
from apps.employees.services import AGENT_LATEST_VERSION

User = get_user_model()


class EmployeeEtrkTests(APITestCase):
    def setUp(self):
        self.admin = User.objects.create_user(
            username="owner1",
            email="owner1@adarshbhopal.in",
            password="Password@123",
            role="owner_admin",
            full_name="Owner Admin",
            is_active=True,
        )
        self.manager_no_emp = User.objects.create_user(
            username="mgr_no_emp",
            email="mgr1@adarshbhopal.in",
            password="Password@123",
            role="office_worker",
            full_name="Restricted Manager",
            can_manage_employees=False,
            is_active=True,
        )
        self.manager_emp = User.objects.create_user(
            username="mgr_emp",
            email="mgr2@adarshbhopal.in",
            password="Password@123",
            role="office_worker",
            full_name="HR Manager",
            can_manage_employees=True,
            is_active=True,
        )

    def test_permissions_enforce_employee_access(self):
        self.client.force_authenticate(self.manager_no_emp)
        resp = self.client.get("/api/v1/employees/")
        self.assertEqual(resp.status_code, status.HTTP_403_FORBIDDEN)

        self.client.force_authenticate(self.manager_emp)
        resp = self.client.get("/api/v1/employees/")
        self.assertEqual(resp.status_code, status.HTTP_200_OK)

    def test_create_employee_enroll_device_and_ingest_heartbeat(self):
        self.client.force_authenticate(self.admin)

        create_resp = self.client.post(
            "/api/v1/employees/",
            {
                "employee_code": "EMP-01",
                "full_name": "Rohan Sharma",
                "department": "Design",
                "designation": "CorelDRAW Designer",
                "email": "rohan@adarshbhopal.in",
                "phone": "9999988888",
                "work_shift_hours": "8.00",
                "idle_threshold_seconds": 300,
                "initial_device_name": "Design-PC-1",
            },
            format="json",
        )
        self.assertEqual(create_resp.status_code, status.HTTP_201_CREATED)
        employee_id = create_resp.data["employee"]["id"]
        raw_token = create_resp.data["enrollment"]["raw_token"]
        device_id = create_resp.data["enrollment"]["device"]["id"]
        self.assertTrue(raw_token.startswith("etrk_"))

        # Test installer bundle ZIP contains config + bat scripts (+ EXE when built)
        zip_resp = self.client.post(f"/api/v1/employees/devices/{device_id}/installer-bundle/")
        self.assertEqual(zip_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(zip_resp["Content-Type"], "application/zip")
        with zipfile.ZipFile(io.BytesIO(zip_resp.content)) as zf:
            names = zf.namelist()
            self.assertIn("AdarshEtrkAgent.exe", names)
            self.assertIn("etrk-config.json", names)
            self.assertIn("Install-Adarsh-Tracker.bat", names)
            self.assertNotIn("Uninstall-Adarsh-Tracker.bat", names)
            self.assertIn("README.txt", names)
            zip_cfg = json.loads(zf.read("etrk-config.json").decode("utf-8"))
            bundle_token = zip_cfg["device_token"]
            self.assertEqual(bundle_token, raw_token)

        # Agent heartbeat upload without session auth — uses X-Etrk-Token from etrk-config.json
        self.client.force_authenticate(None)
        now = timezone.now()
        hb_resp = self.client.post(
            "/api/v1/employees/agent/heartbeat/",
            {
                "os_version": "Windows 11",
                "agent_version": "1.0.0-etrk",
                "machine_guid": "MACHINE-GUID-001",
                "installed_software": ["CorelDRAW Graphics Suite 2024", "Google Chrome"],
                "samples": [
                    {
                        "recorded_at": (now - timedelta(seconds=20)).isoformat(),
                        "duration_seconds": 300,
                        "process_name": "coreldrw.exe",
                        "window_title": "ID-Card-Batch.cdr - CorelDRAW",
                        "is_idle": False,
                        "idle_seconds": 0,
                        "active_input_seconds": 240,
                        "input_events_count": 48,
                        "mouse_distance_px": 1800,
                        "focus_changes": 3,
                    },
                    {
                        "recorded_at": (now - timedelta(seconds=10)).isoformat(),
                        "duration_seconds": 120,
                        "process_name": "chrome.exe",
                        "window_title": "YouTube - Music Video - Google Chrome",
                        "is_idle": False,
                        "idle_seconds": 0,
                        "active_input_seconds": 60,
                        "input_events_count": 10,
                        "mouse_distance_px": 250,
                        "focus_changes": 1,
                    },
                    {
                        "recorded_at": (now - timedelta(seconds=5)).isoformat(),
                        "duration_seconds": 60,
                        "process_name": "winword.exe",
                        "window_title": "Proposal.docx - Microsoft Word",
                        "is_idle": False,
                        "idle_seconds": 120,
                        "active_input_seconds": 0,
                        "input_events_count": 0,
                        "mouse_distance_px": 0,
                        "focus_changes": 0,
                    },
                    {
                        "recorded_at": now.isoformat(),
                        "duration_seconds": 60,
                        "process_name": "idle",
                        "window_title": "Idle / Away from keyboard",
                        "is_idle": True,
                        "idle_seconds": 350,
                    },
                ],
            },
            format="json",
            HTTP_X_ETRK_TOKEN=bundle_token,
        )
        self.assertEqual(hb_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(hb_resp.data["ingested_samples"], 4)

        emp = Employee.objects.get(id=employee_id)
        dev = EmployeeDevice.objects.get(id=device_id)
        self.assertEqual(dev.machine_guid, "MACHINE-GUID-001")
        self.assertEqual(dev.installed_software, ["CorelDRAW Graphics Suite 2024", "Google Chrome"])

        local_day = timezone.localdate(now)
        summary = EmployeeDailySummary.objects.get(employee=emp, work_date=local_day)
        # CorelDRAW (active) = 300s Working; Word kept open with 0 input = 60s Not Working; YouTube = 120s Time Wasting; Idle = 60s Not Working
        self.assertEqual(summary.productive_seconds, 300)
        self.assertEqual(summary.neutral_seconds, 60)
        self.assertEqual(summary.unproductive_seconds, 120)
        self.assertEqual(summary.idle_seconds, 60)
        self.assertEqual(summary.total_tracked_seconds, 540)
        # 300 / 540 = 55.6%
        self.assertAlmostEqual(summary.productivity_score, 55.6, places=1)

        # Verify employee detailed report & custom rule recalculation
        self.client.force_authenticate(self.admin)
        rep_resp = self.client.get(f"/api/v1/employees/{employee_id}/report/?date={local_day.isoformat()}&days=7")
        self.assertEqual(rep_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(len(rep_resp.data["top_apps"]), 3)
        self.assertTrue(len(rep_resp.data["recent_samples"]) >= 4)
        self.assertEqual(len(rep_resp.data["weekly_report"]["days"]), 7)
        self.assertEqual(rep_resp.data["weekly_report"]["productive_seconds"], 300)
        self.assertEqual(rep_resp.data["monthly_report"]["productive_seconds"], 300)
        self.assertEqual(rep_resp.data["monthly_report"]["days_active"], 1)
        wc = rep_resp.data["work_conclusion"]
        self.assertEqual(wc["verdict"], "working")
        self.assertEqual(wc["verdict_label"], "Working")
        self.assertEqual(wc["working_seconds"], 300)
        self.assertEqual(wc["not_working_seconds"], 120)
        self.assertEqual(wc["wasting_seconds"], 120)
        self.assertTrue(len(wc["sessions"]) >= 3)
        non_empty_buckets = [b for b in rep_resp.data["hourly_breakdown"] if b["productive_seconds"] > 0]
        self.assertTrue(len(non_empty_buckets) >= 1)
        hb0 = non_empty_buckets[0]
        self.assertTrue(any("CorelDRAW" in x["reason"] for x in hb0["working_reasons"]))
        self.assertTrue(len(hb0["not_working_reasons"]) >= 1)
        self.assertTrue(len(hb0["wasting_reasons"]) >= 1)
        self.assertLess(hb0["untracked_seconds"], 3600)

        # Add custom Working rule matching tutorial video & recalculate
        rule_resp = self.client.post(
            "/api/v1/employees/rules/",
            {
                "label": "Music Tutorial",
                "pattern": "music video",
                "match_field": "window_title",
                "category": "productive",
                "priority": 1,
                "is_active": True,
            },
            format="json",
        )
        self.assertEqual(rule_resp.status_code, status.HTTP_201_CREATED)
        recalc_resp = self.client.post("/api/v1/employees/rules/recalculate/", {"days": 7}, format="json")
        self.assertEqual(recalc_resp.status_code, status.HTTP_200_OK)

        summary.refresh_from_db()
        self.assertEqual(summary.productive_seconds, 420)
        self.assertEqual(summary.neutral_seconds, 60)
        self.assertEqual(summary.unproductive_seconds, 0)

        # Verify offline endpoint sets PC ended_at timestamp cleanly
        self.client.force_authenticate(None)
        off_resp = self.client.post(
            "/api/v1/employees/agent/offline/",
            {},
            format="json",
            HTTP_X_ETRK_TOKEN=bundle_token,
        )
        self.assertEqual(off_resp.status_code, status.HTTP_200_OK)
        summary.refresh_from_db()
        self.assertIsNotNone(summary.pc_started_at)
        self.assertIsNotNone(summary.pc_ended_at)

    def test_smart_youtube_music_vs_wasting_whatsapp_business_and_background_work(self):
        emp = Employee.objects.create(
            employee_code="EMP-ADV-1",
            full_name="Priya Gupta",
            department="Data Manager",
        )
        raw, prefix, tok_hash = generate_device_token()
        EmployeeDevice.objects.create(
            employee=emp,
            device_name="DATA-PC-1",
            token_hash=tok_hash,
            token_prefix=prefix,
        )
        now = timezone.now()
        self.client.force_authenticate(None)
        # 1) Brief 30s YouTube music start (Working), 2) WhatsApp Business (Working),
        # 3) PDF export / print background process with 0 mouse movement (Working)
        hb = self.client.post(
            "/api/v1/employees/agent/heartbeat/",
            {
                "samples": [
                    {
                        "recorded_at": (now - timedelta(minutes=2)).isoformat(),
                        "duration_seconds": 30,
                        "process_name": "chrome.exe",
                        "window_title": "Lofi Chill Music - YouTube - Google Chrome",
                        "is_idle": False,
                        "idle_seconds": 5,
                        "active_input_seconds": 2,
                        "mouse_distance_px": 120,
                        "focus_changes": 1,
                    },
                    {
                        "recorded_at": (now - timedelta(minutes=1)).isoformat(),
                        "duration_seconds": 120,
                        "process_name": "chrome.exe",
                        "window_title": "WhatsApp Business - Google Chrome",
                        "is_idle": False,
                        "idle_seconds": 10,
                        "active_input_seconds": 30,
                        "mouse_distance_px": 500,
                        "focus_changes": 2,
                    },
                    {
                        "recorded_at": now.isoformat(),
                        "duration_seconds": 90,
                        "process_name": "acrobat.exe",
                        "window_title": "Progress - Printing - Adobe Acrobat",
                        "is_idle": True,
                        "idle_seconds": 320,
                        "active_input_seconds": 0,
                        "background_work_active": True,
                    },
                ],
            },
            format="json",
            HTTP_X_ETRK_TOKEN=raw,
        )
        self.assertEqual(hb.status_code, status.HTTP_200_OK)
        local_day = timezone.localdate(now)
        summary = EmployeeDailySummary.objects.get(employee=emp, work_date=local_day)
        # 30s YouTube Music + 120s WhatsApp Business + 90s Background Print = 240s Working, 0s Wasting
        self.assertEqual(summary.productive_seconds, 240)
        self.assertEqual(summary.unproductive_seconds, 0)

        # Now employee repeatedly switches YouTube videos in the same cluster -> entire cluster becomes Time Wasting
        for i, title in enumerate(
            [
                "Comedy Video 1 - YouTube - Google Chrome",
                "Comedy Video 2 - YouTube - Google Chrome",
                "Comedy Video 3 - YouTube - Google Chrome",
            ]
        ):
            self.client.post(
                "/api/v1/employees/agent/heartbeat/",
                {
                    "samples": [
                        {
                            "recorded_at": (now + timedelta(seconds=10 + i * 5)).isoformat(),
                            "duration_seconds": 30,
                            "process_name": "chrome.exe",
                            "window_title": title,
                            "is_idle": False,
                            "idle_seconds": 0,
                            "active_input_seconds": 2,
                        }
                    ]
                },
                format="json",
                HTTP_X_ETRK_TOKEN=raw,
            )
        summary.refresh_from_db()
        self.assertEqual(summary.productive_seconds, 210)
        self.assertEqual(summary.unproductive_seconds, 120)

    def test_agent_auto_update_metadata_and_device_download(self):
        import hashlib

        emp = Employee.objects.create(employee_code="EMP-UPD", full_name="Update Tester")
        raw, prefix, tok_hash = generate_device_token()
        EmployeeDevice.objects.create(
            employee=emp,
            device_name="UPD-PC-1",
            token_hash=tok_hash,
            token_prefix=prefix,
        )

        self.client.force_authenticate(None)
        # Heartbeat returns latest version, SHA-256 checksum, and device update download path
        hb = self.client.post(
            "/api/v1/employees/agent/heartbeat/",
            {"samples": [], "startup_event": True},
            format="json",
            HTTP_X_ETRK_TOKEN=raw,
        )
        self.assertEqual(hb.status_code, status.HTTP_200_OK)
        self.assertEqual(hb.data["agent_latest_version"], AGENT_LATEST_VERSION)
        sha = hb.data["agent_sha256"]
        self.assertEqual(len(sha), 64)
        dl_url = hb.data["agent_download_url"]
        self.assertEqual(dl_url, "/api/v1/employees/agent/download-update/")

        # Unauthenticated download must be rejected
        unauth = self.client.get(dl_url)
        self.assertEqual(unauth.status_code, status.HTTP_401_UNAUTHORIZED)

        # Authenticated device download returns exact matching binary & header
        dl = self.client.get(dl_url, HTTP_X_ETRK_TOKEN=raw)
        self.assertEqual(dl.status_code, status.HTTP_200_OK)
        self.assertEqual(dl["X-Etrk-Sha256"], sha)
        body = b"".join(dl.streaming_content)
        self.assertEqual(hashlib.sha256(body).hexdigest(), sha)

    def test_token_rotation_invalidates_old_token(self):
        emp = Employee.objects.create(employee_code="EMP-02", full_name="Priya Verma")
        old_raw, old_prefix, old_hash = generate_device_token()
        dev = EmployeeDevice.objects.create(
            employee=emp,
            device_name="Office-Desk-2",
            token_hash=old_hash,
            token_prefix=old_prefix,
        )
        self.client.force_authenticate(self.admin)
        rot_resp = self.client.post(f"/api/v1/employees/devices/{dev.id}/rotate-token/")
        self.assertEqual(rot_resp.status_code, status.HTTP_200_OK)
        new_raw = rot_resp.data["raw_token"]
        self.assertNotEqual(new_raw, old_raw)

        self.client.force_authenticate(None)
        bad_hb = self.client.post(
            "/api/v1/employees/agent/heartbeat/",
            {"samples": []},
            format="json",
            HTTP_X_ETRK_TOKEN=old_raw,
        )
        self.assertEqual(bad_hb.status_code, status.HTTP_401_UNAUTHORIZED)

        good_hb = self.client.post(
            "/api/v1/employees/agent/heartbeat/",
            {"samples": [], "current_app": "excel.exe", "current_window_title": "Sheet1.xlsx"},
            format="json",
            HTTP_X_ETRK_TOKEN=new_raw,
        )
        self.assertEqual(good_hb.status_code, status.HTTP_200_OK)

    def test_shift_window_filters_out_of_hours_samples(self):
        from datetime import time

        emp = Employee.objects.create(
            employee_code="EMP-03",
            full_name="Kamal Verma",
            track_only_shift_hours=True,
            shift_start_time=time(10, 0),
            shift_end_time=time(18, 0),
        )
        raw, prefix, tok_hash = generate_device_token()
        dev = EmployeeDevice.objects.create(
            employee=emp,
            device_name="Office-PC-3",
            token_hash=tok_hash,
            token_prefix=prefix,
        )
        now = timezone.localtime(timezone.now())
        in_shift = now.replace(hour=12, minute=0, second=0, microsecond=0)
        off_shift = now.replace(hour=22, minute=30, second=0, microsecond=0)

        self.client.force_authenticate(None)
        resp = self.client.post(
            "/api/v1/employees/agent/heartbeat/",
            {
                "is_off_shift": True,
                "samples": [
                    {
                        "recorded_at": in_shift.isoformat(),
                        "duration_seconds": 180,
                        "process_name": "coreldrw.exe",
                        "window_title": "Design.cdr",
                    },
                    {
                        "recorded_at": off_shift.isoformat(),
                        "duration_seconds": 180,
                        "process_name": "chrome.exe",
                        "window_title": "After hours browsing",
                    },
                ],
            },
            format="json",
            HTTP_X_ETRK_TOKEN=raw,
        )
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        # Tracks continuously while PC is on, while still reporting configured shift focus hours
        self.assertEqual(resp.data["ingested_samples"], 2)
        self.assertTrue(resp.data["track_only_shift_hours"])
        self.assertEqual(resp.data["shift_start_time"], "10:00")
        self.assertEqual(resp.data["shift_end_time"], "18:00")

        dev.refresh_from_db()
        self.assertEqual(dev.current_status, EmployeeDevice.LiveStatus.ACTIVE)

        # Graceful shutdown / sleep notifies /agent/offline/ and flips status to OFFLINE immediately
        off_resp = self.client.post(
            "/api/v1/employees/agent/offline/",
            {"samples": []},
            format="json",
            HTTP_X_ETRK_TOKEN=raw,
        )
        self.assertEqual(off_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(off_resp.data["status"], EmployeeDevice.LiveStatus.OFFLINE)

        dev.refresh_from_db()
        self.assertEqual(dev.current_status, EmployeeDevice.LiveStatus.OFFLINE)
        self.client.force_authenticate(self.admin)
        emp_resp = self.client.get(f"/api/v1/employees/{emp.id}/")
        self.assertEqual(emp_resp.data["live_status"], EmployeeDevice.LiveStatus.OFFLINE)

    def test_separate_create_and_delete_order_permissions(self):
        mgr_create_only = User.objects.create_user(
            username="mgr_create_only",
            email="mgr_create@adarshbhopal.in",
            password="Password@123",
            role="office_worker",
            full_name="Creator Manager",
            can_create_orders=True,
            can_delete_orders=False,
            can_manage_clients=False,
            can_manage_items=False,
            is_active=True,
        )
        perms = set(mgr_create_only.get_effective_permissions())
        self.assertIn("orders.create", perms)
        self.assertNotIn("orders.delete", perms)
        self.assertNotIn("clients.manage", perms)
        self.assertNotIn("catalog.manage", perms)

    def test_fake_typing_and_aimless_mouse_classified_as_time_wasting(self):
        emp = Employee.objects.create(employee_code="EMP-04", full_name="Priya Sharma")
        raw, prefix, tok_hash = generate_device_token()
        EmployeeDevice.objects.create(
            employee=emp,
            device_name="Office-PC-4",
            token_hash=tok_hash,
            token_prefix=prefix,
        )
        now = timezone.localtime(timezone.now()).replace(hour=14, minute=0, second=0, microsecond=0)

        samples = [
            # 1) Tight box mouse jiggler (single sample)
            {
                "recorded_at": now.isoformat(),
                "duration_seconds": 5,
                "process_name": "winword.exe",
                "window_title": "Draft.docx - Word",
                "mouse_distance_px": 240,
                "mouse_spread_px": 14,
                "mouse_clicks": 0,
                "key_events": 0,
                "focus_changes": 0,
                "active_input_seconds": 5,
            },
            # 2-5) Sustained aimless mouse wandering with zero clicks & zero keys (20s run)
            *[
                {
                    "recorded_at": (now + timedelta(seconds=5 * idx)).isoformat(),
                    "duration_seconds": 5,
                    "process_name": "chrome.exe",
                    "window_title": "Google Sheet - Google Chrome",
                    "mouse_distance_px": 160,
                    "mouse_spread_px": 300,
                    "mouse_clicks": 0,
                    "key_events": 0,
                    "focus_changes": 0,
                    "active_input_seconds": 4,
                }
                for idx in range(1, 5)
            ],
            # 6-9) Random 2-key mashing in Notepad (20s run, distinct_keys=2)
            *[
                {
                    "recorded_at": (now + timedelta(seconds=5 * idx)).isoformat(),
                    "duration_seconds": 5,
                    "process_name": "notepad.exe",
                    "window_title": "Untitled - Notepad",
                    "mouse_distance_px": 0,
                    "mouse_spread_px": 0,
                    "mouse_clicks": 0,
                    "key_events": 10,
                    "distinct_keys": 2,
                    "dominant_key_ratio": 55,
                    "focus_changes": 0,
                    "active_input_seconds": 5,
                }
                for idx in range(5, 9)
            ],
            # 10) Genuine varied typing in Word stays Working
            {
                "recorded_at": (now + timedelta(seconds=45)).isoformat(),
                "duration_seconds": 5,
                "process_name": "winword.exe",
                "window_title": "Report.docx - Word",
                "mouse_distance_px": 0,
                "mouse_spread_px": 0,
                "mouse_clicks": 0,
                "key_events": 18,
                "distinct_keys": 12,
                "dominant_key_ratio": 18,
                "focus_changes": 0,
                "active_input_seconds": 5,
            },
        ]

        self.client.force_authenticate(None)
        resp = self.client.post(
            "/api/v1/employees/agent/heartbeat/",
            {"samples": samples},
            format="json",
            HTTP_X_ETRK_TOKEN=raw,
        )
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(resp.data["ingested_samples"], 10)

        rows = list(ActivitySample.objects.filter(employee=emp).order_by("recorded_at"))
        self.assertEqual(rows[0].category, ActivitySample.Category.UNPRODUCTIVE)
        self.assertEqual(rows[0].matched_rule_label, "Mouse Jiggler Detected")
        for r in rows[1:5]:
            self.assertEqual(r.category, ActivitySample.Category.UNPRODUCTIVE)
            self.assertEqual(r.matched_rule_label, "Aimless Mouse Movement")
        for r in rows[5:9]:
            self.assertEqual(r.category, ActivitySample.Category.UNPRODUCTIVE)
            self.assertEqual(r.matched_rule_label, "Fake / Random Key Typing")
        self.assertEqual(rows[9].category, ActivitySample.Category.PRODUCTIVE)

    def test_hourly_segments_are_chronological_and_zip_omits_uninstaller(self):
        from apps.employees.services import build_windows_installer_zip

        emp = Employee.objects.create(employee_code="EMP-TL", full_name="Timeline Tester")
        raw, prefix, tok_hash = generate_device_token()
        dev = EmployeeDevice.objects.create(
            employee=emp,
            device_name="TL-PC",
            token_hash=tok_hash,
            token_prefix=prefix,
        )

        # Ensure ZIP contains Install-Adarsh-Tracker.bat checking negative exit codes and omits uninstaller
        zbytes = build_windows_installer_zip(dev, raw, "https://office.adarshbhopal.in")
        with zipfile.ZipFile(io.BytesIO(zbytes), "r") as zf:
            names = set(zf.namelist())
            self.assertIn("Install-Adarsh-Tracker.bat", names)
            self.assertNotIn("Uninstall-Adarsh-Tracker.bat", names)
            bat_txt = zf.read("Install-Adarsh-Tracker.bat").decode("utf-8")
            self.assertIn('if NOT "%ERRORLEVEL%"=="0"', bat_txt)

        # Send mixed chronological timeline in hour 14: Working (00-02), Time Wasting (02-04),
        # Not Working (04-06), Working again (06-08), rest Off (08-60)
        base = timezone.localtime(timezone.now()).replace(hour=14, minute=0, second=0, microsecond=0)
        samples = [
            {"recorded_at": base.isoformat(), "duration_seconds": 120, "process_name": "coreldrw.exe", "window_title": "Card.cdr", "active_input_seconds": 100},
            {"recorded_at": (base + timedelta(minutes=2)).isoformat(), "duration_seconds": 120, "process_name": "chrome.exe", "window_title": "Shorts - YouTube", "active_input_seconds": 80},
            {"recorded_at": (base + timedelta(minutes=4)).isoformat(), "duration_seconds": 120, "process_name": "idle", "window_title": "Idle", "is_idle": True, "idle_seconds": 400},
            {"recorded_at": (base + timedelta(minutes=6)).isoformat(), "duration_seconds": 120, "process_name": "winword.exe", "window_title": "List.docx", "active_input_seconds": 100},
        ]
        self.client.force_authenticate(None)
        hb = self.client.post(
            "/api/v1/employees/agent/heartbeat/",
            {"samples": samples},
            format="json",
            HTTP_X_ETRK_TOKEN=raw,
        )
        self.assertEqual(hb.status_code, status.HTTP_200_OK)

        self.client.force_authenticate(self.admin)
        rep = self.client.get(f"/api/v1/employees/{emp.id}/report/?date={base.date().isoformat()}")
        self.assertEqual(rep.status_code, status.HTTP_200_OK)
        bucket_14 = next(b for b in rep.data["hourly_breakdown"] if b["hour"] == 14)
        segs = bucket_14["segments"]
        self.assertEqual(
            [(s["start_minute"], s["end_minute"], s["status"]) for s in segs],
            [
                (0, 2, "working"),
                (2, 4, "wasting"),
                (4, 6, "not_working"),
                (6, 8, "working"),
                (8, 60, "off"),
            ],
        )
        self.assertEqual(sum(s["minutes"] for s in segs), 60)
