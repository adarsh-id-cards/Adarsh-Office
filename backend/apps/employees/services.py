"""Core services for Employee eTRK telemetry ingestion, classification, rollups, and installer generation."""
from __future__ import annotations

import hashlib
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
    "splwow64": "Printer / Print Spooler",
    "antigravity": "Antigravity IDE",
    "desktop": "Desktop",
}

DEFAULT_PRODUCTIVITY_RULES: list[dict[str, Any]] = [
    {"label": "Adarsh Pro Panel", "pattern": "propanel", "match_field": "window_title", "category": "productive", "priority": 10},
    {"label": "Adarsh Pro Panel Web", "pattern": "pro panel", "match_field": "window_title", "category": "productive", "priority": 10},
    {"label": "Adarsh Pro Office", "pattern": "pro office", "match_field": "window_title", "category": "productive", "priority": 11},
    {"label": "Adarsh Pro Mail", "pattern": "pro mail", "match_field": "window_title", "category": "productive", "priority": 12},
    {"label": "Adarsh Pro Engine", "pattern": "pro engine", "match_field": "window_title", "category": "productive", "priority": 12},
    {"label": "Adarsh Website", "pattern": "adarshbhopal", "match_field": "window_title", "category": "productive", "priority": 13},
    {"label": "Local Internal Tool", "pattern": "127.0.0.1", "match_field": "window_title", "category": "productive", "priority": 14},
    {"label": "Localhost Software", "pattern": "localhost", "match_field": "window_title", "category": "productive", "priority": 14},
    {"label": "WhatsApp Business", "pattern": "whatsapp business", "match_field": "window_title", "category": "productive", "priority": 15},
    {"label": "CorelDRAW", "pattern": "coreldrw", "match_field": "process_name", "category": "productive", "priority": 20},
    {"label": "Adobe Photoshop", "pattern": "photoshop", "match_field": "both", "category": "productive", "priority": 21},
    {"label": "Adobe Illustrator", "pattern": "illustrator", "match_field": "both", "category": "productive", "priority": 22},
    {"label": "Adobe Acrobat / PDF", "pattern": "acrobat", "match_field": "process_name", "category": "productive", "priority": 23},
    {"label": "PDF Viewer", "pattern": ".pdf", "match_field": "window_title", "category": "productive", "priority": 23},
    {"label": "Microsoft Excel", "pattern": "excel", "match_field": "process_name", "category": "productive", "priority": 24},
    {"label": "Microsoft Word", "pattern": "winword", "match_field": "process_name", "category": "productive", "priority": 25},
    {"label": "PowerPoint", "pattern": "powerpnt", "match_field": "process_name", "category": "productive", "priority": 25},
    {"label": "VS Code", "pattern": "code", "match_field": "process_name", "category": "productive", "priority": 26},
    {"label": "Cursor IDE", "pattern": "cursor", "match_field": "process_name", "category": "productive", "priority": 27},
    {"label": "Antigravity IDE", "pattern": "antigravity", "match_field": "both", "category": "productive", "priority": 27},
    {"label": "Terminal / Shell", "pattern": "windowsterminal", "match_field": "process_name", "category": "productive", "priority": 27},
    {"label": "PowerShell", "pattern": "powershell", "match_field": "process_name", "category": "productive", "priority": 27},
    {"label": "Canva / Figma", "pattern": "figma", "match_field": "window_title", "category": "productive", "priority": 28},
    {"label": "Canva Design", "pattern": "canva", "match_field": "window_title", "category": "productive", "priority": 29},
    {"label": "Google Search", "pattern": "google search", "match_field": "window_title", "category": "productive", "priority": 30},
    {"label": "ChatGPT / AI Work", "pattern": "chatgpt", "match_field": "window_title", "category": "productive", "priority": 31},
    {"label": "Claude AI", "pattern": "claude", "match_field": "window_title", "category": "productive", "priority": 31},
    {"label": "Gemini AI", "pattern": "gemini", "match_field": "window_title", "category": "productive", "priority": 31},
    {"label": "GitHub", "pattern": "github", "match_field": "window_title", "category": "productive", "priority": 32},
    {"label": "Printer / Print Job", "pattern": "splwow64", "match_field": "process_name", "category": "productive", "priority": 33},
    {"label": "File Explorer", "pattern": "explorer", "match_field": "process_name", "category": "productive", "priority": 35},
    {"label": "YouTube", "pattern": "youtube", "match_field": "window_title", "category": "unproductive", "priority": 40},
    {"label": "Instagram", "pattern": "instagram", "match_field": "window_title", "category": "unproductive", "priority": 41},
    {"label": "Facebook", "pattern": "facebook", "match_field": "window_title", "category": "unproductive", "priority": 42},
    {"label": "Netflix / OTT", "pattern": "netflix", "match_field": "window_title", "category": "unproductive", "priority": 43},
    {"label": "Prime Video", "pattern": "prime video", "match_field": "window_title", "category": "unproductive", "priority": 44},
    {"label": "Gaming / Steam", "pattern": "steam", "match_field": "both", "category": "unproductive", "priority": 45},
    {"label": "VLC Media Player", "pattern": "vlc", "match_field": "process_name", "category": "unproductive", "priority": 46},
    {"label": "Personal WhatsApp", "pattern": "whatsapp", "match_field": "both", "category": "neutral", "priority": 81},
]


