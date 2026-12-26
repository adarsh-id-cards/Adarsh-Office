"""Models for Employee directory, eTRK Windows devices, productivity rules, and activity rollups."""
from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
from datetime import datetime, time
from decimal import Decimal

from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import models

from apps.common.models import ArchivableModel, TimeStampedUUIDModel
from apps.common.utils import collapse_whitespace, local_today, normalize_lookup_text


def hash_device_token(raw_token: str) -> str:
    """Hash an eTRK device bearer token with SHA-256 for safe DB storage."""
    return hashlib.sha256((raw_token or "").encode("utf-8")).hexdigest()


def generate_device_token() -> tuple[str, str, str]:
    """Generate a new (raw_token, token_prefix, token_hash) tuple."""
    raw_token = f"etrk_{secrets.token_urlsafe(32)}"
    return raw_token, raw_token[:12], hash_device_token(raw_token)


def _derive_token_cipher_key(salt: bytes) -> bytes:
    secret = (settings.SECRET_KEY or "pro-office-etrk-fallback").encode("utf-8")
    return hashlib.sha256(b"etrk-device-token:" + secret + b":" + salt).digest()


def encrypt_device_token(raw_token: str) -> str:
    """Encrypt a device token using SECRET_KEY so installer bundles can reuse valid tokens."""
    data = (raw_token or "").encode("utf-8")
    if not data:
        return ""
    nonce = secrets.token_bytes(16)
    digest = hashlib.sha256(_derive_token_cipher_key(nonce) + data).digest()[:8]
    # Expand keystream via chained SHA-256 blocks
    keystream = bytearray()
    counter = 0
    base_key = _derive_token_cipher_key(nonce)
    while len(keystream) < len(data):
        keystream.extend(hashlib.sha256(base_key + counter.to_bytes(4, "big")).digest())
        counter += 1
    cipher = bytes(b ^ k for b, k in zip(data, keystream))
    mac = hmac.new(base_key, digest + cipher, hashlib.sha256).digest()[:16]
    return base64.urlsafe_b64encode(nonce + mac + cipher).decode("ascii")


def decrypt_device_token(encoded: str) -> str:
    """Decrypt a stored encrypted device token, returning empty string if invalid."""
    if not encoded:
        return ""
    try:
        blob = base64.urlsafe_b64decode(encoded.encode("ascii"))
        if len(blob) < 33:
            return ""
        nonce = blob[:16]
        mac = blob[16:32]
        cipher = blob[32:]
        base_key = _derive_token_cipher_key(nonce)
        keystream = bytearray()
        counter = 0
        while len(keystream) < len(cipher):
            keystream.extend(hashlib.sha256(base_key + counter.to_bytes(4, "big")).digest())
            counter += 1
        plain = bytes(b ^ k for b, k in zip(cipher, keystream))
        digest = hashlib.sha256(base_key + plain).digest()[:8]
        expected_mac = hmac.new(base_key, digest + cipher, hashlib.sha256).digest()[:16]
        if not hmac.compare_digest(mac, expected_mac):
            return ""
        return plain.decode("utf-8")
    except Exception:
        return ""


class Employee(TimeStampedUUIDModel, ArchivableModel):
    """Office employee tracked by eTRK Windows background agents."""

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="employee_profile",
        help_text="Optional linked Pro Office user account.",
    )
    employee_code = models.CharField(
        max_length=40,
        unique=True,
        db_index=True,
        help_text="Unique employee identifier (e.g. EMP-001).",
    )
    full_name = models.CharField(
        max_length=150,
        db_index=True,
    )
    normalized_name = models.CharField(
        max_length=150,
        db_index=True,
        editable=False,
    )
    department = models.CharField(
        max_length=80,
        blank=True,
        default="Operations",
        db_index=True,
    )
    designation = models.CharField(
        max_length=100,
        blank=True,
        default="Office Staff",
    )
    email = models.EmailField(blank=True, default="")
    phone = models.CharField(max_length=40, blank=True, default="")
    work_shift_hours = models.DecimalField(
        max_digits=4,
        decimal_places=2,
        default=Decimal("8.00"),
        help_text="Expected daily productive target hours.",
    )
    track_only_shift_hours = models.BooleanField(
        default=False,
        help_text="When enabled, only capture & track employee activity between shift_start_time and shift_end_time.",
    )
    shift_start_time = models.TimeField(
        default=time(10, 0),
        help_text="Daily tracking start time (local time).",
    )
    shift_end_time = models.TimeField(
        default=time(19, 0),
        help_text="Daily tracking end time (local time).",
    )
    idle_threshold_seconds = models.PositiveIntegerField(
        default=300,
        help_text="Seconds without keyboard/mouse input before marking time as idle (default 300s / 5m).",
    )
    is_active = models.BooleanField(default=True, db_index=True)
    notes = models.TextField(blank=True, default="")
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="created_employees",
    )

    class Meta:
        db_table = "pro_office_employees"
        ordering = ["full_name", "employee_code"]
        constraints = [
            models.CheckConstraint(
                condition=~models.Q(normalized_name=""),
                name="ck_employee_normalized_name_non_empty",
            ),
        ]
        verbose_name = "Employee"
        verbose_name_plural = "Employees"

    def __str__(self) -> str:
        return f"{self.full_name} ({self.employee_code})"

    def is_within_tracking_window(self, local_dt: datetime) -> bool:
        """Return True if employee tracking is allowed at the given local datetime."""
        if not self.track_only_shift_hours:
            return True
        start = self.shift_start_time or time(10, 0)
        end = self.shift_end_time or time(19, 0)
        cur = local_dt.time().replace(tzinfo=None)
        if start <= end:
            return start <= cur <= end
        # Support overnight shift window (e.g. 22:00 -> 06:00)
        return cur >= start or cur <= end

    def clean(self) -> None:
        super().clean()
        self.full_name = collapse_whitespace(self.full_name)
        self.normalized_name = normalize_lookup_text(self.full_name)
        self.employee_code = collapse_whitespace(self.employee_code).upper()
        self.department = collapse_whitespace(self.department or "Operations")
        self.designation = collapse_whitespace(self.designation or "Office Staff")
        if not self.normalized_name:
            raise ValidationError({"full_name": "Employee full name is required."})
        if not self.employee_code:
            raise ValidationError({"employee_code": "Employee code is required."})

    def save(self, *args, **kwargs):
        self.full_name = collapse_whitespace(self.full_name)
        self.normalized_name = normalize_lookup_text(self.full_name)
        self.employee_code = collapse_whitespace(self.employee_code).upper()
        self.department = collapse_whitespace(self.department or "Operations")
        self.designation = collapse_whitespace(self.designation or "Office Staff")
        super().save(*args, **kwargs)


