import * as React from "react";
import { createPortal } from "react-dom";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  AppWindow,
  ArrowLeft,
  CalendarDays,
  CalendarRange,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  Laptop,
  MonitorCheck,
  Plus,
  RotateCw,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useUiShellStore } from "@/hooks/useToastStore";
import { ApiClientError } from "@/services/apiClient";
import { employeeService } from "@/services/employeeService";
import { ActivityRulesDrawer } from "@/modules/employees/ActivityRulesDrawer";
import { calculateShiftHours, formatDurationSeconds, formatTimeISTShort } from "@/modules/employees/EmployeesPage";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DatePicker } from "@/components/ui/date-picker";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { FormField } from "@/components/forms/FormField";
import { formatDateTimeIST } from "@/lib/utils";
import type {
  ActivityCategory,
  DeviceEnrollmentResponse,
  EmployeeDeviceDto,
  EmployeeHourlyBucket,
  EmployeeHourlyReason,
  EmployeeHourlyTimelineSegment,
} from "@/types/employee";

function todayIsoLocal(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function shiftMonthString(monthStr: string, delta: number): string {
  const [yStr, mStr] = monthStr.split("-");
  const d = new Date(Number(yStr), Number(mStr) - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function categoryVariant(cat: ActivityCategory): "success" | "destructive" | "warning" {
  if (cat === "productive") return "success";
  if (cat === "unproductive") return "destructive";
  return "warning";
}

function categoryLabel(cat: ActivityCategory): string {
  if (cat === "productive") return "Working";
  if (cat === "unproductive") return "Time Wasting";
  return "Not Working";
}

function statusBadgeVariant(status: string): "success" | "warning" | "default" | "neutral" {
  if (status === "active") return "success";
  if (status === "idle") return "warning";
  if (status === "off_shift") return "default";
  return "neutral";
}

function statusLabel(status: string): string {
  if (status === "active") return "Working";
  if (status === "idle") return "Not Working";
  if (status === "off_shift") return "Off Shift";
  return "Offline";
}

export function EmployeeDetailPage(): React.ReactElement {
  const { employeeId } = useParams<{ employeeId: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const addToast = useUiShellStore((s) => s.addToast);

  const canManage =
    Boolean(user?.is_owner_admin) ||
    Boolean(user?.can_manage_employees) ||
    Boolean(user?.permissions.includes("employees.manage"));

  const selectedDate = searchParams.get("date") || todayIsoLocal();
  const selectedMonth = searchParams.get("month") || selectedDate.slice(0, 7);
  const rawTab = searchParams.get("tab");
  const activeTab: "overview" | "conclusion" | "activity" | "reports" | "devices" =
    rawTab === "conclusion" || rawTab === "activity" || rawTab === "reports" || rawTab === "devices"
      ? rawTab
      : "overview";

  const setActiveTab = React.useCallback(
    (nextTab: "overview" | "conclusion" | "activity" | "reports" | "devices") => {
      const next = new URLSearchParams(searchParams);
      if (nextTab === "overview") {
        next.delete("tab");
      } else {
        next.set("tab", nextTab);
      }
      setSearchParams(next);
    },
    [searchParams, setSearchParams],
  );

  // Dialog states
  const [enrollOpen, setEnrollOpen] = React.useState(false);
  const [newDeviceName, setNewDeviceName] = React.useState("");
  const [enrolledBundleInfo, setEnrolledBundleInfo] = React.useState<DeviceEnrollmentResponse | null>(null);
  const [downloadingDeviceId, setDownloadingDeviceId] = React.useState<string | null>(null);
  const [softwareModalDevice, setSoftwareModalDevice] = React.useState<EmployeeDeviceDto | null>(null);

  const [scheduleOpen, setScheduleOpen] = React.useState(false);
  const [schedOnlyShift, setSchedOnlyShift] = React.useState(false);
  const [schedStart, setSchedStart] = React.useState("10:00");
  const [schedEnd, setSchedEnd] = React.useState("19:00");
  const [schedGoalHours, setSchedGoalHours] = React.useState("8.00");
  const [chartScope, setChartScope] = React.useState<"shift" | "active">("shift");
  const [hoveredSegment, setHoveredSegment] = React.useState<{
    hour: number;
    segIndex: number;
    segment: "working" | "not_working" | "wasting" | "off";
    startMinute: number;
    endMinute: number;
    seconds: number;
    reasons: EmployeeHourlyReason[];
    leftPx: number;
    topPx: number;
  } | null>(null);
  const [rulesDrawerOpen, setRulesDrawerOpen] = React.useState(false);
  const [navSlotEl, setNavSlotEl] = React.useState<HTMLElement | null>(null);

  React.useEffect(() => {
    setNavSlotEl(document.getElementById("top-header-nav-slot"));
  }, []);

  const chartAreaRef = React.useRef<HTMLDivElement | null>(null);

  const handleSegmentHover = (
    hour: number,
    segIndex: number,
    seg: EmployeeHourlyTimelineSegment,
    segEl: HTMLDivElement | null,
  ) => {
    if (!segEl || !chartAreaRef.current) {
      setHoveredSegment({
        hour,
        segIndex,
        segment: seg.status,
        startMinute: seg.start_minute,
        endMinute: seg.end_minute,
        seconds: seg.seconds,
        reasons: seg.reasons,
        leftPx: 140,
        topPx: 24,
      });
      return;
    }
    const containerRect = chartAreaRef.current.getBoundingClientRect();
    const segRect = segEl.getBoundingClientRect();
    const modalWidth = 264;
    const modalHeight = seg.status === "off" ? 78 : 132;
    const spaceOnRight = containerRect.right - segRect.right;
    const rawLeft =
      spaceOnRight >= modalWidth + 14
        ? segRect.right - containerRect.left + 8
        : segRect.left - containerRect.left - modalWidth - 8;
    const clampedLeft = Math.max(8, Math.min(containerRect.width - modalWidth - 8, rawLeft));
    const segCenterY = segRect.top - containerRect.top + segRect.height / 2;
    const clampedTop = Math.max(4, Math.min(Math.max(4, containerRect.height - modalHeight - 8), segCenterY - 36));
    setHoveredSegment({
      hour,
      segIndex,
      segment: seg.status,
      startMinute: seg.start_minute,
      endMinute: seg.end_minute,
      seconds: seg.seconds,
      reasons: seg.reasons,
      leftPx: clampedLeft,
      topPx: clampedTop,
    });
  };

  const reportQuery = useQuery({
    queryKey: ["employees", "report", employeeId, selectedDate, selectedMonth],
    queryFn: () =>
      employeeService.getEmployeeReport(employeeId!, {
        date: selectedDate,
        days: 7,
        month: selectedMonth,
      }),
    enabled: Boolean(employeeId),
    refetchInterval: 20_000,
  });

  const scheduleMutation = useMutation({
    mutationFn: () =>
      employeeService.updateEmployee(employeeId!, {
        track_only_shift_hours: schedOnlyShift,
        shift_start_time: schedStart || "10:00",
        shift_end_time: schedEnd || "19:00",
        work_shift_hours: schedGoalHours || "8.00",
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["employees"] });
      setScheduleOpen(false);
      addToast({
        title: "Tracking Hours Updated",
        description: schedOnlyShift
          ? `Agent will only track between ${schedStart} and ${schedEnd} (syncs within 60s).`
          : "Employee tracking enabled for all active hours.",
        variant: "success",
      });
    },
    onError: (err) => {
      addToast({
        title: "Update Failed",
        description: err instanceof ApiClientError ? err.message : "Could not save schedule.",
        variant: "error",
      });
    },
  });

  const enrollMutation = useMutation({
    mutationFn: () => employeeService.enrollDevice(employeeId!, newDeviceName.trim()),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ["employees"] });
      setEnrolledBundleInfo(res);
      setNewDeviceName("");
      addToast({
        title: "PC Enrolled",
        description: `Download the Windows Installer ZIP for ${res.device.device_name}.`,
        variant: "success",
      });
    },
    onError: (err) => {
      addToast({
        title: "Enrollment Failed",
        description: err instanceof ApiClientError ? err.message : "Could not enroll PC.",
        variant: "error",
      });
    },
  });

  const removeDeviceMutation = useMutation({
    mutationFn: (deviceId: string) => employeeService.removeDevice(deviceId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["employees"] });
      addToast({ title: "PC Removed", description: "Device unlinked.", variant: "success" });
    },
  });

  const rotateTokenMutation = useMutation({
    mutationFn: (deviceId: string) => employeeService.rotateDeviceToken(deviceId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["employees"] });
      addToast({
        title: "Agent Key Reset",
        description: "Previous key revoked. Re-install the updated ZIP on this PC.",
        variant: "default",
      });
    },
  });

  const handleDownloadBundle = async (device: EmployeeDeviceDto) => {
    setDownloadingDeviceId(device.id);
    try {
      await employeeService.downloadInstallerZip(
        device.id,
        `AdarshEtrk-${reportQuery.data?.employee.employee_code || "agent"}.zip`,
      );
      void queryClient.invalidateQueries({ queryKey: ["employees"] });
      addToast({
        title: "Installer ZIP Ready",
        description: "Extract on employee's Windows PC and double-click Install-Adarsh-Tracker.bat.",
        variant: "success",
      });
    } catch (err) {
      addToast({
        title: "Download Failed",
        description: err instanceof Error ? err.message : "Could not generate installer ZIP.",
        variant: "error",
      });
    } finally {
      setDownloadingDeviceId(null);
    }
  };

  if (reportQuery.isLoading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Spinner />
      </div>
    );
  }

  const report = reportQuery.data;
  if (!report) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Employee not found</CardTitle>
          <CardDescription>Return to the Employee directory to select a tracked profile.</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const {
    employee,
    devices,
    hourly_breakdown,
    work_conclusion,
    top_apps,
    weekly_report,
    monthly_report,
    recent_samples,
  } = report;

  const summary = employee.today_summary;
  const targetHoursNum = Math.max(0.5, parseFloat(employee.work_shift_hours || "8"));
  const targetSeconds = Math.max(1, Math.round(targetHoursNum * 3600));
  const goalPct = Math.min(100, Math.round((summary.productive_seconds / targetSeconds) * 100));

  const distinctWindowSubtitle =
    employee.current_window_title &&
    employee.current_window_title.trim().toLowerCase() !== (employee.current_app || "").trim().toLowerCase()
      ? employee.current_window_title
      : employee.last_seen_at
        ? `Synced ${formatDateTimeIST(employee.last_seen_at)}`
        : "Waiting for sync";

  const navTabs: Array<{
    key: "overview" | "conclusion" | "activity" | "reports" | "devices";
    label: string;
  }> = [
    { key: "overview", label: "Overview" },
    { key: "conclusion", label: "Conclusion" },
    { key: "activity", label: "Activity" },
    { key: "reports", label: "Reports" },
    { key: "devices", label: `PCs (${devices.length})` },
  ];

  const renderNavbarTabs = (variant: "topbar" | "mobile") => (
    <nav
      aria-label="Employee sections"
      className={
        variant === "topbar"
          ? "flex h-[46px] items-stretch gap-1 border-l border-slate-200 pl-3"
          : "flex flex-wrap items-center gap-1 border-t border-slate-200 px-3.5 py-1.5 lg:hidden"
      }
    >
      {navTabs.map((t) => {
        const isActive = activeTab === t.key;
        if (variant === "topbar") {
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setActiveTab(t.key)}
              data-testid={`employee-tab-${t.key}`}
              className={
                isActive
                  ? "inline-flex items-center border-b-2 border-red-600 bg-red-50/40 px-3 text-xs font-medium text-red-700 transition-colors"
                  : "inline-flex items-center border-b-2 border-transparent px-3 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
              }
            >
              {t.label}
            </button>
          );
        }
        return (
          <button
            key={t.key}
            type="button"
            onClick={() => setActiveTab(t.key)}
            className={
              isActive
                ? "rounded-[3px] border border-red-600 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700"
                : "rounded-[3px] border border-transparent px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            }
          >
            {t.label}
          </button>
        );
      })}
    </nav>
  );

  return (
    <div className="flex flex-col space-y-2.5 lg:h-[calc(100dvh-4.25rem)] lg:overflow-hidden">
      {navSlotEl ? createPortal(renderNavbarTabs("topbar"), navSlotEl) : null}

      {/* Single Clean Employee Header */}
      <Card className="shrink-0 overflow-hidden">
        <div className="flex flex-col gap-2 px-3.5 py-2.5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex min-w-0 flex-wrap items-center gap-2.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => navigate("/employees")}
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back
            </Button>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-base font-medium text-slate-900">
                  {employee.full_name}
                </h1>
                <span className="rounded-[3px] border border-slate-300 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] text-slate-600">
                  {employee.employee_code}
                </span>
                <Badge variant={statusBadgeVariant(employee.live_status)} dot>
                  {statusLabel(employee.live_status)}
                </Badge>
              </div>
              <p className="mt-0.5 truncate text-xs text-slate-500">
                {employee.department} ·{" "}
                {employee.track_only_shift_hours
                  ? `${employee.shift_start_time}–${employee.shift_end_time}`
                  : "All Hours"}{" "}
                · Start{" "}
                <span className="text-slate-700">
                  {formatTimeISTShort(summary.pc_started_at ?? summary.first_seen_at)}
                </span>{" "}
                ·{" "}
                {employee.live_status !== "offline"
                  ? "On now"
                  : `Off ${formatTimeISTShort(summary.pc_ended_at ?? summary.last_seen_at)}`}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <div className="w-full sm:w-36">
              <DatePicker
                value={selectedDate}
                onChange={(next) => {
                  if (next) {
                    const updated = new URLSearchParams(searchParams);
                    updated.set("date", next);
                    updated.set("month", next.slice(0, 7));
                    setSearchParams(updated);
                  }
                }}
                clearable={false}
                className="h-[32px] text-xs"
              />
            </div>

            {canManage ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setSchedOnlyShift(Boolean(employee.track_only_shift_hours));
                  setSchedStart(employee.shift_start_time || "10:00");
                  setSchedEnd(employee.shift_end_time || "19:00");
                  setSchedGoalHours(employee.work_shift_hours || "8.00");
                  setScheduleOpen(true);
                }}
              >
                <Clock className="h-3.5 w-3.5" />
                Hours
              </Button>
            ) : null}

            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setRulesDrawerOpen(true)}
              data-testid="detail-time-wasting-btn"
              title="Configure Time Wasting & Activity Rules"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Rules
            </Button>

            {canManage ? (
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setEnrolledBundleInfo(null);
                  setEnrollOpen(true);
                }}
              >
                <Plus className="h-3.5 w-3.5" />
                Enroll PC
              </Button>
            ) : null}
          </div>
        </div>
        {renderNavbarTabs("mobile")}
      </Card>

      {/* ACTIVE TAB VIEWPORT (NO SECTION SCROLLING) */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {activeTab === "overview" ? (
      <section className="flex min-h-0 flex-1 flex-col space-y-2.5 overflow-y-auto lg:overflow-hidden">
        <div className="grid shrink-0 grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          <Card className="border-emerald-200/80">
            <CardContent className="px-4 py-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium uppercase tracking-wider text-slate-600">Working</span>
                <MonitorCheck className="h-4 w-4 text-emerald-600" />
              </div>
              <p className="mt-1 text-xl font-medium text-emerald-700">
                {formatDurationSeconds(summary.productive_seconds)}
              </p>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-[2px] bg-slate-200">
                <div className="h-full bg-emerald-600" style={{ width: `${goalPct}%` }} />
              </div>
              <p className="mt-1 text-xs text-slate-500">
                {goalPct}% of {employee.work_shift_hours}h · On PC working
              </p>
            </CardContent>
          </Card>

          <Card className="border-orange-200/80">
            <CardContent className="px-4 py-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium uppercase tracking-wider text-slate-600">Not Working</span>
                <Clock className="h-4 w-4 text-orange-500" />
              </div>
              <p className="mt-1 text-xl font-medium text-orange-600">
                {formatDurationSeconds(summary.not_working_seconds ?? (summary.neutral_seconds + summary.idle_seconds))}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Not using PC / idle
              </p>
            </CardContent>
          </Card>

          <Card className="border-red-200/80">
            <CardContent className="px-4 py-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium uppercase tracking-wider text-slate-600">Time Wasting</span>
                <AlertTriangle className={summary.unproductive_seconds > 0 ? "h-4 w-4 text-red-600" : "h-4 w-4 text-red-400"} />
              </div>
              <p className={`mt-1 text-xl font-medium ${summary.unproductive_seconds > 0 ? "text-red-600" : "text-slate-900"}`}>
                {formatDurationSeconds(summary.unproductive_seconds)}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                On PC, not working · {formatDurationSeconds(summary.total_tracked_seconds)} tracked
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="px-4 py-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium uppercase tracking-wider text-slate-500">Current Window</span>
                <Laptop className="h-4 w-4 text-slate-600" />
              </div>
              <p className="mt-1 truncate text-base font-medium text-slate-900">
                {employee.current_app || "No active app"}
              </p>
              <p className="mt-1 truncate text-xs text-slate-500" title={distinctWindowSubtitle}>
                {distinctWindowSubtitle}
              </p>
            </CardContent>
          </Card>
        </div>

        {/* Full-Height 60-Min Hourly Activity Chart (Floating Popover on Hover Only) */}
        <Card className="flex min-h-0 flex-1 flex-col overflow-visible">
          <CardHeader className="flex shrink-0 flex-row items-center justify-between border-b border-slate-200 px-4 py-2.5">
            <CardTitle className="text-xs font-medium uppercase tracking-wide text-slate-800">
              Hourly Activity (60m / bar)
            </CardTitle>
            <div className="inline-flex rounded-[3px] border border-slate-300 bg-slate-100 p-0.5 text-xs">
              {employee.track_only_shift_hours ? (
                <button
                  type="button"
                  onClick={() => setChartScope("shift")}
                  className={
                    chartScope === "shift"
                      ? "rounded-[2px] bg-white px-2.5 py-1 font-medium text-slate-900 shadow-xs"
                      : "px-2.5 py-1 text-slate-600 hover:text-slate-900"
                  }
                >
                  Work Hours
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setChartScope("active")}
                className={
                  chartScope === "active" || !employee.track_only_shift_hours
                    ? "rounded-[2px] bg-white px-2.5 py-1 font-medium text-slate-900 shadow-xs"
                    : "px-2.5 py-1 text-slate-600 hover:text-slate-900"
                }
              >
                Active Hours
              </button>
            </div>
          </CardHeader>
          <CardContent className="relative flex min-h-0 flex-1 flex-col p-4">
            {(() => {
              const startH = Number((employee.shift_start_time || "10:00").split(":")[0] ?? 10);
              const endParts = (employee.shift_end_time || "19:00").split(":");
              const endH = Number(endParts[0] ?? 19);
              const effectiveScope =
                !employee.track_only_shift_hours && chartScope === "shift" ? "active" : chartScope;

              const isHourInShift = (h: number) => {
                if (startH <= endH) return h >= startH && h <= endH;
                return h >= startH || h <= endH;
              };

              let visibleBuckets = hourly_breakdown;
              if (effectiveScope === "shift") {
                const shiftOnly = hourly_breakdown.filter((b) => isHourInShift(b.hour));
                const anyInShift = shiftOnly.some(
                  (b) =>
                    b.productive_seconds + b.neutral_seconds + b.unproductive_seconds + b.idle_seconds > 0,
                );
                visibleBuckets = anyInShift
                  ? shiftOnly
                  : hourly_breakdown.filter(
                      (b) =>
                        isHourInShift(b.hour) ||
                        b.productive_seconds + b.neutral_seconds + b.unproductive_seconds + b.idle_seconds > 0,
                    );
              } else {
                const activeOnes = hourly_breakdown.filter(
                  (b) =>
                    b.productive_seconds + b.neutral_seconds + b.unproductive_seconds + b.idle_seconds > 0,
                );
                if (activeOnes.length > 0) {
                  const minH = Math.max(0, activeOnes[0]!.hour - 1);
                  const maxH = Math.min(23, activeOnes[activeOnes.length - 1]!.hour + 1);
                  visibleBuckets = hourly_breakdown.filter((b) => b.hour >= minH && b.hour <= maxH);
                } else {
                  visibleBuckets = hourly_breakdown.filter((b) => isHourInShift(b.hour));
                }
              }

              const buildFallbackSegments = (b: EmployeeHourlyBucket): EmployeeHourlyTimelineSegment[] => {
                const segs: EmployeeHourlyTimelineSegment[] = [];
                let cursor = 0;
                const pushPart = (
                  status: EmployeeHourlyTimelineSegment["status"],
                  sec: number,
                  reasons: EmployeeHourlyReason[],
                ) => {
                  const mins = Math.min(60 - cursor, Math.max(sec > 0 ? 1 : 0, Math.round(sec / 60)));
                  if (mins <= 0) return;
                  segs.push({
                    start_minute: cursor,
                    end_minute: cursor + mins,
                    minutes: mins,
                    status,
                    seconds: sec,
                    reasons,
                  });
                  cursor += mins;
                };
                pushPart("working", b.productive_seconds, b.working_reasons ?? []);
                pushPart("not_working", b.neutral_seconds + b.idle_seconds, b.not_working_reasons ?? []);
                pushPart("wasting", b.unproductive_seconds, b.wasting_reasons ?? []);
                if (cursor < 60) {
                  segs.push({
                    start_minute: cursor,
                    end_minute: 60,
                    minutes: 60 - cursor,
                    status: "off",
                    seconds: (60 - cursor) * 60,
                    reasons: [],
                  });
                }
                return segs;
              };

              const hoveredBucket =
                hoveredSegment !== null
                  ? visibleBuckets.find((b) => b.hour === hoveredSegment.hour) ?? null
                  : null;

              const pad2 = (n: number) => String(n).padStart(2, "0");
              const formatMinuteClock = (hr: number, minVal: number) =>
                minVal >= 60 ? `${pad2((hr + 1) % 24)}:00` : `${pad2(hr)}:${pad2(minVal)}`;

              return (
                <div
                  ref={chartAreaRef}
                  className="relative flex min-h-0 flex-1 flex-col"
                  onMouseLeave={() => setHoveredSegment(null)}
                >
                  {/* Floating Mini-Modal Showing ONLY the Hovered Chronological Slice */}
                  {hoveredBucket && hoveredSegment ? (
                    (() => {
                      const seg = hoveredSegment.segment;
                      const segMeta =
                        seg === "working"
                          ? {
                              title: "Working",
                              dotClass: "bg-emerald-600",
                              titleClass: "text-emerald-700",
                              borderClass: "border-emerald-300",
                              fallback: "Active work detected",
                            }
                          : seg === "wasting"
                            ? {
                                title: "Time Wasting",
                                dotClass: "bg-red-500",
                                titleClass: "text-red-700",
                                borderClass: "border-red-300",
                                fallback: "On PC, not working",
                              }
                            : seg === "not_working"
                              ? {
                                  title: "Not Working",
                                  dotClass: "bg-orange-500",
                                  titleClass: "text-orange-700",
                                  borderClass: "border-orange-300",
                                  fallback: "Not using PC / idle",
                                }
                              : {
                                  title: "PC Off",
                                  dotClass: "bg-slate-300 border border-slate-400",
                                  titleClass: "text-slate-600",
                                  borderClass: "border-slate-300",
                                  fallback: "PC was off or no activity tracked in this span.",
                                };

                      const spanMins = Math.max(1, hoveredSegment.endMinute - hoveredSegment.startMinute);

                      return (
                        <div
                          role="tooltip"
                          data-testid="segment-hover-tooltip"
                          style={{
                            left: `${hoveredSegment.leftPx}px`,
                            top: `${hoveredSegment.topPx}px`,
                          }}
                          className={`pointer-events-none absolute z-30 w-[264px] rounded-[4px] border ${segMeta.borderClass} bg-white p-2.5 text-xs shadow-lg`}
                        >
                          <div className="flex items-center justify-between border-b border-slate-100 pb-1.5">
                            <span className={`inline-flex items-center gap-1.5 font-medium ${segMeta.titleClass}`}>
                              <span className={`h-2 w-2 rounded-[2px] ${segMeta.dotClass}`} />
                              {segMeta.title}
                            </span>
                            <span className="font-mono text-[11px] font-medium text-slate-900">
                              {formatDurationSeconds(hoveredSegment.seconds)}
                            </span>
                          </div>
                          <div className="mt-1 flex items-center justify-between text-[10.5px] text-slate-500">
                            <span className="font-mono">
                              {formatMinuteClock(hoveredBucket.hour, hoveredSegment.startMinute)} –{" "}
                              {formatMinuteClock(hoveredBucket.hour, hoveredSegment.endMinute)}
                            </span>
                            <span>{spanMins}m slot</span>
                          </div>

                          <div className="mt-1.5 space-y-1 text-[11px]">
                            {hoveredSegment.reasons.length > 0 ? (
                              hoveredSegment.reasons.slice(0, 4).map((r) => (
                                <div key={r.reason} className="flex items-center justify-between gap-2 text-slate-700">
                                  <span className="truncate">{r.reason}</span>
                                  <span className="shrink-0 font-mono text-[10.5px] text-slate-500">
                                    {formatDurationSeconds(r.seconds)}
                                  </span>
                                </div>
                              ))
                            ) : (
                              <p className="text-[11px] text-slate-500">{segMeta.fallback}</p>
                            )}
                          </div>
                        </div>
                      );
                    })()
                  ) : null}

                  {/* 60-Min Scattered Chronological Timeline Scale Area */}
                  <div className="relative flex min-h-[240px] flex-1 gap-2">
                    {/* Left 60-min Y-Axis Labels (Bottom :00 -> Top :60) */}
                    <div className="hidden w-8 shrink-0 flex-col justify-between pt-5 pb-6 text-right font-mono text-[10px] text-slate-400 sm:flex">
                      <span>60m</span>
                      <span>45m</span>
                      <span>30m</span>
                      <span>15m</span>
                      <span>0m</span>
                    </div>

                    <div className="relative flex min-w-0 flex-1">
                      {/* Horizontal 60m Reference Guide Lines */}
                      <div className="pointer-events-none absolute inset-x-0 top-5 bottom-6 flex flex-col justify-between">
                        <div className="border-t border-dashed border-slate-200" />
                        <div className="border-t border-dashed border-slate-200/80" />
                        <div className="border-t border-dashed border-slate-200/80" />
                        <div className="border-t border-dashed border-slate-200/80" />
                        <div className="border-t border-slate-300" />
                      </div>

                      <div className="relative z-10 flex h-full w-full items-end gap-2.5 overflow-x-auto pb-1">
                        {visibleBuckets.map((b) => {
                          const workSec = b.productive_seconds;
                          const notWorkSec = b.neutral_seconds + b.idle_seconds;
                          const wasteSec = b.unproductive_seconds;
                          const totalTrackedSec = workSec + notWorkSec + wasteSec;
                          const workMin = Math.round(workSec / 60);
                          const totalMin = Math.min(60, Math.round(totalTrackedSec / 60));
                          const segments =
                            b.segments && b.segments.length > 0 ? b.segments : buildFallbackSegments(b);
                          const seenStatus = new Set<string>();
                          const isColHovered = hoveredSegment?.hour === b.hour;

                          return (
                            <div
                              key={b.hour}
                              className="flex h-full min-w-[40px] flex-1 flex-col items-center justify-end text-left"
                            >
                              <span
                                className={`mb-1 text-[10.5px] font-medium ${
                                  totalMin === 0
                                    ? "text-transparent"
                                    : workMin > 0
                                      ? "text-emerald-700"
                                      : wasteSec > 0
                                        ? "text-red-600"
                                        : "text-orange-600"
                                }`}
                              >
                                {totalMin > 0 ? `${totalMin}m` : "·"}
                              </span>
                              {/* Chronological bottom-to-top (:00 bottom -> :60 top) */}
                              <div
                                className={`flex w-full max-w-[58px] flex-1 flex-col-reverse overflow-hidden rounded-[3px] border bg-slate-200 transition-colors ${
                                  isColHovered ? "border-slate-500" : "border-slate-300/80"
                                }`}
                              >
                                {segments.map((seg, idx) => {
                                  const keySlug = seg.status === "not_working" ? "not-working" : seg.status;
                                  const isFirstOfStatus = !seenStatus.has(keySlug);
                                  seenStatus.add(keySlug);
                                  const isThisSegActive =
                                    hoveredSegment?.hour === b.hour && hoveredSegment.segIndex === idx;
                                  const bgClass =
                                    seg.status === "working"
                                      ? "bg-emerald-600"
                                      : seg.status === "wasting"
                                        ? "bg-red-500"
                                        : seg.status === "not_working"
                                          ? "bg-orange-500"
                                          : "bg-slate-200";
                                  return (
                                    <div
                                      key={`${b.hour}-${idx}-${seg.start_minute}-${seg.status}`}
                                      data-testid={
                                        isFirstOfStatus
                                          ? `bar-${b.hour}-${keySlug}`
                                          : `bar-${b.hour}-${keySlug}-${idx}`
                                      }
                                      onMouseEnter={(e) => handleSegmentHover(b.hour, idx, seg, e.currentTarget)}
                                      onClick={(e) => handleSegmentHover(b.hour, idx, seg, e.currentTarget)}
                                      className={`w-full cursor-pointer transition-all ${bgClass} ${
                                        isThisSegActive
                                          ? "brightness-110 ring-2 ring-inset ring-white/80"
                                          : "hover:brightness-105"
                                      }`}
                                      style={{ height: `${(seg.minutes / 60) * 100}%` }}
                                    />
                                  );
                                })}
                              </div>
                              <span
                                className={`mt-1.5 text-[11px] font-medium ${
                                  isColHovered ? "text-slate-900 underline" : "text-slate-600"
                                }`}
                              >
                                {String(b.hour).padStart(2, "0")}:00
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                    <div className="flex flex-wrap gap-4">
                      <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[2px] bg-emerald-600" /> Working</span>
                      <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[2px] bg-orange-500" /> Not Working <span className="text-slate-400">(Not using PC)</span></span>
                      <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[2px] bg-red-500" /> Time Wasting <span className="text-slate-400">(On PC, not working)</span></span>
                      <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[2px] bg-slate-200 border border-slate-300" /> PC Off</span>
                    </div>
                    <span className="text-[11px] text-slate-400">Minute-by-minute timeline (:00 bottom → :60 top) · hover any slice</span>
                  </div>
                </div>
              );
            })()}
          </CardContent>
        </Card>
      </section>
      ) : null}

      {activeTab === "conclusion" ? (
      <section className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <CardHeader className="flex shrink-0 flex-row items-center justify-between border-b border-slate-200 px-4 py-3">
            <CardTitle className="text-xs font-medium uppercase tracking-wide text-slate-800">
              Work Conclusion
            </CardTitle>
            {work_conclusion ? (
              <Badge
                variant={
                  work_conclusion.verdict === "working"
                    ? "success"
                    : work_conclusion.verdict === "wasting"
                      ? "destructive"
                      : "warning"
                }
                dot
              >
                {work_conclusion.verdict_label}
              </Badge>
            ) : null}
          </CardHeader>
          <CardContent className="flex min-h-0 flex-1 flex-col p-0">
            {work_conclusion ? (
              <>
                <div className="shrink-0 border-b border-slate-200 bg-slate-50/80 px-4 py-3">
                  <div className="flex items-start gap-2 text-xs text-slate-800">
                    {work_conclusion.verdict === "working" ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                    ) : work_conclusion.verdict === "wasting" ? (
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                    ) : (
                      <Clock className="mt-0.5 h-4 w-4 shrink-0 text-orange-500" />
                    )}
                    <p className="leading-relaxed">{work_conclusion.summary}</p>
                  </div>
                </div>

                <div className="grid shrink-0 grid-cols-3 divide-x divide-slate-200 border-b border-slate-200 text-center">
                  <div className="px-3 py-2.5">
                    <p className="text-[11px] uppercase tracking-wide text-slate-500">Working</p>
                    <p className="mt-0.5 text-base font-medium text-emerald-700">
                      {formatDurationSeconds(work_conclusion.working_seconds)}
                    </p>
                  </div>
                  <div className="px-3 py-2.5">
                    <p className="text-[11px] uppercase tracking-wide text-slate-500">Not Working</p>
                    <p className="mt-0.5 text-base font-medium text-orange-600">
                      {formatDurationSeconds(work_conclusion.not_working_seconds)}
                    </p>
                  </div>
                  <div className="px-3 py-2.5">
                    <p className="text-[11px] uppercase tracking-wide text-slate-500">Time Wasting</p>
                    <p className="mt-0.5 text-base font-medium text-red-600">
                      {formatDurationSeconds(work_conclusion.wasting_seconds)}
                    </p>
                  </div>
                </div>

                <div className="min-h-0 flex-1 overflow-auto">
                  {work_conclusion.sessions.length === 0 ? (
                    <p className="px-4 py-8 text-center text-xs text-slate-500">No session work data recorded yet.</p>
                  ) : (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>APP / CHROME TABS</TableHead>
                          <TableHead className="w-[90px]">TIME</TableHead>
                          <TableHead className="w-[140px]">TYPE</TableHead>
                          <TableHead>NOTES</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {work_conclusion.sessions.map((sess) => (
                          <TableRow key={`${sess.app}-${sess.process_name}`}>
                            <TableCell className="max-w-[280px]">
                              <div className="text-xs font-medium text-slate-900">{sess.app}</div>
                              {sess.tabs_worked.length > 0 ? (
                                <div className="mt-1 flex flex-wrap gap-1">
                                  {sess.tabs_worked.slice(0, 3).map((t) => (
                                    <span
                                      key={t}
                                      className="max-w-[240px] truncate rounded-[2px] border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] text-slate-600"
                                      title={t}
                                    >
                                      {t}
                                    </span>
                                  ))}
                                </div>
                              ) : null}
                            </TableCell>
                            <TableCell className="whitespace-nowrap text-xs text-slate-700">
                              {formatDurationSeconds(sess.open_seconds)}
                            </TableCell>
                            <TableCell>
                              <Badge
                                variant={
                                  sess.verdict === "working"
                                    ? "success"
                                    : sess.verdict === "wasting"
                                      ? "destructive"
                                      : "warning"
                                }
                              >
                                {sess.verdict_label}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-xs text-slate-600">{sess.work_note}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  )}
                </div>
              </>
            ) : null}
          </CardContent>
        </Card>
      </section>
      ) : null}

      {activeTab === "activity" ? (
      <section className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3.5 lg:grid-cols-2">
          <Card className="flex min-h-[280px] flex-col overflow-hidden lg:min-h-0 lg:h-full">
            <CardHeader className="shrink-0 border-b border-slate-200 px-4 py-3">
              <CardTitle className="text-xs font-medium uppercase tracking-wide text-slate-800">
                Top Apps &amp; Websites ({top_apps.length})
              </CardTitle>
            </CardHeader>
            <CardContent className="min-h-0 flex-1 overflow-auto p-0">
              {top_apps.length === 0 ? (
                <p className="px-4 py-10 text-center text-xs text-slate-500">No app usage yet.</p>
              ) : (
                <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>APP / SITE</TableHead>
                        <TableHead>TYPE</TableHead>
                        <TableHead>TIME</TableHead>
                        <TableHead>SHARE</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {top_apps.map((app) => (
                        <TableRow key={`${app.app}-${app.category}`}>
                          <TableCell className="text-xs font-medium text-slate-900">{app.app}</TableCell>
                          <TableCell>
                            <Badge variant={categoryVariant(app.category)}>{categoryLabel(app.category)}</Badge>
                          </TableCell>
                        <TableCell className="whitespace-nowrap text-xs text-slate-700">
                          {formatDurationSeconds(app.seconds)}
                        </TableCell>
                        <TableCell className="text-xs text-slate-500">{app.share_percent.toFixed(1)}%</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>

          <Card className="flex min-h-[280px] flex-col overflow-hidden lg:min-h-0 lg:h-full">
            <CardHeader className="shrink-0 border-b border-slate-200 px-4 py-3">
              <CardTitle className="text-xs font-medium uppercase tracking-wide text-slate-800">
                Recent Activity Samples ({recent_samples.length})
              </CardTitle>
            </CardHeader>
            <CardContent className="min-h-0 flex-1 overflow-auto p-0">
              {recent_samples.length === 0 ? (
                <p className="px-4 py-10 text-center text-xs text-slate-500">Waiting for sync...</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>TIME</TableHead>
                      <TableHead>ACTIVITY</TableHead>
                      <TableHead>STATUS</TableHead>
                      <TableHead className="w-[70px] text-right">DUR</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {recent_samples.map((s) => (
                      <TableRow key={s.id}>
                        <TableCell className="whitespace-nowrap text-xs text-slate-500">
                          {formatDateTimeIST(s.recorded_at)}
                        </TableCell>
                        <TableCell className="max-w-[220px]">
                          <div className="truncate text-xs font-medium text-slate-800">{s.app_or_domain || s.process_name}</div>
                          {s.window_title && s.window_title !== s.app_or_domain ? (
                            <div className="truncate text-[11px] text-slate-500" title={s.window_title}>
                              {s.window_title}
                            </div>
                          ) : null}
                        </TableCell>
                      <TableCell>
                          <Badge variant={categoryVariant(s.category)}>{categoryLabel(s.category)}</Badge>
                        </TableCell>
                        <TableCell className="text-right text-xs text-slate-600">{s.duration_seconds}s</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </div>
      </section>
      ) : null}

      {activeTab === "reports" ? (
      <section className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3.5 lg:grid-cols-2">
      <Card className="flex min-h-[280px] flex-col overflow-hidden lg:min-h-0 lg:h-full">
        <CardHeader className="flex shrink-0 flex-row items-center justify-between space-y-0 border-b border-slate-200 px-4 py-3">
          <div className="flex items-center gap-2">
            <CalendarRange className="h-4 w-4 text-blue-600" />
            <div>
              <CardTitle className="text-xs font-medium uppercase tracking-wide text-slate-800">
                Weekly Report
              </CardTitle>
              <CardDescription className="text-xs text-slate-500">
                {weekly_report.label}
              </CardDescription>
            </div>
          </div>
          <Badge variant={weekly_report.productivity_score >= 70 ? "success" : "neutral"}>
            {weekly_report.productivity_score.toFixed(0)}% Working
          </Badge>
        </CardHeader>
        <CardContent className="min-h-0 flex-1 overflow-auto p-0">
          <div className="grid grid-cols-1 divide-y divide-slate-200 border-b border-slate-200 bg-slate-50/70 text-center sm:grid-cols-3 sm:divide-x sm:divide-y-0">
            <div className="px-4 py-3">
              <p className="text-[11px] uppercase tracking-wide text-slate-500">Working Hours</p>
              <p className="mt-0.5 text-base font-medium text-emerald-700">{weekly_report.productive_hours.toFixed(2)}h</p>
            </div>
            <div className="px-4 py-3">
              <p className="text-[11px] uppercase tracking-wide text-slate-500">Not Working</p>
              <p className="mt-0.5 text-base font-medium text-orange-600">
                {formatDurationSeconds(weekly_report.neutral_seconds + weekly_report.idle_seconds)}
              </p>
            </div>
            <div className="px-4 py-3">
              <p className="text-[11px] uppercase tracking-wide text-slate-500">Time Wasting</p>
              <p className="mt-0.5 text-base font-medium text-red-600">
                {formatDurationSeconds(weekly_report.unproductive_seconds)}
              </p>
            </div>
          </div>

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>DAY</TableHead>
                <TableHead>PC START / OFF</TableHead>
                <TableHead>WORKING</TableHead>
                <TableHead>NOT WORKING / WASTING</TableHead>
                <TableHead className="w-[100px]">WORK %</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {weekly_report.days.map((pt) => {
                const pct = Math.min(100, Math.round((pt.productive_hours / targetHoursNum) * 100));
                const isCurrent = pt.date === selectedDate;
                return (
                  <TableRow
                    key={pt.date}
                    className={isCurrent ? "cursor-pointer bg-blue-50/60" : "cursor-pointer hover:bg-slate-50"}
                    onClick={() => setSearchParams({ date: pt.date, month: pt.date.slice(0, 7) })}
                  >
                    <TableCell className="whitespace-nowrap text-xs font-medium text-slate-800">
                      <span>{pt.day_label || ""}</span>{" "}
                      <span className="font-normal text-slate-500">{pt.date}</span>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-[11px] text-slate-600">
                      {pt.pc_started_at
                        ? `${formatTimeISTShort(pt.pc_started_at)} – ${
                            isCurrent && employee.live_status !== "offline"
                              ? "On"
                              : formatTimeISTShort(pt.pc_ended_at)
                          }`
                        : "—"}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <span className="w-14 text-xs font-medium text-emerald-700">{pt.productive_hours.toFixed(2)}h</span>
                        <div className="h-2 max-w-xs flex-1 overflow-hidden rounded-[2px] bg-slate-200">
                          <div className="h-full bg-emerald-600" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-xs">
                      <span className="font-medium text-orange-600">{(pt.neutral_hours + pt.idle_hours).toFixed(1)}h</span>
                      <span className="mx-1 text-slate-400">/</span>
                      <span className="font-medium text-red-600">{pt.unproductive_hours.toFixed(1)}h</span>
                    </TableCell>
                    <TableCell>
                      <Badge variant={pt.productivity_score >= 70 ? "success" : "neutral"}>
                        {pt.productivity_score.toFixed(0)}%
                      </Badge>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* SECTION 3: STANDALONE MONTHLY REPORT */}
      <Card className="flex min-h-[280px] flex-col overflow-hidden lg:min-h-0 lg:h-full">
        <CardHeader className="flex shrink-0 flex-row items-center justify-between space-y-0 border-b border-slate-200 px-4 py-3">
          <div className="flex items-center gap-2">
            <CalendarDays className="h-4 w-4 text-emerald-600" />
            <div>
              <CardTitle className="text-xs font-medium uppercase tracking-wide text-slate-800">
                Monthly Report
              </CardTitle>
              <CardDescription className="text-xs text-slate-500">
                {monthly_report.label}
              </CardDescription>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-[28px] w-[28px] p-0"
              title="Previous month"
              onClick={() => {
                const updated = new URLSearchParams(searchParams);
                updated.set("date", selectedDate);
                updated.set("month", shiftMonthString(selectedMonth, -1));
                setSearchParams(updated);
              }}
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-[28px] w-[28px] p-0"
              title="Next month"
              onClick={() => {
                const updated = new URLSearchParams(searchParams);
                updated.set("date", selectedDate);
                updated.set("month", shiftMonthString(selectedMonth, 1));
                setSearchParams(updated);
              }}
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
            <Badge variant={monthly_report.productivity_score >= 70 ? "success" : "neutral"}>
              {monthly_report.productivity_score.toFixed(0)}% Working
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="min-h-0 flex-1 overflow-auto p-0">
          <div className="grid grid-cols-1 divide-y divide-slate-200 border-b border-slate-200 bg-slate-50/70 text-center sm:grid-cols-3 sm:divide-x sm:divide-y-0">
            <div className="px-4 py-3">
              <p className="text-[11px] uppercase tracking-wide text-slate-500">Working Hours</p>
              <p className="mt-0.5 text-base font-medium text-emerald-700">{monthly_report.productive_hours.toFixed(2)}h</p>
            </div>
            <div className="px-4 py-3">
              <p className="text-[11px] uppercase tracking-wide text-slate-500">Not Working</p>
              <p className="mt-0.5 text-base font-medium text-orange-600">
                {formatDurationSeconds(monthly_report.neutral_seconds + monthly_report.idle_seconds)}
              </p>
            </div>
            <div className="px-4 py-3">
              <p className="text-[11px] uppercase tracking-wide text-slate-500">Time Wasting</p>
              <p className="mt-0.5 text-base font-medium text-red-600">
                {formatDurationSeconds(monthly_report.unproductive_seconds)}
              </p>
            </div>
          </div>

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>WEEK</TableHead>
                <TableHead>DAYS</TableHead>
                <TableHead>WORKING</TableHead>
                <TableHead>NOT WORKING / WASTING</TableHead>
                <TableHead className="w-[100px]">WORK %</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {monthly_report.weeks.map((wk) => (
                <TableRow
                  key={wk.start_date}
                  className="cursor-pointer hover:bg-slate-50"
                  onClick={() => setSearchParams({ date: wk.start_date, month: monthly_report.month })}
                >
                  <TableCell className="whitespace-nowrap text-xs font-medium text-slate-800">{wk.week_label}</TableCell>
                  <TableCell className="text-xs text-slate-600">{wk.days_active}d</TableCell>
                  <TableCell className="text-xs font-medium text-emerald-700">{wk.productive_hours.toFixed(2)}h</TableCell>
                  <TableCell className="whitespace-nowrap text-xs">
                    <span className="font-medium text-orange-600">{((wk.neutral_hours ?? 0) + wk.idle_hours).toFixed(1)}h</span>
                    <span className="mx-1 text-slate-400">/</span>
                    <span className="font-medium text-red-600">{wk.unproductive_hours.toFixed(1)}h</span>
                  </TableCell>
                  <TableCell>
                    <Badge variant={wk.productivity_score >= 70 ? "success" : "neutral"}>
                      {wk.productivity_score.toFixed(0)}%
                    </Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      </div>
      </section>
      ) : null}

      {activeTab === "devices" ? (
      <section className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <CardHeader className="flex shrink-0 flex-row items-center justify-between space-y-0 border-b border-slate-200 px-3.5 py-2.5">
          <div>
            <CardTitle className="text-xs font-medium uppercase tracking-wide text-slate-800">
              Registered Windows PCs ({devices.length})
            </CardTitle>
          </div>
        </CardHeader>
        <CardContent className="min-h-0 flex-1 overflow-auto p-0">
          {devices.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-8 text-center">
              <p className="text-xs text-slate-500">No Windows PC enrolled yet for {employee.full_name}.</p>
              {canManage ? (
                <Button size="sm" onClick={() => setEnrollOpen(true)}>
                  <Plus className="h-3.5 w-3.5" />
                  Enroll First PC
                </Button>
              ) : null}
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>DEVICE</TableHead>
                  <TableHead>STATUS</TableHead>
                  <TableHead>OS &amp; AGENT</TableHead>
                  <TableHead>LAST SYNC &amp; IP</TableHead>
                  <TableHead className="text-right">ACTIONS</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {devices.map((dev) => (
                  <TableRow key={dev.id}>
                    <TableCell>
                      <div className="text-xs font-medium text-slate-900">{dev.device_name}</div>
                      <div className="font-mono text-[11px] text-slate-500">{dev.token_prefix}…</div>
                    </TableCell>
                    <TableCell>
                      <Badge variant={statusBadgeVariant(dev.live_status)} dot>
                        {statusLabel(dev.live_status)}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs text-slate-600">
                      <div>{dev.os_version || "Windows"}</div>
                      <div className="text-[11px] text-slate-400">{dev.agent_version || "Pending sync"}</div>
                    </TableCell>
                    <TableCell className="text-xs text-slate-600">
                      <div>{dev.last_seen_at ? formatDateTimeIST(dev.last_seen_at) : "Never"}</div>
                      <div className="text-[11px] text-slate-400">{dev.last_ip || "—"}</div>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                        {dev.installed_software?.length > 0 ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-[28px] px-2 text-xs"
                            onClick={() => setSoftwareModalDevice(dev)}
                          >
                            <AppWindow className="h-3.5 w-3.5" />
                            Apps ({dev.installed_software.length})
                          </Button>
                        ) : null}
                        {canManage ? (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => handleDownloadBundle(dev)}
                              disabled={downloadingDeviceId === dev.id}
                              className="h-[28px] px-2.5 text-xs"
                            >
                              <Download className="h-3.5 w-3.5" />
                              {downloadingDeviceId === dev.id ? "Building..." : "Installer ZIP"}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-[28px] px-2 text-xs"
                              title="Revoke old token and issue a new key"
                              onClick={() => {
                                if (window.confirm(`Reset agent key for ${dev.device_name}? You will need to re-install the updated ZIP on this PC.`)) {
                                  rotateTokenMutation.mutate(dev.id);
                                }
                              }}
                            >
                              <RotateCw className="h-3 w-3" />
                              Reset Key
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-[28px] w-[28px] p-0 text-red-600"
                              title="Remove PC"
                              onClick={() => removeDeviceMutation.mutate(dev.id)}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </>
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
      </section>
      ) : null}
      </div>

      <ActivityRulesDrawer
        open={rulesDrawerOpen}
        onOpenChange={setRulesDrawerOpen}
        canManage={canManage}
        defaultCategory="unproductive"
      />

      {/* Enroll PC Dialog */}
      <Dialog
        open={enrollOpen}
        onOpenChange={setEnrollOpen}
        title="Enroll Employee Windows PC"
        description="Creates an encrypted agent token and builds your one-click Windows Installer ZIP."
        size="md"
      >
        {!enrolledBundleInfo ? (
          <div className="space-y-3">
            <FormField id="enroll-pc-name" label="PC / Workstation Name" required>
              <Input
                id="enroll-pc-name"
                value={newDeviceName}
                onChange={(e) => setNewDeviceName(e.target.value)}
                placeholder="e.g. Design-Workstation-2"
                autoFocus
              />
            </FormField>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setEnrollOpen(false)}>
                Cancel
              </Button>
              <Button
                type="button"
                disabled={!newDeviceName.trim() || enrollMutation.isPending}
                onClick={() => enrollMutation.mutate()}
              >
                {enrollMutation.isPending ? "Enrolling..." : "Enroll PC"}
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="rounded-[3px] border border-emerald-600/40 bg-emerald-50 p-3 text-xs text-emerald-900">
              PC <strong>{enrolledBundleInfo.device.device_name}</strong> is enrolled! Download the ZIP below, extract all files on the employee&apos;s PC, and run <code>Install-Adarsh-Tracker.bat</code>.
            </div>

            <div className="rounded-[3px] border border-slate-300 bg-slate-50 p-3 text-xs">
              <div className="mb-1 flex items-center justify-between font-medium text-slate-700">
                <span>One-time Device Token</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-[26px] px-2 text-[11px]"
                  onClick={() => {
                    void navigator.clipboard.writeText(enrolledBundleInfo.raw_token);
                    addToast({ title: "Copied Token", variant: "success" });
                  }}
                >
                  <Copy className="h-3 w-3" />
                  Copy
                </Button>
              </div>
              <code className="block break-all text-[11px] text-slate-800">{enrolledBundleInfo.raw_token}</code>
            </div>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setEnrollOpen(false)}>
                Close
              </Button>
              <Button
                type="button"
                onClick={() => {
                  void handleDownloadBundle(enrolledBundleInfo.device);
                  setEnrollOpen(false);
                }}
              >
                <Download className="h-3.5 w-3.5" />
                Download Installer ZIP
              </Button>
            </div>
          </div>
        )}
      </Dialog>

      {/* Tracking Hours Dialog */}
      <Dialog
        open={scheduleOpen}
        onOpenChange={setScheduleOpen}
        title="Working Hours & Tracking Schedule"
        description="Set the exact daily shift window so tracking focuses on working hours only."
        size="md"
      >
        <div className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <FormField id="sched-start" label="Work From (Start Time)" required>
              <Input
                id="sched-start"
                type="time"
                value={schedStart}
                onChange={(e) => {
                  const next = e.target.value;
                  setSchedStart(next);
                  const hrs = calculateShiftHours(next, schedEnd);
                  if (hrs) setSchedGoalHours(hrs);
                }}
              />
            </FormField>
            <FormField id="sched-end" label="Work To (End Time)" required>
              <Input
                id="sched-end"
                type="time"
                value={schedEnd}
                onChange={(e) => {
                  const next = e.target.value;
                  setSchedEnd(next);
                  const hrs = calculateShiftHours(schedStart, next);
                  if (hrs) setSchedGoalHours(hrs);
                }}
              />
            </FormField>
          </div>

          <label className="flex cursor-pointer items-center justify-between rounded-[3px] border border-slate-300 bg-slate-50 px-3 py-2.5">
            <div>
              <div className="text-xs font-medium text-slate-900">Focus Hourly Bars on Work Hours</div>
              <div className="text-[11px] text-slate-500">
                Tracks continuously while PC is on; chart focuses on {schedStart || "10:00"} – {schedEnd || "19:00"}.
              </div>
            </div>
            <input
              type="checkbox"
              className="h-4 w-4 rounded-[2px] border-slate-300 accent-red-600"
              checked={schedOnlyShift}
              onChange={(e) => setSchedOnlyShift(e.target.checked)}
            />
          </label>

          <FormField id="sched-goal" label="Daily Productive Goal (Hours)">
            <Input
              id="sched-goal"
              type="number"
              step="0.5"
              min="1"
              max="16"
              value={schedGoalHours}
              onChange={(e) => setSchedGoalHours(e.target.value)}
            />
          </FormField>

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" onClick={() => setScheduleOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              onClick={() => scheduleMutation.mutate()}
              disabled={scheduleMutation.isPending}
            >
              {scheduleMutation.isPending ? "Saving..." : "Save Schedule"}
            </Button>
          </div>
        </div>
      </Dialog>

      {/* Installed Software Dialog */}
      <Dialog
        open={Boolean(softwareModalDevice)}
        onOpenChange={(open) => {
          if (!open) setSoftwareModalDevice(null);
        }}
        title={`Installed Software — ${softwareModalDevice?.device_name ?? ""}`}
        description="Reported periodically by the Kumaran eTRK Windows background agent."
        size="md"
      >
        <div className="max-h-96 space-y-1 overflow-auto pr-1 text-xs text-slate-700">
          {(softwareModalDevice?.installed_software ?? []).map((sw) => (
            <div key={sw} className="rounded-[3px] border border-slate-200 px-2.5 py-1.5">
              {sw}
            </div>
          ))}
        </div>
      </Dialog>
    </div>
  );
}