def ensure_default_rules() -> None:
    """Seed baseline eTRK classification rules if the table is empty."""
    if ProductivityRule.objects.exists():
        return
    ProductivityRule.objects.bulk_create(
        [ProductivityRule(**spec) for spec in DEFAULT_PRODUCTIVITY_RULES]
    )


def sync_new_default_rules() -> int:
    """Insert missing default work/software/search/business rules cleanly without touching custom rules."""
    existing_patterns = {p.strip().lower() for p in ProductivityRule.objects.values_list("pattern", flat=True)}
    to_create = [
        ProductivityRule(**spec)
        for spec in DEFAULT_PRODUCTIVITY_RULES
        if spec["pattern"].strip().lower() not in existing_patterns
    ]
    if to_create:
        ProductivityRule.objects.bulk_create(to_create)
    # Upgrade legacy File Explorer default from neutral -> productive if still untouched at priority 80
    ProductivityRule.objects.filter(
        pattern="explorer",
        match_field="process_name",
        category="neutral",
        priority=80,
    ).update(category="productive", priority=35)
    return len(to_create)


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


PASSIVE_SYSTEM_PROCESSES = {
    "desktop",
    "lockapp",
    "searchhost",
    "shellexperiencehost",
    "startmenuexperiencehost",
    "taskmgr",
    "applicationframehost",
}

PASSIVE_TITLE_MARKERS = (
    "new tab",
    "program manager",
    "task switching",
    "windows desktop",
    "lock screen",
)


def classify_with_engagement(
    process_name: str,
    window_title: str,
    is_idle: bool,
    work_quality: str,
    rules: list[ProductivityRule],
    *,
    idle_seconds: int = 0,
    background_work_active: bool = False,
) -> tuple[str, str]:
    """
    Honest 3-way classifier: Working (productive), Not Working (neutral/idle), Time Wasting (unproductive).
    - Background work CPU / print / export / active work -> Working even during quiet screen waits.
    - Normal reading pauses (< 60s idle) on work/search/AI tools stay Working.
    - Leaving the PC idle (>= 60s with zero input & no background process) or lock/desktop screen -> Not Working.
    - Time Wasting rules (or repeated YouTube switching / Shorts) -> Time Wasting.
    """
    proc_l = normalize_process_name(process_name)
    title_l = (window_title or "").strip().lower()

    if is_idle or work_quality == ActivitySample.WorkQuality.IDLE:
        if background_work_active:
            return ActivitySample.Category.PRODUCTIVE, "Background Process"
        return ActivitySample.Category.IDLE, "Not Working"

    is_passive_shell = (proc_l in PASSIVE_SYSTEM_PROCESSES) or any(
        m in title_l for m in PASSIVE_TITLE_MARKERS
    )
    if is_passive_shell:
        if background_work_active:
            return ActivitySample.Category.PRODUCTIVE, "Background Process"
        return ActivitySample.Category.NEUTRAL, "Not Working"

    matched_cat = None
    matched_label = ""
    matched_priority = 999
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
            matched_cat = rule.category
            matched_label = rule.label
            matched_priority = int(rule.priority or 100)
            break

    if matched_cat == ProductivityRule.Category.UNPRODUCTIVE:
        # Mark priority tag when matched by default YouTube rule (>=40) so smart music heuristic can refine it
        if "youtube" in title_l and matched_priority >= 40:
            return ActivitySample.Category.UNPRODUCTIVE, "YouTube Video"
        return ActivitySample.Category.UNPRODUCTIVE, matched_label or "Time Wasting"

    if matched_cat == ProductivityRule.Category.NEUTRAL:
        return ActivitySample.Category.NEUTRAL, matched_label or "Not Working"

    # Background process running (PDF save, printing, CorelDRAW export, build/compile) counts as Working
    if background_work_active:
        return ActivitySample.Category.PRODUCTIVE, matched_label or "Background Process"

    # Fake typing / mouse jiggler -> Time Wasting (person is on PC pretending/not working)
    if work_quality == ActivitySample.WorkQuality.REPETITIVE_INPUT:
        return ActivitySample.Category.UNPRODUCTIVE, "Fake / Repetitive Input"
    if work_quality == ActivitySample.WorkQuality.JUST_OPEN and idle_seconds >= 60:
        return ActivitySample.Category.NEUTRAL, f"{matched_label or 'Window'} (Not Using PC)"

    if matched_cat == ProductivityRule.Category.PRODUCTIVE:
        return ActivitySample.Category.PRODUCTIVE, matched_label or "Working"

    # Unmatched work apps, AI searches, Chrome searches, or active mouse/keyboard work (< 60s reading pause is honest work)
    if work_quality in (
        ActivitySample.WorkQuality.GENUINE_WORK,
        ActivitySample.WorkQuality.LIGHT_ENGAGEMENT,
    ) or idle_seconds < 60:
        return ActivitySample.Category.PRODUCTIVE, "Working"

    return ActivitySample.Category.NEUTRAL, "Not Working"


