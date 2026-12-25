"""Core services for Employee eTRK telemetry ingestion, classification, rollups, and installer generation."""
from __future__ import annotations

import io
import json
import zipfile
from collections import defaultdict
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any

from django.conf import settings
from django.db import transaction
from django.db.models import F
from django.utils import timezone
from django.utils.dateparse import parse_datetime

from apps.common.utils import local_today

from .models import (
    ActivitySample,
    Employee,
    EmployeeDailySummary,
    EmployeeDevice,
    ProductivityRule,
)

BROWSER_PROCESSES = {"chrome", "msedge", "brave", "firefox", "opera", "vivaldi", "arc"}

FRIENDLY_PROCESS_NAMES = {
    "coreldrw": "CorelDRAW",
    "corelpp": "Corel PHOTO-PAINT",
    "photoshop": "Adobe Photoshop",
    "illustrator": "Adobe Illustrator",
    "indesign": "Adobe InDesign",
    "acrobat": "Adobe Acrobat",
    "acrord32": "Adobe Reader",
    "excel": "Microsoft Excel",
    "winword": "Microsoft Word",
    "powerpnt": "Microsoft PowerPoint",
    "code": "VS Code",
    "cursor": "Cursor",
    "explorer": "File Explorer",
    "taskmgr": "Task Manager",
    "cmd": "Command Prompt",
    "windowsterminal": "Windows Terminal",
    "powershell": "PowerShell",
    "whatsapp": "WhatsApp Desktop",
    "notepad": "Notepad",
    "mspaint": "Paint",
    "vlc": "VLC Media Player",
}

DEFAULT_PRODUCTIVITY_RULES: list[dict[str, Any]] = [
    {"label": "Adarsh Pro Panel", "pattern": "propanel", "match_field": "window_title", "category": "productive", "priority": 10},
    {"label": "Adarsh Pro Office", "pattern": "pro office", "match_field": "window_title", "category": "productive", "priority": 11},
    {"label": "Adarsh Pro Mail", "pattern": "pro mail", "match_field": "window_title", "category": "productive", "priority": 12},
    {"label": "Adarsh Website", "pattern": "adarshbhopal", "match_field": "window_title", "category": "productive", "priority": 13},
    {"label": "CorelDRAW", "pattern": "coreldrw", "match_field": "process_name", "category": "productive", "priority": 20},
    {"label": "Adobe Photoshop", "pattern": "photoshop", "match_field": "both", "category": "productive", "priority": 21},
    {"label": "Adobe Illustrator", "pattern": "illustrator", "match_field": "both", "category": "productive", "priority": 22},
    {"label": "Adobe Acrobat / PDF", "pattern": "acrobat", "match_field": "process_name", "category": "productive", "priority": 23},
    {"label": "Microsoft Excel", "pattern": "excel", "match_field": "process_name", "category": "productive", "priority": 24},
    {"label": "Microsoft Word", "pattern": "winword", "match_field": "process_name", "category": "productive", "priority": 25},
    {"label": "VS Code", "pattern": "code", "match_field": "process_name", "category": "productive", "priority": 26},
    {"label": "Cursor IDE", "pattern": "cursor", "match_field": "process_name", "category": "productive", "priority": 27},
    {"label": "Canva / Figma", "pattern": "figma", "match_field": "window_title", "category": "productive", "priority": 28},
    {"label": "Canva Design", "pattern": "canva", "match_field": "window_title", "category": "productive", "priority": 29},
    {"label": "YouTube", "pattern": "youtube", "match_field": "window_title", "category": "unproductive", "priority": 40},
    {"label": "Instagram", "pattern": "instagram", "match_field": "window_title", "category": "unproductive", "priority": 41},
    {"label": "Facebook", "pattern": "facebook", "match_field": "window_title", "category": "unproductive", "priority": 42},
    {"label": "Netflix / OTT", "pattern": "netflix", "match_field": "window_title", "category": "unproductive", "priority": 43},
    {"label": "Prime Video", "pattern": "prime video", "match_field": "window_title", "category": "unproductive", "priority": 44},
    {"label": "Gaming / Steam", "pattern": "steam", "match_field": "both", "category": "unproductive", "priority": 45},
    {"label": "VLC Media Player", "pattern": "vlc", "match_field": "process_name", "category": "unproductive", "priority": 46},
    {"label": "File Explorer", "pattern": "explorer", "match_field": "process_name", "category": "neutral", "priority": 80},
    {"label": "WhatsApp", "pattern": "whatsapp", "match_field": "both", "category": "neutral", "priority": 81},
]


