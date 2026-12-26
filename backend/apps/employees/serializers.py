"""Serializers for Employee directory, eTRK devices, productivity rules, and reports."""
from __future__ import annotations

from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework import serializers

from .models import (
    ActivitySample,
    Employee,
    EmployeeDailySummary,
    EmployeeDevice,
    ProductivityRule,
)

User = get_user_model()


DEVICE_OFFLINE_STALE_SECONDS = 75


class EmployeeDeviceSerializer(serializers.ModelSerializer):
    live_status = serializers.SerializerMethodField()

    class Meta:
        model = EmployeeDevice
        fields = [
            "id",
            "device_name",
            "machine_guid",
            "os_version",
            "agent_version",
            "token_prefix",
            "is_active",
            "last_seen_at",
            "last_ip",
            "current_app",
            "current_window_title",
            "current_status",
            "live_status",
            "installed_software",
            "created_at",
        ]
        read_only_fields = fields

    def get_live_status(self, obj: EmployeeDevice) -> str:
        if not obj.is_active or not obj.last_seen_at:
            return EmployeeDevice.LiveStatus.OFFLINE
        if obj.current_status == EmployeeDevice.LiveStatus.OFFLINE:
            return EmployeeDevice.LiveStatus.OFFLINE
        age_s = (timezone.now() - obj.last_seen_at).total_seconds()
        if age_s > DEVICE_OFFLINE_STALE_SECONDS:
            return EmployeeDevice.LiveStatus.OFFLINE
        return obj.current_status or EmployeeDevice.LiveStatus.ACTIVE


class EmployeeSerializer(serializers.ModelSerializer):
    user_username = serializers.CharField(source="user.username", read_only=True, default=None)
    shift_start_time = serializers.TimeField(format="%H:%M", read_only=True)
    shift_end_time = serializers.TimeField(format="%H:%M", read_only=True)
    devices_count = serializers.SerializerMethodField()
    live_status = serializers.SerializerMethodField()
    current_app = serializers.SerializerMethodField()
    current_window_title = serializers.SerializerMethodField()
    last_seen_at = serializers.SerializerMethodField()
    today_summary = serializers.SerializerMethodField()

    class Meta:
        model = Employee
        fields = [
            "id",
            "user",
            "user_username",
            "employee_code",
            "full_name",
            "department",
            "designation",
            "email",
            "phone",
            "work_shift_hours",
            "track_only_shift_hours",
            "shift_start_time",
            "shift_end_time",
            "idle_threshold_seconds",
            "is_active",
            "is_archived",
            "notes",
            "devices_count",
            "live_status",
            "current_app",
            "current_window_title",
            "last_seen_at",
            "today_summary",
            "created_at",
            "updated_at",
        ]
        read_only_fields = [
            "id",
            "user_username",
            "devices_count",
            "live_status",
            "current_app",
            "current_window_title",
            "last_seen_at",
            "today_summary",
            "created_at",
            "updated_at",
        ]

    def _active_device(self, obj: Employee) -> EmployeeDevice | None:
        cached = getattr(obj, "_prefetched_active_devices", None)
        if cached is not None:
            devs = cached
        else:
            devs = list(obj.devices.filter(is_active=True).order_by("-last_seen_at"))
        return devs[0] if devs else None

    def get_devices_count(self, obj: Employee) -> int:
        cached = getattr(obj, "_prefetched_active_devices", None)
        if cached is not None:
            return len(cached)
        return obj.devices.filter(is_active=True).count()

    def get_live_status(self, obj: Employee) -> str:
        dev = self._active_device(obj)
        if not dev or not dev.last_seen_at:
            return EmployeeDevice.LiveStatus.OFFLINE
        if dev.current_status == EmployeeDevice.LiveStatus.OFFLINE:
            return EmployeeDevice.LiveStatus.OFFLINE
        if (timezone.now() - dev.last_seen_at).total_seconds() > DEVICE_OFFLINE_STALE_SECONDS:
            return EmployeeDevice.LiveStatus.OFFLINE
        return dev.current_status or EmployeeDevice.LiveStatus.ACTIVE

    def get_current_app(self, obj: Employee) -> str:
        if self.get_live_status(obj) == EmployeeDevice.LiveStatus.OFFLINE:
            return ""
        dev = self._active_device(obj)
        return dev.current_app if dev else ""

    def get_current_window_title(self, obj: Employee) -> str:
        if self.get_live_status(obj) == EmployeeDevice.LiveStatus.OFFLINE:
            return ""
        dev = self._active_device(obj)
        return dev.current_window_title if dev else ""

    def get_last_seen_at(self, obj: Employee) -> str | None:
        dev = self._active_device(obj)
        return dev.last_seen_at.isoformat() if dev and dev.last_seen_at else None

    def get_today_summary(self, obj: Employee) -> dict:
        summary_map: dict = self.context.get("summary_by_employee") or {}
        summary: EmployeeDailySummary | None = summary_map.get(obj.id)
        if summary is None:
            return {
                "productive_seconds": 0,
                "neutral_seconds": 0,
                "unproductive_seconds": 0,
                "idle_seconds": 0,
                "working_seconds": 0,
                "not_working_seconds": 0,
                "wasting_seconds": 0,
                "total_active_seconds": 0,
                "total_tracked_seconds": 0,
                "productive_hours": 0.0,
                "working_hours": 0.0,
                "not_working_hours": 0.0,
                "wasting_hours": 0.0,
                "total_hours": 0.0,
                "productivity_score": 0.0,
                "first_seen_at": None,
                "last_seen_at": None,
                "pc_started_at": None,
                "pc_ended_at": None,
            }
        not_working_s = summary.neutral_seconds + summary.idle_seconds
        pc_start = summary.pc_started_at or summary.first_seen_at
        pc_end = summary.pc_ended_at or summary.last_seen_at
        return {
            "productive_seconds": summary.productive_seconds,
            "neutral_seconds": summary.neutral_seconds,
            "unproductive_seconds": summary.unproductive_seconds,
            "idle_seconds": summary.idle_seconds,
            "working_seconds": summary.productive_seconds,
            "not_working_seconds": not_working_s,
            "wasting_seconds": summary.unproductive_seconds,
            "total_active_seconds": summary.total_active_seconds,
            "total_tracked_seconds": summary.total_tracked_seconds,
            "productive_hours": round(summary.productive_seconds / 3600.0, 2),
            "working_hours": round(summary.productive_seconds / 3600.0, 2),
            "not_working_hours": round(not_working_s / 3600.0, 2),
            "wasting_hours": round(summary.unproductive_seconds / 3600.0, 2),
            "total_hours": round(summary.total_tracked_seconds / 3600.0, 2),
            "productivity_score": round(float(summary.productivity_score or 0.0), 1),
            "first_seen_at": summary.first_seen_at.isoformat() if summary.first_seen_at else None,
            "last_seen_at": summary.last_seen_at.isoformat() if summary.last_seen_at else None,
            "pc_started_at": pc_start.isoformat() if pc_start else None,
            "pc_ended_at": pc_end.isoformat() if pc_end else None,
        }