def _normalize_yt_title(window_title: str) -> str:
    title = _clean_tab_label("chrome", window_title).lower()
    # Strip notification counters like "(1) "
    while title.startswith("(") and ") " in title[:12]:
        title = title.split(") ", 1)[1].strip()
    if title.endswith(" - youtube"):
        title = title[:-10].strip()
    return title


def apply_smart_youtube_music_heuristic(employee: Employee, target_date: date, rules: list[ProductivityRule]) -> int:
    """
    If YouTube is started once briefly for background music (<= 90s foreground and <= 2 distinct songs in 30m,
    and NOT browsing home feed or Shorts), count as Working; repeated video changes or sustained watching -> Time Wasting.
    """
    has_high_priority_custom_yt = any(
        r.is_active and int(r.priority or 100) < 40 and "youtube" in (r.pattern or "").lower()
        for r in rules
    )
    if has_high_priority_custom_yt:
        return 0

    day_samples = list(
        ActivitySample.objects.filter(employee=employee, work_date=target_date).order_by("recorded_at")
    )
    yt_samples = [
        s
        for s in day_samples
        if (not s.is_idle)
        and ("youtube" in (s.window_title or "").lower() or "youtube" in (s.app_or_domain or "").lower())
        and s.matched_rule_label in ("YouTube Video", "YouTube", "YouTube (Music)", "")
    ]
    if not yt_samples:
        return 0

    to_update: list[ActivitySample] = []

    # Partition into clusters separated by >= 30 min gap
    clusters: list[list[ActivitySample]] = []
    for s in yt_samples:
        if not clusters or (s.recorded_at - clusters[-1][0].recorded_at).total_seconds() > 1800:
            clusters.append([s])
        else:
            clusters[-1].append(s)

    for cluster in clusters:
        total_fg_sec = sum(int(s.duration_seconds or 0) for s in cluster)
        distinct_titles: set[str] = set()
        has_browsing_or_shorts = False
        prev_title = None
        switches = 0
        for s in cluster:
            norm = _normalize_yt_title(s.window_title or s.app_or_domain)
            if not norm or norm == "youtube" or "shorts" in norm or "home" == norm:
                has_browsing_or_shorts = True
            else:
                distinct_titles.add(norm)
            if prev_title is not None and norm != prev_title:
                switches += 1
            prev_title = norm

        is_background_music = (
            not has_browsing_or_shorts
            and total_fg_sec <= 90
            and len(distinct_titles) <= 2
            and switches <= 2
        )
        desired_cat = (
            ActivitySample.Category.PRODUCTIVE if is_background_music else ActivitySample.Category.UNPRODUCTIVE
        )
        desired_label = "YouTube (Music)" if is_background_music else "YouTube Video"
        for s in cluster:
            if s.category != desired_cat or s.matched_rule_label != desired_label:
                s.category = desired_cat
                s.matched_rule_label = desired_label
                to_update.append(s)

    if to_update:
        ActivitySample.objects.bulk_update(to_update, ["category", "matched_rule_label"], batch_size=200)
    return len(to_update)


def record_pc_power_event(
    employee: Employee,
    work_date: date,
    *,
    started_at: datetime | None = None,
    ended_at: datetime | None = None,
) -> EmployeeDailySummary:
    """Safely record earliest PC start time and latest PC activity / off time for (employee, work_date)."""
    summary, _ = EmployeeDailySummary.objects.get_or_create(employee=employee, work_date=work_date)
    dirty_fields: list[str] = []
    if started_at is not None:
        if summary.pc_started_at is None or started_at < summary.pc_started_at:
            summary.pc_started_at = started_at
            dirty_fields.append("pc_started_at")
    if ended_at is not None:
        if summary.pc_ended_at is None or ended_at > summary.pc_ended_at:
            summary.pc_ended_at = ended_at
            dirty_fields.append("pc_ended_at")
    if dirty_fields:
        dirty_fields.append("updated_at")
        summary.save(update_fields=dirty_fields)
    return summary


def classify_activity(
    process_name: str,
    window_title: str,
    is_idle: bool,
    rules: list[ProductivityRule],
    work_quality: str = ActivitySample.WorkQuality.UNCLASSIFIED,
) -> tuple[str, str]:
    """Classify a single telemetry sample into Working (productive), Not Working (neutral/idle), or Time Wasting (unproductive)."""
    return classify_with_engagement(process_name, window_title, is_idle, work_quality, rules)