def ensure_default_rules() -> None:
    """Seed baseline eTRK classification rules if the table is empty."""
    if ProductivityRule.objects.exists():
        return
    ProductivityRule.objects.bulk_create(
        [ProductivityRule(**spec) for spec in DEFAULT_PRODUCTIVITY_RULES]
    )


def normalize_process_name(raw_process: str) -> str:
    clean = (raw_process or "").strip().lower()
    if clean.endswith(".exe"):
        clean = clean[:-4]
    return clean[:150]


def extract_app_or_domain(process_name: str, window_title: str) -> str:
    """Extract clean human-readable app or website tab label matching eTRK reporting."""
    proc = normalize_process_name(process_name)
    title = (window_title or "").strip()

    if proc in BROWSER_PROCESSES and title:
        cleaned = title
        for suffix in (
            " - Google Chrome",
            " - Microsoft\u200b Edge",
            " - Microsoft Edge",
            " - Brave",
            " - Mozilla Firefox",
            " - Opera",
        ):
            if suffix in cleaned:
                cleaned = cleaned.split(suffix)[0].strip()
        # Extract concise app/site segment if title uses "Page - Site"
        parts = [p.strip() for p in cleaned.split(" - ") if p.strip()]
        label = parts[-1] if parts else cleaned
        if "|" in label and len(label) > 36:
            label = label.split("|")[-1].strip()
        return label[:180] or FRIENDLY_PROCESS_NAMES.get(proc, proc.title())

    if proc in FRIENDLY_PROCESS_NAMES:
        return FRIENDLY_PROCESS_NAMES[proc]
    if proc:
        return proc.replace("_", " ").title()[:180]
    return "Desktop"


def classify_activity(
    process_name: str,
    window_title: str,
    is_idle: bool,
    rules: list[ProductivityRule],
) -> tuple[str, str]:
    """Classify a single telemetry sample into productive/neutral/unproductive/idle."""
    if is_idle:
        return ActivitySample.Category.IDLE, "Idle"

    proc_l = normalize_process_name(process_name)
    title_l = (window_title or "").strip().lower()

    for rule in rules:
        if not rule.is_active:
            continue
        pat = (rule.pattern or "").strip().lower()
        if not pat:
            continue
        mf = rule.match_field
        matched = False
        if mf == ProductivityRule.MatchField.PROCESS_NAME:
            matched = pat in proc_l
        elif mf == ProductivityRule.MatchField.WINDOW_TITLE:
            matched = pat in title_l
        else:
            matched = (pat in proc_l) or (pat in title_l)
        if matched:
            return rule.category, rule.label

    return ActivitySample.Category.NEUTRAL, ""


def compute_productivity_score(productive_s: int, neutral_s: int, unproductive_s: int) -> float:
    active_total = productive_s + neutral_s + unproductive_s
    if active_total <= 0:
        return 0.0
    # Count productive directly and give neutral half weight? No: eTRK standard is productive / active_total * 100
    # Wait: if an employee works in categorized productive tools, score = productive / active_total * 100
    return round((productive_s / active_total) * 100.0, 1)


def rebuild_daily_summary(employee: Employee, target_date: date) -> EmployeeDailySummary:
    """Rebuild EmployeeDailySummary accurately from ActivitySample rows for (employee, target_date)."""
    qs = ActivitySample.objects.filter(employee=employee, work_date=target_date).order_by("recorded_at")
    prod_s = 0
    neut_s = 0
    unprod_s = 0
    idle_s = 0
    first_dt = None
    last_dt = None
    app_buckets: dict[tuple[str, str], int] = defaultdict(int)

    for s in qs.only("recorded_at", "duration_seconds", "category", "app_or_domain"):
        dur = int(s.duration_seconds or 0)
        if first_dt is None or s.recorded_at < first_dt:
            first_dt = s.recorded_at
        if last_dt is None or s.recorded_at > last_dt:
            last_dt = s.recorded_at

        if s.category == ActivitySample.Category.PRODUCTIVE:
            prod_s += dur
        elif s.category == ActivitySample.Category.UNPRODUCTIVE:
            unprod_s += dur
        elif s.category == ActivitySample.Category.IDLE:
            idle_s += dur
        else:
            neut_s += dur

        if s.category != ActivitySample.Category.IDLE:
            app_label = (s.app_or_domain or "Desktop")[:120]
            app_buckets[(app_label, s.category)] += dur

    active_s = prod_s + neut_s + unprod_s
    total_s = active_s + idle_s
    score = compute_productivity_score(prod_s, neut_s, unprod_s)
    top_apps = [
        {"app": app_name, "category": cat, "seconds": secs}
        for (app_name, cat), secs in sorted(app_buckets.items(), key=lambda kv: -kv[1])[:12]
    ]

    summary, _ = EmployeeDailySummary.objects.update_or_create(
        employee=employee,
        work_date=target_date,
        defaults={
            "productive_seconds": prod_s,
            "neutral_seconds": neut_s,
            "unproductive_seconds": unprod_s,
            "idle_seconds": idle_s,
            "total_active_seconds": active_s,
            "total_tracked_seconds": total_s,
            "productivity_score": score,
            "first_seen_at": first_dt,
            "last_seen_at": last_dt,
            "top_apps": top_apps,
        },
    )
    return summary


