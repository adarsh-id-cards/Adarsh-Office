"""API views for Pro Office Employee eTRK tracking, reports, rules, and Windows agent sync."""
from __future__ import annotations

import calendar
from collections import defaultdict
from datetime import date, timedelta

from django.db.models import Prefetch, Q
from django.http import FileResponse, HttpResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.utils.dateparse import parse_date
from rest_framework import permissions, status
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.permissions import HasModulePermission, IsActiveAuthenticated
from apps.audit_logs.services import get_client_ip, record_audit_log
from apps.common.utils import local_today

from .models import (
    ActivitySample,
    Employee,
    EmployeeDailySummary,
    EmployeeDevice,
    ProductivityRule,
    decrypt_device_token,
    encrypt_device_token,
    generate_device_token,
    hash_device_token,
)
from .serializers import (
    ActivitySampleSerializer,
    EmployeeDeviceSerializer,
    EmployeeSerializer,
    EmployeeWriteSerializer,
    ProductivityRuleSerializer,
)
from .services import (
    build_windows_installer_zip,
    build_work_conclusion,
    ensure_default_rules,
    ingest_heartbeat,
    recalculate_rules_for_dates,
    record_pc_power_event,
    resolve_agent_exe_metadata,
    resolve_agent_exe_path,
)


def _resolve_target_date(request: Request) -> date:
    raw = str(request.query_params.get("date") or "").strip()
    if raw:
        parsed = parse_date(raw)
        if parsed is not None:
            return parsed
    return local_today()


def _public_server_url(request: Request) -> str:
    proto = request.META.get("HTTP_X_FORWARDED_PROTO") or ("https" if request.is_secure() else "http")
    host = request.get_host()
    if host.startswith("127.0.0.1") or host.startswith("localhost"):
        return f"{proto}://{host}"
    return f"https://{host}" if proto == "https" else f"{proto}://{host}"


class EmployeeListCreateView(APIView):
    """GET: list employees with live status & daily productive hours. POST: add employee + optional first device."""

    permission_classes = [IsActiveAuthenticated, HasModulePermission]

    def initial(self, request: Request, *args, **kwargs):
        self.required_permission = "employees.manage" if request.method == "POST" else "employees.view"
        super().initial(request, *args, **kwargs)

    def get(self, request: Request) -> Response:
        ensure_default_rules()
        target_date = _resolve_target_date(request)
        search = (request.query_params.get("search") or "").strip()
        department = (request.query_params.get("department") or "").strip()
        include_archived = (request.query_params.get("include_archived") or "").lower() == "true"

        qs = Employee.objects.select_related("user").prefetch_related(
            Prefetch(
                "devices",
                queryset=EmployeeDevice.objects.filter(is_active=True).order_by("-last_seen_at"),
                to_attr="_prefetched_active_devices",
            )
        )
        if not include_archived:
            qs = qs.filter(is_archived=False)
        if search:
            qs = qs.filter(
                Q(full_name__icontains=search)
                | Q(employee_code__icontains=search)
                | Q(department__icontains=search)
                | Q(designation__icontains=search)
            )
        if department:
            qs = qs.filter(department__iexact=department)

        employees = list(qs)
        summaries = EmployeeDailySummary.objects.filter(
            employee__in=employees,
            work_date=target_date,
        )
        summary_by_employee = {s.employee_id: s for s in summaries}

        ser = EmployeeSerializer(
            employees,
            many=True,
            context={"summary_by_employee": summary_by_employee},
        )
        rows = ser.data

        active_count = sum(1 for r in rows if r["live_status"] == "active")
        idle_count = sum(1 for r in rows if r["live_status"] == "idle")
        off_shift_count = sum(1 for r in rows if r["live_status"] == "off_shift")
        offline_count = sum(1 for r in rows if r["live_status"] == "offline")
        total_prod_s = sum(r["today_summary"]["productive_seconds"] for r in rows)
        total_tracked_s = sum(r["today_summary"]["total_tracked_seconds"] for r in rows)

        return Response(
            {
                "date": target_date.isoformat(),
                "count": len(rows),
                "agent_exe_available": resolve_agent_exe_path() is not None,
                "team_stats": {
                    "active_count": active_count,
                    "idle_count": idle_count,
                    "off_shift_count": off_shift_count,
                    "offline_count": offline_count,
                    "total_productive_hours": round(total_prod_s / 3600.0, 2),
                    "avg_productive_hours": round((total_prod_s / 3600.0) / max(len(rows), 1), 2),
                    "team_productivity_score": round((total_prod_s / total_tracked_s) * 100.0, 1)
                    if total_tracked_s > 0
                    else 0.0,
                },
                "results": rows,
            }
        )

    def post(self, request: Request) -> Response:
        ensure_default_rules()
        serializer = EmployeeWriteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        employee = serializer.save(created_by=request.user)

        device_payload = None
        initial_device_name = str(request.data.get("initial_device_name") or "").strip()
        if initial_device_name:
            raw_token, prefix, tok_hash = generate_device_token()
            dev = EmployeeDevice.objects.create(
                employee=employee,
                device_name=initial_device_name[:120],
                token_hash=tok_hash,
                token_prefix=prefix,
                encrypted_token=encrypt_device_token(raw_token),
                is_active=True,
            )
            device_payload = {
                "device": EmployeeDeviceSerializer(dev).data,
                "raw_token": raw_token,
            }

        record_audit_log(
            request=request,
            actor=request.user,
            action="EMPLOYEE_CREATED",
            module="employees",
            target_type="Employee",
            target_id=str(employee.id),
            summary=f"Created employee {employee.full_name} ({employee.employee_code}).",
        )
        out = EmployeeSerializer(employee).data
        return Response(
            {"employee": out, "enrollment": device_payload},
            status=status.HTTP_201_CREATED,
        )