def compute_productivity_score(
    productive_s: int,
    neutral_s: int,
    unproductive_s: int,
    idle_s: int = 0,
) -> float:
    active_total = productive_s + neutral_s + unproductive_s
    if active_total <= 0 and idle_s <= 0:
        return 0.0
    total = active_total + max(0, idle_s)
    return round((productive_s / total) * 100.0, 1)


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
    score = compute_productivity_score(prod_s, neut_s, unprod_s, idle_s)
    top_apps = [
        {"app": app_name, "category": cat, "seconds": secs}
        for (app_name, cat), secs in sorted(app_buckets.items(), key=lambda kv: -kv[1])[:12]
    ]

    existing = EmployeeDailySummary.objects.filter(employee=employee, work_date=target_date).first()
    pc_start = existing.pc_started_at if existing else None
    pc_end = existing.pc_ended_at if existing else None
    if first_dt is not None and (pc_start is None or first_dt < pc_start):
        pc_start = first_dt
    if last_dt is not None and (pc_end is None or last_dt > pc_end):
        pc_end = last_dt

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
            "pc_started_at": pc_start,
            "pc_ended_at": pc_end,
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
    batch_meta: list[tuple[ActivitySample, dict[str, Any]]] = []
    affected_dates: set[date] = set()
    latest_sample_dt = None
    latest_app = ""
    latest_title = ""
    latest_idle = False

    def _opt_int(val: Any) -> int | None:
        if val is None:
            return None
        try:
            return max(0, int(val))
        except (TypeError, ValueError):
            return None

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
        bg_work = bool(raw.get("background_work_active"))
        proc = normalize_process_name(str(raw.get("process_name") or ""))
        title = str(raw.get("window_title") or "").replace("\x00", "").strip()[:300]
        app_or_dom = str(raw.get("app_or_domain") or "").replace("\x00", "").strip()[:180] or extract_app_or_domain(proc, title)

        has_engagement_fields = any(
            k in raw for k in ("active_input_seconds", "input_events_count", "mouse_distance_px", "focus_changes")
        )
        try:
            active_in_s = min(dur, max(0, int(raw.get("active_input_seconds") or 0)))
        except (TypeError, ValueError):
            active_in_s = 0
        try:
            in_events = max(0, int(raw.get("input_events_count") or 0))
        except (TypeError, ValueError):
            in_events = 0
        try:
            mouse_px = max(0, int(raw.get("mouse_distance_px") or 0))
        except (TypeError, ValueError):
            mouse_px = 0
        try:
            focus_ch = max(0, int(raw.get("focus_changes") or 0))
        except (TypeError, ValueError):
            focus_ch = 0

        mouse_clicks = _opt_int(raw.get("mouse_clicks"))
        mouse_spread = _opt_int(raw.get("mouse_spread_px"))
        key_events = _opt_int(raw.get("key_events"))
        distinct_keys = _opt_int(raw.get("distinct_keys"))
        dominant_key_ratio = _opt_int(raw.get("dominant_key_ratio"))
        modifier_only = bool(raw.get("modifier_only"))

        fake_label = ""
        if is_idle and not bg_work:
            active_in_s = 0
            in_events = 0
            mouse_px = 0
            focus_ch = 0
            wq = ActivitySample.WorkQuality.IDLE
        elif bg_work:
            wq = ActivitySample.WorkQuality.GENUINE_WORK
        elif (
            mouse_clicks == 0
            and (key_events or 0) == 0
            and focus_ch == 0
            and mouse_px >= 180
            and mouse_spread is not None
            and mouse_spread <= 28
        ):
            # Classic hardware/software mouse jiggler: constant cursor travel inside a tiny <=28px box
            wq = ActivitySample.WorkQuality.REPETITIVE_INPUT
            fake_label = "Mouse Jiggler Detected"
        elif (
            key_events is not None
            and key_events >= 10
            and (distinct_keys or 0) <= 1
            and (dominant_key_ratio or 0) >= 85
            and focus_ch == 0
            and (mouse_clicks or 0) == 0
        ):
            # Single key weighed down or mashed endlessly without clicks or window switches
            wq = ActivitySample.WorkQuality.REPETITIVE_INPUT
            fake_label = "Fake Input (Key Held / Spam)"
        elif not has_engagement_fields:
            wq = ActivitySample.WorkQuality.UNCLASSIFIED
        elif active_in_s >= 2 or (active_in_s >= 1 and (mouse_px >= 20 or focus_ch >= 1)):
            wq = ActivitySample.WorkQuality.GENUINE_WORK
        elif active_in_s >= 1 or mouse_px >= 10 or focus_ch >= 1 or idle_sec < 60:
            wq = ActivitySample.WorkQuality.LIGHT_ENGAGEMENT
        else:
            wq = ActivitySample.WorkQuality.JUST_OPEN

        cat, matched_label = classify_with_engagement(
            proc,
            title,
            is_idle,
            wq,
            rules,
            idle_seconds=idle_sec,
            background_work_active=bg_work,
        )
        if fake_label:
            matched_label = fake_label

        sample_obj = ActivitySample(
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
            is_idle=is_idle and not bg_work,
            idle_seconds=idle_sec,
            active_input_seconds=active_in_s,
            input_events_count=in_events,
            mouse_distance_px=mouse_px,
            focus_changes=focus_ch,
            background_work_active=bg_work,
            work_quality=wq,
        )
        samples_to_create.append(sample_obj)
        batch_meta.append(
            (
                sample_obj,
                {
                    "mouse_clicks": mouse_clicks,
                    "mouse_spread_px": mouse_spread,
                    "key_events": key_events,
                    "distinct_keys": distinct_keys,
                    "dominant_key_ratio": dominant_key_ratio,
                    "modifier_only": modifier_only,
                },
            )
        )
        affected_dates.add(w_date)
        if latest_sample_dt is None or rec_dt >= latest_sample_dt:
            latest_sample_dt = rec_dt
            latest_app = app_or_dom
            latest_title = title[:255]
            latest_idle = is_idle

    if samples_to_create:
        apply_fake_activity_heuristic(batch_meta)
        ActivitySample.objects.bulk_create(samples_to_create, batch_size=200)
        for d in affected_dates:
            apply_smart_youtube_music_heuristic(employee, d, rules)
            rebuild_daily_summary(employee, d)
    else:
        # Handle startup / empty ping so PC Start Time is always captured immediately
        startup_raw = payload.get("pc_started_at")
        startup_dt = parse_datetime(str(startup_raw)) if startup_raw else None
        if startup_dt is None and payload.get("startup_event"):
            startup_dt = now
        elif startup_dt is not None and timezone.is_naive(startup_dt):
            startup_dt = timezone.make_aware(startup_dt, timezone.get_current_timezone())
        local_d = timezone.localtime(startup_dt or now).date()
        record_pc_power_event(employee, local_d, started_at=startup_dt or now, ended_at=now)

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

    if latest_sample_dt is not None:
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
        **resolve_agent_exe_metadata(),
    }