@transaction.atomic
def ingest_heartbeat(device: EmployeeDevice, payload: dict[str, Any], client_ip: str | None) -> dict[str, Any]:
    """Ingest batched window/idle telemetry from an AdarshEtrkAgent Windows executable."""
    employee = device.employee
    now = timezone.now()
    rules = list(ProductivityRule.objects.filter(is_active=True).order_by("priority", "label"))

    raw_samples = payload.get("samples")
    if not isinstance(raw_samples, list):
        raw_samples = []

    # Cap per-batch samples to avoid memory abuse while supporting offline catch-up
    samples_to_create: list[ActivitySample] = []
    affected_dates: set[date] = set()
    latest_sample_dt = None
    latest_app = ""
    latest_title = ""
    latest_idle = False

    for raw in raw_samples[:500]:
        if not isinstance(raw, dict):
            continue
        rec_raw = raw.get("recorded_at")
        rec_dt = parse_datetime(str(rec_raw)) if rec_raw else None
        if rec_dt is None:
            rec_dt = now
        elif timezone.is_naive(rec_dt):
            rec_dt = timezone.make_aware(rec_dt, timezone.get_current_timezone())

        local_dt = timezone.localtime(rec_dt)
        if not employee.is_within_tracking_window(local_dt):
            continue
        w_date = local_dt.date()
        try:
            dur = int(raw.get("duration_seconds") or 5)
        except (TypeError, ValueError):
            dur = 5
        dur = min(max(dur, 1), 600)

        try:
            idle_sec = max(0, int(raw.get("idle_seconds") or 0))
        except (TypeError, ValueError):
            idle_sec = 0

        is_idle = bool(raw.get("is_idle")) or (idle_sec >= int(employee.idle_threshold_seconds or 300))
        proc = normalize_process_name(str(raw.get("process_name") or ""))
        title = str(raw.get("window_title") or "").replace("\x00", "").strip()[:300]
        app_or_dom = str(raw.get("app_or_domain") or "").replace("\x00", "").strip()[:180] or extract_app_or_domain(proc, title)
        cat, matched_label = classify_activity(proc, title, is_idle, rules)

        samples_to_create.append(
            ActivitySample(
                employee=employee,
                device=device,
                recorded_at=rec_dt,
                work_date=w_date,
                duration_seconds=dur,
                process_name=proc,
                window_title=title,
                app_or_domain=app_or_dom,
                category=cat,
                matched_rule_label=matched_label,
                is_idle=is_idle,
                idle_seconds=idle_sec,
            )
        )
        affected_dates.add(w_date)
        if latest_sample_dt is None or rec_dt >= latest_sample_dt:
            latest_sample_dt = rec_dt
            latest_app = app_or_dom
            latest_title = title[:255]
            latest_idle = is_idle

    if samples_to_create:
        ActivitySample.objects.bulk_create(samples_to_create, batch_size=200)
        for d in affected_dates:
            rebuild_daily_summary(employee, d)

    # Update live status and metadata on EmployeeDevice
    update_fields = ["last_seen_at", "current_status", "updated_at"]
    device.last_seen_at = now
    if client_ip:
        device.last_ip = client_ip
        update_fields.append("last_ip")

    if payload.get("os_version"):
        device.os_version = str(payload["os_version"])[:120]
        update_fields.append("os_version")
    if payload.get("agent_version"):
        device.agent_version = str(payload["agent_version"])[:40]
        update_fields.append("agent_version")
    if payload.get("machine_guid"):
        device.machine_guid = str(payload["machine_guid"])[:120]
        update_fields.append("machine_guid")
    if isinstance(payload.get("installed_software"), list):
        clean_sw = [str(s).strip()[:140] for s in payload["installed_software"][:300] if str(s).strip()]
        device.installed_software = clean_sw
        update_fields.append("installed_software")

    local_now = timezone.localtime(now)
    is_off_shift_now = bool(payload.get("is_off_shift")) or (not employee.is_within_tracking_window(local_now))

    if is_off_shift_now:
        start_s = employee.shift_start_time.strftime("%H:%M") if employee.shift_start_time else "10:00"
        end_s = employee.shift_end_time.strftime("%H:%M") if employee.shift_end_time else "19:00"
        device.current_app = ""
        device.current_window_title = f"Tracking paused outside shift ({start_s}–{end_s})"
        device.current_status = EmployeeDevice.LiveStatus.OFF_SHIFT
        update_fields.extend(["current_app", "current_window_title"])
    elif latest_sample_dt is not None:
        device.current_app = latest_app[:150]
        device.current_window_title = latest_title[:255]
        device.current_status = EmployeeDevice.LiveStatus.IDLE if latest_idle else EmployeeDevice.LiveStatus.ACTIVE
        update_fields.extend(["current_app", "current_window_title"])
    elif payload.get("current_app"):
        device.current_app = str(payload["current_app"])[:150]
        device.current_window_title = str(payload.get("current_window_title") or "")[:255]
        device.current_status = EmployeeDevice.LiveStatus.IDLE if payload.get("is_idle") else EmployeeDevice.LiveStatus.ACTIVE
        update_fields.extend(["current_app", "current_window_title"])
    else:
        device.current_status = EmployeeDevice.LiveStatus.ACTIVE

    device.save(update_fields=list(dict.fromkeys(update_fields)))

    return {
        "ok": True,
        "ingested_samples": len(samples_to_create),
        "employee_code": employee.employee_code,
        "employee_name": employee.full_name,
        "idle_threshold_seconds": int(employee.idle_threshold_seconds or 300),
        "track_only_shift_hours": bool(employee.track_only_shift_hours),
        "shift_start_time": employee.shift_start_time.strftime("%H:%M") if employee.shift_start_time else "10:00",
        "shift_end_time": employee.shift_end_time.strftime("%H:%M") if employee.shift_end_time else "19:00",
        "poll_interval_seconds": 5,
        "upload_interval_seconds": 30,
        "server_time": now.isoformat(),
    }