class EmployeeDevice(TimeStampedUUIDModel):
    """Registered Windows PC / laptop running the Adarsh eTRK background agent."""

    class LiveStatus(models.TextChoices):
        ACTIVE = "active", "Active"
        IDLE = "idle", "Idle"
        OFF_SHIFT = "off_shift", "Off Shift"
        OFFLINE = "offline", "Offline"

    class WorkQuality(models.TextChoices):
        GENUINE_WORK = "genuine_work", "Real Work"
        LIGHT_ENGAGEMENT = "light_engagement", "Light Activity"
        JUST_OPEN = "just_open", "Just Left Open"
        REPETITIVE_INPUT = "repetitive_input", "Repetitive Input"
        IDLE = "idle", "Idle"
        UNCLASSIFIED = "unclassified", "Legacy"

    employee = models.ForeignKey(
        Employee,
        on_delete=models.CASCADE,
        related_name="devices",
    )
    device_name = models.CharField(max_length=120)
    machine_guid = models.CharField(max_length=120, blank=True, default="")
    os_version = models.CharField(max_length=120, blank=True, default="")
    agent_version = models.CharField(max_length=40, blank=True, default="")
    token_hash = models.CharField(max_length=64, unique=True, db_index=True)
    token_prefix = models.CharField(max_length=24, blank=True, default="")
    encrypted_token = models.TextField(blank=True, default="")
    is_active = models.BooleanField(default=True, db_index=True)
    last_seen_at = models.DateTimeField(null=True, blank=True, db_index=True)
    last_ip = models.GenericIPAddressField(null=True, blank=True)
    current_app = models.CharField(max_length=150, blank=True, default="")
    current_window_title = models.CharField(max_length=255, blank=True, default="")
    current_status = models.CharField(
        max_length=16,
        choices=LiveStatus.choices,
        default=LiveStatus.OFFLINE,
    )
    installed_software = models.JSONField(default=list, blank=True)

    class Meta:
        db_table = "pro_office_employee_devices"
        ordering = ["-last_seen_at", "device_name"]
        verbose_name = "Employee Device"
        verbose_name_plural = "Employee Devices"

    def __str__(self) -> str:
        return f"{self.device_name} ({self.employee.full_name})"


class ProductivityRule(TimeStampedUUIDModel):
    """eTRK classification rule matching active process names or window titles."""

    class Category(models.TextChoices):
        PRODUCTIVE = "productive", "Working"
        NEUTRAL = "neutral", "Not Working"
        UNPRODUCTIVE = "unproductive", "Time Wasting"

    class MatchField(models.TextChoices):
        BOTH = "both", "App Name or Window Title"
        PROCESS_NAME = "process_name", "App / Process Name"
        WINDOW_TITLE = "window_title", "Window / Tab Title"

    label = models.CharField(max_length=100)
    pattern = models.CharField(
        max_length=150,
        db_index=True,
        help_text="Case-insensitive substring to match (e.g. 'coreldrw', 'propanel', 'youtube').",
    )
    match_field = models.CharField(
        max_length=24,
        choices=MatchField.choices,
        default=MatchField.BOTH,
    )
    category = models.CharField(
        max_length=20,
        choices=Category.choices,
        default=Category.PRODUCTIVE,
        db_index=True,
    )
    priority = models.PositiveIntegerField(
        default=100,
        help_text="Lower number wins first when multiple rules match.",
    )
    is_active = models.BooleanField(default=True, db_index=True)

    class Meta:
        db_table = "pro_office_productivity_rules"
        ordering = ["priority", "label"]
        verbose_name = "Productivity Rule"
        verbose_name_plural = "Productivity Rules"

    def __str__(self) -> str:
        return f"{self.label} ({self.pattern} -> {self.category})"