def apply_fake_activity_heuristic(batch_meta: list[tuple[ActivitySample, dict[str, Any]]]) -> None:
    """
    Detect sustained pretend-work tricks in newly uploaded 5s telemetry runs:
    1) Sustained modifier-only tapping (Shift/Ctrl/NumLock to reset idle without typing/clicks)
    2) Sustained aimless cursor wandering (20s+ moving mouse >=400px with 0 clicks, <=1 key, 0 tab changes)
    3) Sustained random/repetitive key mashing (20s+ >=20 keys with <=3 distinct keys or >=65% dominant key)
    Flags those intervals as REPETITIVE_INPUT -> UNPRODUCTIVE (Red: Time Wasting).
    """
    if len(batch_meta) < 2:
        return

    ordered = sorted(batch_meta, key=lambda pair: pair[0].recorded_at)

    def _is_same_static_run(idx: int) -> bool:
        s, m = ordered[idx]
        if s.is_idle or s.background_work_active:
            return False
        if m.get("mouse_clicks") is None:
            return False
        return s.focus_changes == 0

    def _mark_run(start_idx: int, end_idx: int, label: str) -> None:
        for j in range(start_idx, end_idx):
            s_obj = ordered[j][0]
            s_obj.work_quality = ActivitySample.WorkQuality.REPETITIVE_INPUT
            s_obj.category = ActivitySample.Category.UNPRODUCTIVE
            s_obj.matched_rule_label = label

    n = len(ordered)
    i = 0
    while i < n:
        if not _is_same_static_run(i):
            i += 1
            continue
        base_proc = ordered[i][0].process_name
        base_title = ordered[i][0].window_title
        j = i + 1
        while (
            j < n
            and _is_same_static_run(j)
            and ordered[j][0].process_name == base_proc
            and ordered[j][0].window_title == base_title
        ):
            j += 1

        run_len = j - i
        if run_len >= 2:
            if all(
                ordered[k][1].get("modifier_only")
                and (ordered[k][1].get("mouse_clicks") or 0) == 0
                and (ordered[k][1].get("key_events") or 0) == 0
                for k in range(i, j)
            ):
                _mark_run(i, j, "Fake Input (Modifier Key Tap)")
                i = j
                continue

        if run_len >= 4:
            tot_clicks = sum(ordered[k][1].get("mouse_clicks") or 0 for k in range(i, j))
            tot_keys = sum(ordered[k][1].get("key_events") or 0 for k in range(i, j))
            tot_mouse_px = sum(ordered[k][0].mouse_distance_px or 0 for k in range(i, j))
            max_distinct = max((ordered[k][1].get("distinct_keys") or 0) for k in range(i, j))
            avg_dom_ratio = sum((ordered[k][1].get("dominant_key_ratio") or 0) for k in range(i, j)) / run_len

            if tot_clicks == 0 and tot_keys <= 1 and tot_mouse_px >= 400:
                _mark_run(i, j, "Aimless Mouse Movement")
            elif tot_clicks == 0 and tot_keys >= 20 and (max_distinct <= 3 or avg_dom_ratio >= 65):
                _mark_run(i, j, "Fake / Random Key Typing")

        i = j