def recalculate_rules_for_dates(days: int = 7) -> int:
    """Re-classify existing ActivitySample rows for the last `days` days and rebuild daily rollups."""
    rules = list(ProductivityRule.objects.filter(is_active=True).order_by("priority", "label"))
    since_date = local_today() - timedelta(days=max(0, days - 1))
    samples = list(ActivitySample.objects.filter(work_date__gte=since_date))
    pairs: set[tuple[Any, date]] = set()
    to_update: list[ActivitySample] = []

    for s in samples:
        new_cat, new_label = classify_activity(s.process_name, s.window_title, s.is_idle, rules)
        if new_cat != s.category or new_label != s.matched_rule_label:
            s.category = new_cat
            s.matched_rule_label = new_label
            to_update.append(s)
        pairs.add((s.employee_id, s.work_date))

    if to_update:
        ActivitySample.objects.bulk_update(to_update, ["category", "matched_rule_label"], batch_size=300)

    emp_map = {e.id: e for e in Employee.objects.filter(id__in={eid for eid, _ in pairs})}
    for eid, d in pairs:
        if eid in emp_map:
            rebuild_daily_summary(emp_map[eid], d)

    return len(to_update)


def resolve_agent_exe_path() -> Path | None:
    """Locate compiled Windows AdarshEtrkAgent.exe in backend/agent_assets or desktop_agent/dist."""
    candidates = [
        Path(settings.BASE_DIR) / "agent_assets" / "AdarshEtrkAgent.exe",
        Path(settings.REPO_ROOT) / "desktop_agent" / "dist" / "AdarshEtrkAgent.exe",
    ]
    for path in candidates:
        if path.is_file():
            return path
    return None