class EmployeeWriteSerializer(serializers.ModelSerializer):
    user = serializers.PrimaryKeyRelatedField(
        queryset=User.objects.all(),
        required=False,
        allow_null=True,
    )
    employee_code = serializers.CharField(max_length=40, required=False, allow_blank=True)
    shift_start_time = serializers.TimeField(format="%H:%M", input_formats=["%H:%M", "%H:%M:%S"], required=False)
    shift_end_time = serializers.TimeField(format="%H:%M", input_formats=["%H:%M", "%H:%M:%S"], required=False)

    class Meta:
        model = Employee
        fields = [
            "user",
            "employee_code",
            "full_name",
            "department",
            "designation",
            "email",
            "phone",
            "work_shift_hours",
            "track_only_shift_hours",
            "shift_start_time",
            "shift_end_time",
            "idle_threshold_seconds",
            "is_active",
            "is_archived",
            "notes",
        ]

    def validate_user(self, val):
        if val is None:
            return None
        qs = Employee.objects.filter(user=val)
        if self.instance is not None:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError("This Pro Office user is already linked to another employee profile.")
        return val

    def validate(self, attrs: dict) -> dict:
        if self.instance is None and not (attrs.get("employee_code") or "").strip():
            # Auto-generate next sequential EMP-XXX code
            count = Employee.objects.count() + 1
            while Employee.objects.filter(employee_code=f"EMP-{count:03d}").exists():
                count += 1
            attrs["employee_code"] = f"EMP-{count:03d}"
        return attrs


class ProductivityRuleSerializer(serializers.ModelSerializer):
    class Meta:
        model = ProductivityRule
        fields = [
            "id",
            "label",
            "pattern",
            "match_field",
            "category",
            "priority",
            "is_active",
            "created_at",
            "updated_at",
        ]
        read_only_fields = ["id", "created_at", "updated_at"]


class ActivitySampleSerializer(serializers.ModelSerializer):
    device_name = serializers.CharField(source="device.device_name", read_only=True)

    class Meta:
        model = ActivitySample
        fields = [
            "id",
            "recorded_at",
            "work_date",
            "duration_seconds",
            "process_name",
            "window_title",
            "app_or_domain",
            "category",
            "matched_rule_label",
            "is_idle",
            "idle_seconds",
            "active_input_seconds",
            "input_events_count",
            "mouse_distance_px",
            "focus_changes",
            "work_quality",
            "device_name",
        ]
        read_only_fields = fields