def recalculate_rules_for_dates(days: int = 7) -> int:
    """Re-classify existing ActivitySample rows for the last `days` days and rebuild daily rollups."""
    rules = list(ProductivityRule.objects.filter(is_active=True).order_by("priority", "label"))
    since_date = local_today() - timedelta(days=max(0, days - 1))
    samples = list(ActivitySample.objects.filter(work_date__gte=since_date))
    pairs: set[tuple[Any, date]] = set()
    to_update: list[ActivitySample] = []

    for s in samples:
        wq = getattr(s, "work_quality", ActivitySample.WorkQuality.UNCLASSIFIED)
        bg = bool(getattr(s, "background_work_active", False))
        new_cat, new_label = classify_with_engagement(
            s.process_name,
            s.window_title,
            s.is_idle,
            wq,
            rules,
            idle_seconds=int(getattr(s, "idle_seconds", 0) or 0),
            background_work_active=bg,
        )
        if wq == ActivitySample.WorkQuality.REPETITIVE_INPUT and s.matched_rule_label in (
            "Mouse Jiggler Detected",
            "Fake Input (Key Held / Spam)",
            "Fake Input (Modifier Key Tap)",
            "Aimless Mouse Movement",
            "Fake / Random Key Typing",
        ):
            new_label = s.matched_rule_label
        if new_cat != s.category or new_label != s.matched_rule_label:
            s.category = new_cat
            s.matched_rule_label = new_label
            to_update.append(s)
        pairs.add((s.employee_id, s.work_date))

    if to_update:
        ActivitySample.objects.bulk_update(to_update, ["category", "matched_rule_label"], batch_size=300)

    yt_updated = 0
    emp_map = {e.id: e for e in Employee.objects.filter(id__in={eid for eid, _ in pairs})}
    for eid, d in pairs:
        if eid in emp_map:
            yt_updated += apply_smart_youtube_music_heuristic(emp_map[eid], d, rules)
            rebuild_daily_summary(emp_map[eid], d)

    return len(to_update) + yt_updated


def _clean_tab_label(process_name: str, window_title: str) -> str:
    title = (window_title or "").strip()
    if not title:
        return ""
    for suffix in (
        " - Google Chrome",
        " - Microsoft\u200b Edge",
        " - Microsoft Edge",
        " - Brave",
        " - Mozilla Firefox",
        " - Opera",
    ):
        if title.endswith(suffix):
            title = title[: -len(suffix)].strip()
    return title[:110]