def build_windows_installer_zip(
    device: EmployeeDevice,
    raw_token: str,
    server_url: str,
) -> bytes:
    """Build a ready-to-run Windows installer ZIP containing EXE, pre-filled config, and startup scripts."""
    clean_url = (server_url or "https://office.adarshbhopal.in").strip().rstrip("/")
    config_payload = {
        "server_url": clean_url,
        "device_token": raw_token,
        "employee_code": device.employee.employee_code,
        "employee_name": device.employee.full_name,
        "device_name": device.device_name,
        "poll_interval_seconds": 5,
        "upload_interval_seconds": 30,
        "idle_threshold_seconds": int(device.employee.idle_threshold_seconds or 300),
        "track_only_shift_hours": bool(device.employee.track_only_shift_hours),
        "shift_start_time": device.employee.shift_start_time.strftime("%H:%M") if device.employee.shift_start_time else "10:00",
        "shift_end_time": device.employee.shift_end_time.strftime("%H:%M") if device.employee.shift_end_time else "19:00",
        "software_scan_minutes": 30,
    }
    install_bat = "\r\n".join([
        "@echo off",
        "setlocal",
        "set \"TARGET_DIR=%LOCALAPPDATA%\\AdarshEtrk\"",
        "if not exist \"%~dp0AdarshEtrkAgent.exe\" (",
        "  echo [ERROR] Extract ALL files from the ZIP before running Install-Adarsh-Tracker.bat.",
        "  pause",
        "  exit /b 1",
        ")",
        "if not exist \"%~dp0etrk-config.json\" (",
        "  echo [ERROR] etrk-config.json was not found next to the installer. Extract the full ZIP first.",
        "  pause",
        "  exit /b 1",
        ")",
        "echo Installing Adarsh Pro Office eTRK Background Service...",
        "powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command \"Get-ChildItem -LiteralPath '%~dp0' -File | Unblock-File -ErrorAction SilentlyContinue\" >nul 2>&1",
        "taskkill /F /IM AdarshEtrkAgent.exe >nul 2>&1",
        "if not exist \"%TARGET_DIR%\" mkdir \"%TARGET_DIR%\"",
        "attrib -h -s \"%TARGET_DIR%\" >nul 2>&1",
        "copy /Y \"%~dp0AdarshEtrkAgent.exe\" \"%TARGET_DIR%\\AdarshEtrkAgent.exe\" >nul",
        "copy /Y \"%~dp0etrk-config.json\" \"%TARGET_DIR%\\etrk-config.json\" >nul",
        "powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command \"Get-ChildItem -LiteralPath '%TARGET_DIR%' -File | Unblock-File -ErrorAction SilentlyContinue\" >nul 2>&1",
        "\"%TARGET_DIR%\\AdarshEtrkAgent.exe\" --install",
        "echo.",
        "echo Installed invisibly in background! Auto-starts on logon and auto-recovers after sleep.",
        "timeout /t 2 /nobreak >nul",
        "exit /b 0",
        "",
    ])
    uninstall_bat = "\r\n".join([
        "@echo off",
        "schtasks /End /TN \"AdarshSystemHost\" >nul 2>&1",
        "schtasks /Delete /TN \"AdarshSystemHost\" /F >nul 2>&1",
        "taskkill /F /IM AdarshEtrkAgent.exe >nul 2>&1",
        "reg delete \"HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run\" /v \"AdarshEtrkAgent\" /f >nul 2>&1",
        "attrib -h -s \"%LOCALAPPDATA%\\AdarshEtrk\" >nul 2>&1",
        "rmdir /S /Q \"%LOCALAPPDATA%\\AdarshEtrk\" >nul 2>&1",
        "echo Adarsh eTRK Tracker stopped and removed.",
        "timeout /t 2 /nobreak >nul",
        "",
    ])
    readme_txt = "\r\n".join([
        "Adarsh Pro Office — Employee eTRK Background Tracker",
        "====================================================",
        f"Employee : {device.employee.full_name} ({device.employee.employee_code})",
        f"Device   : {device.device_name}",
        f"Server   : {clean_url}",
        "",
        "Quick Install on Employee Windows PC:",
        "1. Extract all files from this ZIP to a folder.",
        "2. Double-click Install-Adarsh-Tracker.bat",
        "3. The tracker installs to %LOCALAPPDATA%\\AdarshEtrk, enables auto-start on",
        "   Windows login, and begins reporting productive hours immediately.",
        "",
        "To remove later, run Uninstall-Adarsh-Tracker.bat.",
        "",
    ])

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        exe_path = resolve_agent_exe_path()
        if exe_path is not None:
            zf.write(exe_path, arcname="AdarshEtrkAgent.exe")
        zf.writestr("etrk-config.json", json.dumps(config_payload, indent=2))
        zf.writestr("Install-Adarsh-Tracker.bat", install_bat)
        zf.writestr("Uninstall-Adarsh-Tracker.bat", uninstall_bat)
        zf.writestr("README.txt", readme_txt)

    return buf.getvalue()