class ActivitySample(TimeStampedUUIDModel):
    """Granular active-window / idle telemetry interval reported by the eTRK desktop agent."""

    class Category(models.TextChoices):
        PRODUCTIVE = "productive", "Working"
        NEUTRAL = "neutral", "Not Working"
        UNPRODUCTIVE = "unproductive", "Time Wasting"
        IDLE = "idle", "Not Working"

    class WorkQuality(models.TextChoices):
        GENUINE_WORK = "genuine_work", "Real Work"
        LIGHT_ENGAGEMENT = "light_engagement", "Light Activity"
        JUST_OPEN = "just_open", "Just Left Open"
        REPETITIVE_INPUT = "repetitive_input", "Repetitive Input"
        IDLE = "idle", "Idle"
        UNCLASSIFIED = "unclassified", "Legacy"

    employee = models.ForeignKey(
        Employee,
        on_delete=models.CASCADE,
        related_name="activity_samples",
    )
    device = models.ForeignKey(
        EmployeeDevice,
        on_delete=models.CASCADE,
        related_name="activity_samples",
    )
    recorded_at = models.DateTimeField(db_index=True)
    work_date = models.DateField(default=local_today, db_index=True)
    duration_seconds = models.PositiveIntegerField(default=5)
    process_name = models.CharField(max_length=150, blank=True, default="", db_index=True)
    window_title = models.CharField(max_length=300, blank=True, default="")
    app_or_domain = models.CharField(max_length=180, blank=True, default="", db_index=True)
    category = models.CharField(
        max_length=20,
        choices=Category.choices,
        default=Category.NEUTRAL,
        db_index=True,
    )
    matched_rule_label = models.CharField(max_length=100, blank=True, default="")
    is_idle = models.BooleanField(default=False, db_index=True)
    idle_seconds = models.PositiveIntegerField(default=0)
    active_input_seconds = models.PositiveIntegerField(default=0)
    input_events_count = models.PositiveIntegerField(default=0)
    mouse_distance_px = models.PositiveIntegerField(default=0)
    focus_changes = models.PositiveIntegerField(default=0)
    background_work_active = models.BooleanField(default=False)
    work_quality = models.CharField(
        max_length=24,
        choices=WorkQuality.choices,
        default=WorkQuality.UNCLASSIFIED,
        db_index=True,
    )

    class Meta:
        db_table = "pro_office_employee_activity_samples"
        ordering = ["-recorded_at"]
        indexes = [
            models.Index(fields=["employee", "work_date", "-recorded_at"], name="idx_emp_act_emp_date_rec"),
            models.Index(fields=["work_date", "category"], name="idx_emp_act_date_cat"),
        ]
        verbose_name = "Activity Sample"
        verbose_name_plural = "Activity Samples"


class EmployeeDailySummary(TimeStampedUUIDModel):
    """Pre-aggregated daily productivity rollup per employee for fast team reporting."""

    class WorkQuality(models.TextChoices):
        GENUINE_WORK = "genuine_work", "Real Work"
        LIGHT_ENGAGEMENT = "light_engagement", "Light Activity"
        JUST_OPEN = "just_open", "Just Left Open"
        REPETITIVE_INPUT = "repetitive_input", "Repetitive Input"
        IDLE = "idle", "Idle"
        UNCLASSIFIED = "unclassified", "Legacy"

    employee = models.ForeignKey(
        Employee,
        on_delete=models.CASCADE,
        related_name="daily_summaries",
    )
    work_date = models.DateField(db_index=True)
    productive_seconds = models.PositiveIntegerField(default=0)
    neutral_seconds = models.PositiveIntegerField(default=0)
    unproductive_seconds = models.PositiveIntegerField(default=0)
    idle_seconds = models.PositiveIntegerField(default=0)
    total_active_seconds = models.PositiveIntegerField(default=0)
    total_tracked_seconds = models.PositiveIntegerField(default=0)
    productivity_score = models.FloatField(default=0.0)
    first_seen_at = models.DateTimeField(null=True, blank=True)
    last_seen_at = models.DateTimeField(null=True, blank=True)
    pc_started_at = models.DateTimeField(null=True, blank=True)
    pc_ended_at = models.DateTimeField(null=True, blank=True)
    top_apps = models.JSONField(default=list, blank=True)

    class Meta:
        db_table = "pro_office_employee_daily_summaries"
        ordering = ["-work_date", "employee__full_name"]
        constraints = [
            models.UniqueConstraint(
                fields=["employee", "work_date"],
                name="uq_employee_daily_summary_date",
            ),
        ]
        verbose_name = "Employee Daily Summary"
        verbose_name_plural = "Employee Daily Summaries"