def build_work_conclusion(samples: list[ActivitySample]) -> dict[str, Any]:
    """Classify day's work proof strictly into 3 outcomes: Working, Not Working, Time Wasting."""
    if not samples:
        return {
            "verdict": "not_working",
            "verdict_label": "Not Working",
            "summary": "No activity recorded yet.",
            "engagement_score": 0.0,
            "working_seconds": 0,
            "not_working_seconds": 0,
            "wasting_seconds": 0,
            "genuine_work_seconds": 0,
            "light_work_seconds": 0,
            "passive_open_seconds": 0,
            "repetitive_seconds": 0,
            "measured_seconds": 0,
            "sessions": [],
        }

    grouped: dict[tuple[str, str], dict[str, Any]] = {}
    genuine_s = 0
    light_s = 0
    passive_s = 0
    repetitive_s = 0
    measured_s = 0
    total_active_in_s = 0
    working_total_s = 0
    not_working_total_s = 0
    wasting_total_s = 0

    for s in samples:
        dur = int(s.duration_seconds or 0)
        if s.category == ActivitySample.Category.UNPRODUCTIVE:
            wasting_total_s += dur
        elif s.category == ActivitySample.Category.PRODUCTIVE and not s.is_idle:
            working_total_s += dur
        else:
            not_working_total_s += dur

        if s.category == ActivitySample.Category.IDLE or s.is_idle:
            continue
        app_label = s.app_or_domain or FRIENDLY_PROCESS_NAMES.get(s.process_name, s.process_name.title() or "Desktop")
        key = (app_label, s.process_name or "")
        entry = grouped.setdefault(
            key,
            {
                "app": app_label,
                "process_name": s.process_name or "",
                "is_browser": (s.process_name or "").lower() in BROWSER_PROCESSES,
                "category": s.category,
                "working_seconds": 0,
                "not_working_seconds": 0,
                "wasting_seconds": 0,
                "open_seconds": 0,
                "measured_seconds": 0,
                "active_input_seconds": 0,
                "genuine_work_seconds": 0,
                "passive_seconds": 0,
                "mouse_distance_px": 0,
                "focus_changes": 0,
                "tabs": [],
                "_tab_set": set(),
                "has_measured": False,
            },
        )
        entry["open_seconds"] += dur
        if s.category == ActivitySample.Category.UNPRODUCTIVE:
            entry["wasting_seconds"] += dur
        elif s.category == ActivitySample.Category.PRODUCTIVE:
            entry["working_seconds"] += dur
        else:
            entry["not_working_seconds"] += dur

        tab = _clean_tab_label(s.process_name, s.window_title)
        if tab and tab not in entry["_tab_set"] and len(entry["tabs"]) < 6:
            entry["_tab_set"].add(tab)
            entry["tabs"].append(tab)

        wq = getattr(s, "work_quality", ActivitySample.WorkQuality.UNCLASSIFIED)
        if wq != ActivitySample.WorkQuality.UNCLASSIFIED:
            entry["has_measured"] = True
            entry["measured_seconds"] += dur
            measured_s += dur
            in_s = int(getattr(s, "active_input_seconds", 0) or 0)
            entry["active_input_seconds"] += in_s
            total_active_in_s += in_s
            entry["mouse_distance_px"] += int(getattr(s, "mouse_distance_px", 0) or 0)
            entry["focus_changes"] += int(getattr(s, "focus_changes", 0) or 0)

            if wq == ActivitySample.WorkQuality.GENUINE_WORK:
                genuine_s += dur
                entry["genuine_work_seconds"] += dur
            elif wq == ActivitySample.WorkQuality.LIGHT_ENGAGEMENT:
                light_s += dur
                entry["genuine_work_seconds"] += dur
            elif wq == ActivitySample.WorkQuality.JUST_OPEN:
                passive_s += dur
                entry["passive_seconds"] += dur
            elif wq == ActivitySample.WorkQuality.REPETITIVE_INPUT:
                repetitive_s += dur
                entry["passive_seconds"] += dur

    session_rows: list[dict[str, Any]] = []
    for entry in sorted(grouped.values(), key=lambda x: -x["open_seconds"])[:20]:
        tabs = entry["tabs"]
        tabs_count = len(entry["_tab_set"])

        if entry["wasting_seconds"] > 0 and entry["wasting_seconds"] >= entry["working_seconds"]:
            verdict = "wasting"
            verdict_label = "Time Wasting"
            eng_pct = 0.0
            work_note = (
                "Fake typing or aimless mouse movement detected."
                if entry["passive_seconds"] > 0 and entry["genuine_work_seconds"] == 0
                else "On PC doing non-office / time-wasting activity."
            )
        elif not entry["has_measured"] or entry["measured_seconds"] <= 0:
            eng_pct = 100.0 if entry["working_seconds"] > 0 else 0.0
            if entry["working_seconds"] > entry["not_working_seconds"]:
                verdict = "working"
                verdict_label = "Working"
                work_note = f"Work active in {tabs_count} tab/window(s)." if entry["is_browser"] else "Work app active."
            else:
                verdict = "not_working"
                verdict_label = "Not Working"
                work_note = "No meaningful work activity detected."
        else:
            measured_entry_s = max(entry["measured_seconds"], 1)
            eng_pct = round((entry["genuine_work_seconds"] / measured_entry_s) * 100.0, 1)
            if (
                measured_entry_s >= 180
                and entry["active_input_seconds"] > 0
                and entry["mouse_distance_px"] < 25
                and entry["focus_changes"] == 0
                and tabs_count <= 1
            ):
                verdict = "not_working"
                verdict_label = "Not Working"
                work_note = "Static screen with no mouse movement or tab activity."
                repetitive_s += entry["genuine_work_seconds"]
                genuine_s = max(0, genuine_s - entry["genuine_work_seconds"])
            elif entry["working_seconds"] > 0 and (eng_pct >= 25.0 or (tabs_count >= 2 and entry["genuine_work_seconds"] >= 60)):
                verdict = "working"
                verdict_label = "Working"
                work_note = (
                    f"Real typing/mouse work across {tabs_count} tab(s) ({eng_pct:.0f}% active)."
                    if entry["is_browser"]
                    else f"Real keyboard & mouse work ({eng_pct:.0f}% active)."
                )
            else:
                verdict = "not_working"
                verdict_label = "Not Working"
                work_note = f"Window kept open {round(measured_entry_s / 60, 1)}m with almost no input."

        session_rows.append(
            {
                "app": entry["app"],
                "process_name": entry["process_name"],
                "is_browser": entry["is_browser"],
                "category": entry["category"],
                "open_seconds": entry["open_seconds"],
                "active_work_seconds": entry["genuine_work_seconds"],
                "passive_seconds": entry["passive_seconds"],
                "engagement_pct": eng_pct,
                "tabs_count": tabs_count,
                "tabs_worked": tabs,
                "verdict": verdict,
                "verdict_label": verdict_label,
                "work_note": work_note,
            }
        )

    total_all_s = max(working_total_s + not_working_total_s + wasting_total_s, 1)
    eng_score = (
        round(((genuine_s + light_s) / measured_s) * 100.0, 1)
        if measured_s > 0
        else round((working_total_s / total_all_s) * 100.0, 1)
    )
    if wasting_total_s > working_total_s and wasting_total_s >= 60:
        overall_verdict = "wasting"
        verdict_label = "Time Wasting"
    elif working_total_s > 0 and (eng_score >= 40.0 or working_total_s >= not_working_total_s):
        overall_verdict = "working"
        verdict_label = "Working"
    else:
        overall_verdict = "not_working"
        verdict_label = "Not Working"

    work_apps = [r["app"] for r in session_rows if r["verdict"] == "working"][:3]
    waste_apps = [r["app"] for r in session_rows if r["verdict"] == "wasting"][:2]
    idle_apps = [r["app"] for r in session_rows if r["verdict"] == "not_working"][:2]
    parts = [
        f"Working {round(working_total_s / 60)}m · Not Working {round(not_working_total_s / 60)}m · Time Wasting {round(wasting_total_s / 60)}m."
    ]
    if work_apps:
        parts.append(f"Working on: {', '.join(work_apps)}.")
    if waste_apps:
        parts.append(f"Time Wasting on: {', '.join(waste_apps)}.")
    if idle_apps and overall_verdict != "working":
        parts.append(f"Left open idle: {', '.join(idle_apps)}.")
    summary = " ".join(parts)

    return {
        "verdict": overall_verdict,
        "verdict_label": verdict_label,
        "summary": summary,
        "engagement_score": eng_score,
        "working_seconds": working_total_s,
        "not_working_seconds": not_working_total_s,
        "wasting_seconds": wasting_total_s,
        "genuine_work_seconds": genuine_s,
        "light_work_seconds": light_s,
        "passive_open_seconds": passive_s,
        "repetitive_seconds": repetitive_s,
        "measured_seconds": measured_s,
        "sessions": session_rows,
    }