class EmployeeDetailView(APIView):
    """Retrieve, update, or archive a single employee profile."""

    permission_classes = [IsActiveAuthenticated, HasModulePermission]

    def initial(self, request: Request, *args, **kwargs):
        self.required_permission = "employees.view" if request.method == "GET" else "employees.manage"
        super().initial(request, *args, **kwargs)

    def get(self, request: Request, employee_id) -> Response:
        employee = get_object_or_404(Employee.objects.select_related("user"), id=employee_id)
        target_date = _resolve_target_date(request)
        summary = EmployeeDailySummary.objects.filter(employee=employee, work_date=target_date).first()
        data = EmployeeSerializer(
            employee,
            context={"summary_by_employee": {employee.id: summary} if summary else {}},
        ).data
        data["devices"] = EmployeeDeviceSerializer(employee.devices.all(), many=True).data
        return Response(data)

    def patch(self, request: Request, employee_id) -> Response:
        employee = get_object_or_404(Employee, id=employee_id)
        serializer = EmployeeWriteSerializer(employee, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        updated = serializer.save()
        record_audit_log(
            request=request,
            actor=request.user,
            action="EMPLOYEE_UPDATED",
            module="employees",
            target_type="Employee",
            target_id=str(updated.id),
            summary=f"Updated employee {updated.full_name} ({updated.employee_code}).",
        )
        return Response(EmployeeSerializer(updated).data)

    def delete(self, request: Request, employee_id) -> Response:
        employee = get_object_or_404(Employee, id=employee_id)
        employee.archive(user=request.user, reason="Archived from Pro Office Employee module")
        record_audit_log(
            request=request,
            actor=request.user,
            action="EMPLOYEE_ARCHIVED",
            module="employees",
            target_type="Employee",
            target_id=str(employee.id),
            summary=f"Archived employee {employee.full_name} ({employee.employee_code}).",
        )
        return Response(status=status.HTTP_204_NO_CONTENT)


class EmployeeReportView(APIView):
    """Detailed daily productivity report, hourly timeline, top apps, installed software, and 7-day trend."""

    permission_classes = [IsActiveAuthenticated, HasModulePermission]
    required_permission = "employees.view"

    def get(self, request: Request, employee_id) -> Response:
        ensure_default_rules()
        employee = get_object_or_404(Employee.objects.select_related("user"), id=employee_id)
        target_date = _resolve_target_date(request)
        try:
            days = min(max(int(request.query_params.get("days", 7)), 1), 30)
        except (TypeError, ValueError):
            days = 7

        summary = EmployeeDailySummary.objects.filter(employee=employee, work_date=target_date).first()
        samples = list(
            ActivitySample.objects.filter(employee=employee, work_date=target_date)
            .select_related("device")
            .order_by("-recorded_at")[:500]
        )

        # Hourly buckets 00..23 in local time with 60-min breakdown & per-color reason explanations
        hourly_map: dict[int, dict] = {
            h: {
                "hour": h,
                "productive_seconds": 0,
                "neutral_seconds": 0,
                "unproductive_seconds": 0,
                "idle_seconds": 0,
                "untracked_seconds": 3600,
                "genuine_work_seconds": 0,
                "passive_seconds": 0,
                "top_activities": [],
                "working_reasons": [],
                "not_working_reasons": [],
                "wasting_reasons": [],
                "segments": [],
            }
            for h in range(24)
        }
        hourly_apps: dict[int, dict[tuple[str, str], int]] = {h: defaultdict(int) for h in range(24)}
        hourly_working_reasons: dict[int, dict[str, int]] = {h: defaultdict(int) for h in range(24)}
        hourly_not_working_reasons: dict[int, dict[str, int]] = {h: defaultdict(int) for h in range(24)}
        hourly_wasting_reasons: dict[int, dict[str, int]] = {h: defaultdict(int) for h in range(24)}
        minute_buckets: list[list[dict[str, Any]]] = [
            [
                {
                    "counts": {"working": 0, "not_working": 0, "wasting": 0},
                    "reasons": {
                        "working": defaultdict(int),
                        "not_working": defaultdict(int),
                        "wasting": defaultdict(int),
                    },
                }
                for _m in range(60)
            ]
            for _h in range(24)
        ]

        all_day_samples = list(
            ActivitySample.objects.filter(employee=employee, work_date=target_date).only(
                "recorded_at",
                "duration_seconds",
                "category",
                "matched_rule_label",
                "app_or_domain",
                "process_name",
                "window_title",
                "is_idle",
                "active_input_seconds",
                "mouse_distance_px",
                "focus_changes",
                "background_work_active",
                "work_quality",
            )
        )
        app_totals: dict[tuple[str, str], int] = defaultdict(int)
        for s in all_day_samples:
            local_dt = timezone.localtime(s.recorded_at)
            h = local_dt.hour
            dur = int(s.duration_seconds or 0)
            app_label = s.app_or_domain or "Desktop"
            rule_lbl = (s.matched_rule_label or "").strip()

            if s.category == ActivitySample.Category.PRODUCTIVE:
                status_key = "working"
                hourly_map[h]["productive_seconds"] += dur
                if rule_lbl == "YouTube (Music)":
                    reason = "YouTube Music (background)"
                elif s.background_work_active or rule_lbl == "Background Process":
                    reason = f"{app_label} (background process)"
                else:
                    reason = app_label
                hourly_working_reasons[h][reason] += dur
            elif s.category == ActivitySample.Category.UNPRODUCTIVE:
                status_key = "wasting"
                hourly_map[h]["unproductive_seconds"] += dur
                reason = rule_lbl if rule_lbl and rule_lbl != "Time Wasting" else app_label
                if app_label and reason != app_label and app_label.lower() not in reason.lower():
                    reason = f"{app_label} ({reason})"
                hourly_wasting_reasons[h][reason] += dur
            elif s.category == ActivitySample.Category.IDLE or s.is_idle:
                status_key = "not_working"
                reason = "Not using PC (Idle / away)"
                hourly_map[h]["idle_seconds"] += dur
                hourly_not_working_reasons[h][reason] += dur
            else:
                status_key = "not_working"
                hourly_map[h]["neutral_seconds"] += dur
                if s.work_quality == ActivitySample.WorkQuality.JUST_OPEN:
                    reason = f"{app_label} (Left open, not using PC)"
                elif app_label == "Desktop":
                    reason = "Desktop / Lock screen (Not using PC)"
                else:
                    reason = f"{app_label} (Not using PC)"
                hourly_not_working_reasons[h][reason] += dur

            # Distribute sample into exact minute slots (h, m) within target_date
            sec_cursor = local_dt.hour * 3600 + local_dt.minute * 60 + local_dt.second
            rem = max(dur, 1)
            while rem > 0 and sec_cursor < 86400:
                slot_h = sec_cursor // 3600
                slot_m = (sec_cursor % 3600) // 60
                next_boundary = (slot_h * 3600) + ((slot_m + 1) * 60)
                slice_s = min(rem, next_boundary - sec_cursor)
                mb = minute_buckets[slot_h][slot_m]
                mb["counts"][status_key] += slice_s
                mb["reasons"][status_key][reason] += slice_s
                sec_cursor += slice_s
                rem -= slice_s

            if s.category != ActivitySample.Category.IDLE:
                app_totals[(app_label, s.category)] += dur
                hourly_apps[h][(app_label, s.category)] += dur
                if s.work_quality in (
                    ActivitySample.WorkQuality.GENUINE_WORK,
                    ActivitySample.WorkQuality.LIGHT_ENGAGEMENT,
                ):
                    hourly_map[h]["genuine_work_seconds"] += dur
                elif s.work_quality in (
                    ActivitySample.WorkQuality.JUST_OPEN,
                    ActivitySample.WorkQuality.REPETITIVE_INPUT,
                ):
                    hourly_map[h]["passive_seconds"] += dur

        for h in range(24):
            tracked_h = (
                hourly_map[h]["productive_seconds"]
                + hourly_map[h]["neutral_seconds"]
                + hourly_map[h]["unproductive_seconds"]
                + hourly_map[h]["idle_seconds"]
            )
            hourly_map[h]["untracked_seconds"] = max(0, 3600 - min(3600, tracked_h))
            hourly_map[h]["top_activities"] = [
                {
                    "app": app_name,
                    "category": cat,
                    "seconds": secs,
                    "minutes": round(secs / 60.0, 1),
                }
                for (app_name, cat), secs in sorted(hourly_apps[h].items(), key=lambda kv: -kv[1])[:4]
            ]
            hourly_map[h]["working_reasons"] = [
                {"reason": r, "seconds": secs}
                for r, secs in sorted(hourly_working_reasons[h].items(), key=lambda kv: -kv[1])[:4]
            ]
            hourly_map[h]["not_working_reasons"] = [
                {"reason": r, "seconds": secs}
                for r, secs in sorted(hourly_not_working_reasons[h].items(), key=lambda kv: -kv[1])[:4]
            ]
            hourly_map[h]["wasting_reasons"] = [
                {"reason": r, "seconds": secs}
                for r, secs in sorted(hourly_wasting_reasons[h].items(), key=lambda kv: -kv[1])[:4]
            ]

            # Build chronological scattered timeline runs across minutes 0..59
            runs: list[dict[str, Any]] = []
            cur_status: str | None = None
            cur_start_m = 0
            cur_secs = 0
            cur_reasons: dict[str, int] = defaultdict(int)

            def _flush_run(end_m: int) -> None:
                if cur_status is None:
                    return
                mins_span = end_m - cur_start_m
                runs.append(
                    {
                        "start_minute": cur_start_m,
                        "end_minute": end_m,
                        "minutes": mins_span,
                        "status": cur_status,
                        "seconds": (mins_span * 60) if cur_status == "off" else cur_secs,
                        "reasons": [
                            {"reason": r, "seconds": secs}
                            for r, secs in sorted(cur_reasons.items(), key=lambda kv: -kv[1])[:4]
                        ],
                    }
                )

            for m in range(60):
                mb = minute_buckets[h][m]
                c = mb["counts"]
                w_s = c["working"]
                nw_s = c["not_working"]
                ws_s = c["wasting"]
                if (w_s + nw_s + ws_s) == 0:
                    slot_st = "off"
                    slot_sec = 60
                elif ws_s > 0 and ws_s >= w_s and ws_s >= nw_s:
                    slot_st = "wasting"
                    slot_sec = ws_s
                elif w_s >= nw_s:
                    slot_st = "working"
                    slot_sec = w_s
                else:
                    slot_st = "not_working"
                    slot_sec = nw_s

                if slot_st != cur_status:
                    _flush_run(m)
                    cur_status = slot_st
                    cur_start_m = m
                    cur_secs = 0
                    cur_reasons = defaultdict(int)
                cur_secs += slot_sec
                if slot_st != "off":
                    for r_name, r_sec in mb["reasons"][slot_st].items():
                        cur_reasons[r_name] += r_sec

            _flush_run(60)
            hourly_map[h]["segments"] = runs

        work_conclusion = build_work_conclusion(all_day_samples)

        total_active_s = sum(app_totals.values())
        top_apps = [
            {
                "app": app_name,
                "category": cat,
                "seconds": secs,
                "minutes": round(secs / 60.0, 1),
                "share_percent": round((secs / total_active_s) * 100.0, 1) if total_active_s > 0 else 0.0,
            }
            for (app_name, cat), secs in sorted(app_totals.items(), key=lambda kv: -kv[1])[:25]
        ]

        start_trend = target_date - timedelta(days=days - 1)
        trend_map = {
            s.work_date: s
            for s in EmployeeDailySummary.objects.filter(
                employee=employee, work_date__gte=start_trend, work_date__lte=target_date
            )
        }
        trend = []
        for offset in range(days):
            d = start_trend + timedelta(days=offset)
            st = trend_map.get(d)
            trend.append(
                {
                    "date": d.isoformat(),
                    "productive_hours": round((st.productive_seconds if st else 0) / 3600.0, 2),
                    "neutral_hours": round((st.neutral_seconds if st else 0) / 3600.0, 2),
                    "unproductive_hours": round((st.unproductive_seconds if st else 0) / 3600.0, 2),
                    "idle_hours": round((st.idle_seconds if st else 0) / 3600.0, 2),
                    "productivity_score": round(float(st.productivity_score), 1) if st else 0.0,
                }
            )

        # Weekly section (ISO Monday..Sunday containing target_date)
        week_start = target_date - timedelta(days=target_date.weekday())
        week_end = week_start + timedelta(days=6)
        week_map = {
            s.work_date: s
            for s in EmployeeDailySummary.objects.filter(
                employee=employee, work_date__gte=week_start, work_date__lte=week_end
            )
        }
        week_days = []
        w_prod_s = 0
        w_neut_s = 0
        w_unprod_s = 0
        w_idle_s = 0
        w_active_s = 0
        w_tracked_s = 0
        w_days_active = 0
        for offset in range(7):
            d = week_start + timedelta(days=offset)
            st = week_map.get(d)
            ps = st.productive_seconds if st else 0
            ns = st.neutral_seconds if st else 0
            us = st.unproductive_seconds if st else 0
            ids = st.idle_seconds if st else 0
            acts = st.total_active_seconds if st else 0
            tots = st.total_tracked_seconds if st else 0
            if tots > 0:
                w_days_active += 1
            w_prod_s += ps
            w_neut_s += ns
            w_unprod_s += us
            w_idle_s += ids
            w_active_s += acts
            w_tracked_s += tots
            week_days.append(
                {
                    "date": d.isoformat(),
                    "day_label": d.strftime("%a"),
                    "productive_seconds": ps,
                    "productive_hours": round(ps / 3600.0, 2),
                    "neutral_hours": round(ns / 3600.0, 2),
                    "unproductive_hours": round(us / 3600.0, 2),
                    "idle_hours": round(ids / 3600.0, 2),
                    "pc_started_at": (st.pc_started_at or st.first_seen_at).isoformat()
                    if (st and (st.pc_started_at or st.first_seen_at))
                    else None,
                    "pc_ended_at": (st.pc_ended_at or st.last_seen_at).isoformat()
                    if (st and (st.pc_ended_at or st.last_seen_at))
                    else None,
                    "productivity_score": round(float(st.productivity_score), 1) if st else 0.0,
                }
            )

        weekly_report = {
            "start_date": week_start.isoformat(),
            "end_date": week_end.isoformat(),
            "label": f"{week_start.strftime('%d %b')} – {week_end.strftime('%d %b %Y')}",
            "productive_seconds": w_prod_s,
            "neutral_seconds": w_neut_s,
            "unproductive_seconds": w_unprod_s,
            "idle_seconds": w_idle_s,
            "total_active_seconds": w_active_s,
            "total_tracked_seconds": w_tracked_s,
            "productive_hours": round(w_prod_s / 3600.0, 2),
            "productivity_score": round((w_prod_s / w_tracked_s) * 100.0, 1) if w_tracked_s > 0 else 0.0,
            "days_active": w_days_active,
            "days": week_days,
        }

        # Monthly section (?month=YYYY-MM or target_date's month)
        month_raw = str(request.query_params.get("month") or "").strip()
        m_year, m_month = target_date.year, target_date.month
        if len(month_raw) == 7 and "-" in month_raw:
            try:
                py, pm = month_raw.split("-", 1)
                yi, mi = int(py), int(pm)
                if 2000 <= yi <= 2100 and 1 <= mi <= 12:
                    m_year, m_month = yi, mi
            except ValueError:
                pass

        last_day = calendar.monthrange(m_year, m_month)[1]
        month_start = date(m_year, m_month, 1)
        month_end = date(m_year, m_month, last_day)
        month_summaries = list(
            EmployeeDailySummary.objects.filter(
                employee=employee, work_date__gte=month_start, work_date__lte=month_end
            ).order_by("work_date")
        )
        m_map = {s.work_date: s for s in month_summaries}
        m_prod_s = sum(s.productive_seconds for s in month_summaries)
        m_neut_s = sum(s.neutral_seconds for s in month_summaries)
        m_unprod_s = sum(s.unproductive_seconds for s in month_summaries)
        m_idle_s = sum(s.idle_seconds for s in month_summaries)
        m_active_s = sum(s.total_active_seconds for s in month_summaries)
        m_tracked_s = sum(s.total_tracked_seconds for s in month_summaries)
        m_days_active = sum(1 for s in month_summaries if s.total_tracked_seconds > 0)

        month_weeks = []
        cur_w_start = month_start
        while cur_w_start <= month_end:
            cur_w_end = min(month_end, cur_w_start + timedelta(days=6 - cur_w_start.weekday()))
            wk_prod_s = 0
            wk_neut_s = 0
            wk_unprod_s = 0
            wk_idle_s = 0
            wk_tracked_s = 0
            wk_days = 0
            d_ptr = cur_w_start
            while d_ptr <= cur_w_end:
                st = m_map.get(d_ptr)
                if st and st.total_tracked_seconds > 0:
                    wk_days += 1
                    wk_prod_s += st.productive_seconds
                    wk_neut_s += st.neutral_seconds
                    wk_unprod_s += st.unproductive_seconds
                    wk_idle_s += st.idle_seconds
                    wk_tracked_s += st.total_tracked_seconds
                d_ptr += timedelta(days=1)
            month_weeks.append(
                {
                    "week_label": f"{cur_w_start.strftime('%d %b')} – {cur_w_end.strftime('%d %b')}",
                    "start_date": cur_w_start.isoformat(),
                    "end_date": cur_w_end.isoformat(),
                    "days_active": wk_days,
                    "productive_seconds": wk_prod_s,
                    "productive_hours": round(wk_prod_s / 3600.0, 2),
                    "neutral_hours": round(wk_neut_s / 3600.0, 2),
                    "unproductive_hours": round(wk_unprod_s / 3600.0, 2),
                    "idle_hours": round(wk_idle_s / 3600.0, 2),
                    "productivity_score": round((wk_prod_s / wk_tracked_s) * 100.0, 1) if wk_tracked_s > 0 else 0.0,
                }
            )
            cur_w_start = cur_w_end + timedelta(days=1)

        monthly_report = {
            "month": f"{m_year:04d}-{m_month:02d}",
            "label": month_start.strftime("%B %Y"),
            "start_date": month_start.isoformat(),
            "end_date": month_end.isoformat(),
            "productive_seconds": m_prod_s,
            "neutral_seconds": m_neut_s,
            "unproductive_seconds": m_unprod_s,
            "idle_seconds": m_idle_s,
            "total_active_seconds": m_active_s,
            "total_tracked_seconds": m_tracked_s,
            "productive_hours": round(m_prod_s / 3600.0, 2),
            "productivity_score": round((m_prod_s / m_tracked_s) * 100.0, 1) if m_tracked_s > 0 else 0.0,
            "days_active": m_days_active,
            "weeks": month_weeks,
        }

        devices = EmployeeDeviceSerializer(employee.devices.all(), many=True).data
        emp_data = EmployeeSerializer(
            employee,
            context={"summary_by_employee": {employee.id: summary} if summary else {}},
        ).data

        return Response(
            {
                "date": target_date.isoformat(),
                "employee": emp_data,
                "devices": devices,
                "hourly_breakdown": [hourly_map[h] for h in range(24)],
                "work_conclusion": work_conclusion,
                "top_apps": top_apps,
                "trend": trend,
                "weekly_report": weekly_report,
                "monthly_report": monthly_report,
                "recent_samples": ActivitySampleSerializer(samples[:80], many=True).data,
            }
        )


class EmployeeDeviceCreateView(APIView):
    """Enroll a new Windows PC/laptop for an employee and return its one-time token."""

    permission_classes = [IsActiveAuthenticated, HasModulePermission]
    required_permission = "employees.manage"

    def post(self, request: Request, employee_id) -> Response:
        employee = get_object_or_404(Employee, id=employee_id)
        dev_name = str(request.data.get("device_name") or "").strip()
        if not dev_name:
            return Response({"device_name": "Device / PC name is required."}, status=status.HTTP_400_BAD_REQUEST)

        raw_token, prefix, tok_hash = generate_device_token()
        device = EmployeeDevice.objects.create(
            employee=employee,
            device_name=dev_name[:120],
            token_hash=tok_hash,
            token_prefix=prefix,
            encrypted_token=encrypt_device_token(raw_token),
            is_active=True,
        )
        server_url = _public_server_url(request)
        record_audit_log(
            request=request,
            actor=request.user,
            action="EMPLOYEE_DEVICE_ENROLLED",
            module="employees",
            target_type="EmployeeDevice",
            target_id=str(device.id),
            summary=f"Enrolled PC '{device.device_name}' for {employee.full_name}.",
        )
        return Response(
            {
                "device": EmployeeDeviceSerializer(device).data,
                "raw_token": raw_token,
                "server_url": server_url,
                "config_json": {
                    "server_url": server_url,
                    "device_token": raw_token,
                    "employee_code": employee.employee_code,
                    "employee_name": employee.full_name,
                    "device_name": device.device_name,
                    "poll_interval_seconds": 5,
                    "upload_interval_seconds": 30,
                    "idle_threshold_seconds": int(employee.idle_threshold_seconds or 300),
                    "track_only_shift_hours": bool(employee.track_only_shift_hours),
                    "shift_start_time": employee.shift_start_time.strftime("%H:%M") if employee.shift_start_time else "10:00",
                    "shift_end_time": employee.shift_end_time.strftime("%H:%M") if employee.shift_end_time else "19:00",
                },
            },
            status=status.HTTP_201_CREATED,
        )


class EmployeeDeviceDetailView(APIView):
    permission_classes = [IsActiveAuthenticated, HasModulePermission]
    required_permission = "employees.manage"

    def delete(self, request: Request, device_id) -> Response:
        device = get_object_or_404(EmployeeDevice, id=device_id)
        dev_name = device.device_name
        device.delete()
        record_audit_log(
            request=request,
            actor=request.user,
            action="EMPLOYEE_DEVICE_REMOVED",
            module="employees",
            target_type="EmployeeDevice",
            target_id=str(device_id),
            summary=f"Removed tracked PC '{dev_name}'.",
        )
        return Response(status=status.HTTP_204_NO_CONTENT)


class EmployeeDeviceRotateTokenView(APIView):
    permission_classes = [IsActiveAuthenticated, HasModulePermission]
    required_permission = "employees.manage"

    def post(self, request: Request, device_id) -> Response:
        device = get_object_or_404(EmployeeDevice.objects.select_related("employee"), id=device_id)
        raw_token, prefix, tok_hash = generate_device_token()
        device.token_hash = tok_hash
        device.token_prefix = prefix
        device.encrypted_token = encrypt_device_token(raw_token)
        device.is_active = True
        device.save(update_fields=["token_hash", "token_prefix", "encrypted_token", "is_active", "updated_at"])
        server_url = _public_server_url(request)
        return Response(
            {
                "device": EmployeeDeviceSerializer(device).data,
                "raw_token": raw_token,
                "server_url": server_url,
            }
        )


class EmployeeDeviceInstallerBundleView(APIView):
    """Download a complete ready-to-install Windows ZIP without revoking existing active PCs."""

    permission_classes = [IsActiveAuthenticated, HasModulePermission]
    required_permission = "employees.manage"

    def post(self, request: Request, device_id) -> HttpResponse:
        device = get_object_or_404(EmployeeDevice.objects.select_related("employee"), id=device_id)
        force_rotate = str(request.query_params.get("rotate") or "").lower() in ("1", "true")

        raw_token = "" if force_rotate else decrypt_device_token(device.encrypted_token)
        if not raw_token or hash_device_token(raw_token) != device.token_hash:
            raw_token, prefix, tok_hash = generate_device_token()
            device.token_hash = tok_hash
            device.token_prefix = prefix
            device.encrypted_token = encrypt_device_token(raw_token)
            device.is_active = True
            device.save(update_fields=["token_hash", "token_prefix", "encrypted_token", "is_active", "updated_at"])
        elif not device.is_active:
            device.is_active = True
            device.save(update_fields=["is_active", "updated_at"])

        server_url = _public_server_url(request)
        zip_bytes = build_windows_installer_zip(device, raw_token, server_url)
        safe_code = "".join(c for c in device.employee.employee_code if c.isalnum() or c in "-_")
        filename = f"AdarshEtrk-{safe_code or 'agent'}.zip"
        resp = HttpResponse(zip_bytes, content_type="application/zip")
        resp["Content-Disposition"] = f'attachment; filename="{filename}"'
        return resp


class AgentDownloadExeView(APIView):
    """Direct download for standalone AdarshEtrkAgent.exe."""

    permission_classes = [IsActiveAuthenticated, HasModulePermission]
    required_permission = "employees.view"

    def get(self, request: Request) -> HttpResponse:
        exe_path = resolve_agent_exe_path()
        if exe_path is None:
            return Response(
                {"detail": "Windows agent executable has not been packaged on this server yet."},
                status=status.HTTP_404_NOT_FOUND,
            )
        return FileResponse(
            exe_path.open("rb"),
            as_attachment=True,
            filename="AdarshEtrkAgent.exe",
            content_type="application/octet-stream",
        )


class ProductivityRuleListCreateView(APIView):
    permission_classes = [IsActiveAuthenticated, HasModulePermission]

    def initial(self, request: Request, *args, **kwargs):
        self.required_permission = "employees.manage" if request.method == "POST" else "employees.view"
        super().initial(request, *args, **kwargs)

    def get(self, request: Request) -> Response:
        ensure_default_rules()
        rules = ProductivityRule.objects.all().order_by("priority", "label")
        return Response({"results": ProductivityRuleSerializer(rules, many=True).data})

    def post(self, request: Request) -> Response:
        ensure_default_rules()
        serializer = ProductivityRuleSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        rule = serializer.save()
        recalculate_rules_for_dates(days=7)
        return Response(ProductivityRuleSerializer(rule).data, status=status.HTTP_201_CREATED)


class ProductivityRuleDetailView(APIView):
    permission_classes = [IsActiveAuthenticated, HasModulePermission]
    required_permission = "employees.manage"

    def patch(self, request: Request, rule_id) -> Response:
        rule = get_object_or_404(ProductivityRule, id=rule_id)
        serializer = ProductivityRuleSerializer(rule, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        updated = serializer.save()
        recalculate_rules_for_dates(days=7)
        return Response(ProductivityRuleSerializer(updated).data)

    def delete(self, request: Request, rule_id) -> Response:
        rule = get_object_or_404(ProductivityRule, id=rule_id)
        rule.delete()
        recalculate_rules_for_dates(days=7)
        return Response(status=status.HTTP_204_NO_CONTENT)


class ProductivityRecalculateView(APIView):
    permission_classes = [IsActiveAuthenticated, HasModulePermission]
    required_permission = "employees.manage"

    def post(self, request: Request) -> Response:
        try:
            days = min(max(int(request.data.get("days", 7)), 1), 30)
        except (TypeError, ValueError):
            days = 7
        updated_count = recalculate_rules_for_dates(days=days)
        return Response({"ok": True, "reclassified_samples": updated_count})


def _authenticate_agent_device(request: Request) -> tuple[EmployeeDevice | None, Response | None]:
    raw_token = (
        request.headers.get("X-Etrk-Token")
        or request.META.get("HTTP_X_ETRK_TOKEN")
        or ""
    ).strip()
    if not raw_token:
        auth_hdr = (request.headers.get("Authorization") or "").strip()
        if auth_hdr.lower().startswith("bearer "):
            raw_token = auth_hdr[7:].strip()

    if not raw_token:
        return None, Response({"detail": "Missing X-Etrk-Token header."}, status=status.HTTP_401_UNAUTHORIZED)

    tok_hash = hash_device_token(raw_token)
    device = (
        EmployeeDevice.objects.select_related("employee")
        .filter(token_hash=tok_hash, is_active=True, employee__is_active=True, employee__is_archived=False)
        .first()
    )
    if device is None:
        return None, Response({"detail": "Invalid or revoked device token."}, status=status.HTTP_401_UNAUTHORIZED)
    return device, None


class AgentHeartbeatView(APIView):
    """Bearer-token authenticated endpoint for Windows AdarshEtrkAgent background services."""

    permission_classes = [permissions.AllowAny]
    authentication_classes = []

    def post(self, request: Request) -> Response:
        device, err = _authenticate_agent_device(request)
        if err is not None:
            return err
        payload = request.data if isinstance(request.data, dict) else {}
        result = ingest_heartbeat(device, payload, get_client_ip(request))
        return Response(result, status=status.HTTP_200_OK)


class AgentOfflineView(APIView):
    """Mark an employee device offline immediately upon Windows shutdown, restart, or sleep."""

    permission_classes = [permissions.AllowAny]
    authentication_classes = []

    def post(self, request: Request) -> Response:
        device, err = _authenticate_agent_device(request)
        if err is not None:
            return err
        payload = request.data if isinstance(request.data, dict) else {}
        if payload.get("samples"):
            ingest_heartbeat(device, payload, get_client_ip(request))
        device.current_status = EmployeeDevice.LiveStatus.OFFLINE
        device.current_app = ""
        device.current_window_title = ""
        device.save(update_fields=["current_status", "current_app", "current_window_title", "updated_at"])
        now = timezone.now()
        record_pc_power_event(device.employee, timezone.localtime(now).date(), ended_at=now)
        return Response({"ok": True, "status": EmployeeDevice.LiveStatus.OFFLINE}, status=status.HTTP_200_OK)


class AgentDeviceUpdateDownloadView(APIView):
    """Device-token authenticated binary download for silent self-updating on installed PCs."""

    permission_classes = [permissions.AllowAny]
    authentication_classes = []

    def get(self, request: Request) -> HttpResponse:
        device, err = _authenticate_agent_device(request)
        if err is not None:
            return err
        exe_path = resolve_agent_exe_path()
        if exe_path is None:
            return Response(
                {"detail": "Agent binary not available."},
                status=status.HTTP_404_NOT_FOUND,
            )
        meta = resolve_agent_exe_metadata()
        resp = FileResponse(
            exe_path.open("rb"),
            as_attachment=True,
            filename="AdarshEtrkAgent.exe",
            content_type="application/octet-stream",
        )
        resp["X-Etrk-Agent-Version"] = meta["agent_latest_version"]
        resp["X-Etrk-Sha256"] = meta["agent_sha256"]
        return resp