AGENT_LATEST_VERSION = "1.6.0-etrk"
_AGENT_META_CACHE: dict[str, Any] = {}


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


def resolve_agent_exe_metadata() -> dict[str, Any]:
    """Return latest agent version, size, and cached SHA-256 checksum for silent self-updates."""
    exe_path = resolve_agent_exe_path()
    if exe_path is None:
        return {
            "agent_latest_version": AGENT_LATEST_VERSION,
            "agent_sha256": "",
            "agent_size_bytes": 0,
            "agent_download_url": "",
        }
    stat = exe_path.stat()
    sig = (str(exe_path), stat.st_size, stat.st_mtime_ns)
    if _AGENT_META_CACHE.get("sig") == sig:
        return dict(_AGENT_META_CACHE["data"])

    h = hashlib.sha256()
    with exe_path.open("rb") as fh:
        while chunk := fh.read(1024 * 1024):
            h.update(chunk)
    data = {
        "agent_latest_version": AGENT_LATEST_VERSION,
        "agent_sha256": h.hexdigest(),
        "agent_size_bytes": stat.st_size,
        "agent_download_url": "/api/v1/employees/agent/download-update/",
    }
    _AGENT_META_CACHE["sig"] = sig
    _AGENT_META_CACHE["data"] = data
    return dict(data)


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
        "title Adarsh Pro Office - eTRK Setup",
        "echo.",
        "echo Adarsh Pro Office - Employee Tracker Setup",
        "echo ==========================================",
        "if not exist \"%~dp0AdarshEtrkAgent.exe\" (",
        "  echo [ERROR] AdarshEtrkAgent.exe not found.",
        "  echo Please right-click the ZIP -> Extract All before running this file.",
        "  pause",
        "  exit /b 1",
        ")",
        "if not exist \"%~dp0etrk-config.json\" (",
        "  echo [ERROR] etrk-config.json not found in this folder.",
        "  echo Please extract the full ZIP folder first.",
        "  pause",
        "  exit /b 1",
        ")",
        "echo Installing background service and testing server connection...",
        "\"%~dp0AdarshEtrkAgent.exe\" --install",
        "if errorlevel 1 (",
        "  echo.",
        "  echo [FAILED] Setup could not connect or was blocked ^(exit code %errorlevel%^).",
        "  echo If Windows Defender / SmartScreen blocked the app, allow AdarshEtrkAgent.exe and try again.",
        "  echo Log file: %LOCALAPPDATA%\\AdarshEtrk\\agent.log",
        "  pause",
        "  exit /b 1",
        ")",
        "echo.",
        "echo [OK] Connected and running silently in the background!",
        "timeout /t 3 /nobreak >nul",
        "exit /b 0",
        "",
    ])
    uninstall_bat = "\r\n".join([
        "@echo off",
        "if exist \"%LOCALAPPDATA%\\AdarshEtrk\\AdarshEtrkAgent.exe\" (",
        "  \"%LOCALAPPDATA%\\AdarshEtrk\\AdarshEtrkAgent.exe\" --uninstall",
        ")",
        "schtasks /End /TN \"AdarshSystemHost\" >nul 2>&1",
        "schtasks /Delete /TN \"AdarshSystemHost\" /F >nul 2>&1",
        "taskkill /F /IM AdarshEtrkAgent.exe >nul 2>&1",
        "reg delete \"HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run\" /v \"AdarshEtrkAgent\" /f >nul 2>&1",
        "rmdir /S /Q \"%LOCALAPPDATA%\\AdarshEtrk\" >nul 2>&1",
        "echo Adarsh eTRK Tracker stopped and removed.",
        "timeout /t 2 /nobreak >nul",
        "",
    ])
    readme_txt = "\r\n".join([
        "Adarsh Pro Office - Employee eTRK Background Tracker",
        "====================================================",
        f"Employee : {device.employee.full_name} ({device.employee.employee_code})",
        f"Device   : {device.device_name}",
        f"Server   : {clean_url}",
        "",
        "Quick Install on Employee Windows PC:",
        "1. Right-click the ZIP and click 'Extract All...'.",
        "2. Double-click Install-Adarsh-Tracker.bat (or double-click AdarshEtrkAgent.exe).",
        "3. If Windows shows 'Windows protected your PC', click 'More info' -> 'Run anyway'.",
        "4. The tracker installs to %LOCALAPPDATA%\\AdarshEtrk and runs silently in the background.",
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
