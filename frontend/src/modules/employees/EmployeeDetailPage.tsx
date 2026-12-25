import * as React from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AppWindow,
  ArrowLeft,
  CalendarDays,
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  Laptop,
  MonitorCheck,
  Plus,
  RefreshCw,
  RotateCw,
  Trash2,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useUiShellStore } from "@/hooks/useToastStore";
import { ApiClientError } from "@/services/apiClient";
import { employeeService } from "@/services/employeeService";
import { calculateShiftHours, formatDurationSeconds } from "@/modules/employees/EmployeesPage";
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
import type { ActivityCategory, DeviceEnrollmentResponse, EmployeeDeviceDto } from "@/types/employee";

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

function categoryVariant(cat: ActivityCategory): "success" | "destructive" | "warning" | "neutral" {
  if (cat === "productive") return "success";
  if (cat === "unproductive") return "destructive";
  if (cat === "idle") return "warning";
  return "neutral";
}

function statusBadgeVariant(status: string): "success" | "warning" | "default" | "neutral" {
  if (status === "active") return "success";
  if (status === "idle") return "warning";
  if (status === "off_shift") return "default";
  return "neutral";
}

function statusLabel(status: string): string {
  if (status === "active") return "Active Now";
  if (status === "idle") return "Idle";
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
  const [chartScope, setChartScope] = React.useState<"shift" | "active" | "all">("shift");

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

  return (
    <div className="space-y-3 pb-6">
      {/* Clean Top Toolbar Card matching Pro Office pages */}
      <Card className="overflow-hidden">
        <div className="flex flex-col gap-3 px-3.5 py-3 lg:flex-row lg:items-center lg:justify-between">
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
                {employee.department} · {employee.designation} ·{" "}
                {employee.track_only_shift_hours
                  ? `Work Hours ${employee.shift_start_time}–${employee.shift_end_time}`
                  : "All Hours"}{" "}
                · Idle {Math.round(employee.idle_threshold_seconds / 60)}m
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="w-full sm:w-36">
              <DatePicker
                value={selectedDate}
                onChange={(next) => {
                  if (next) {
                    setSearchParams({ date: next, month: next.slice(0, 7) });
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
              onClick={() => reportQuery.refetch()}
              disabled={reportQuery.isFetching}
            >
              <RefreshCw className={reportQuery.isFetching ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"} />
              Refresh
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
      </Card>

      {/* SECTION 1: DAILY PRODUCTIVITY */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
          <div className="flex items-center gap-1.5 text-sm font-medium text-slate-800">
            <Clock className="h-4 w-4 text-slate-500" />
            <span>Daily Productivity ({selectedDate})</span>
          </div>
          <span className="text-xs text-slate-500">Daily Target: {employee.work_shift_hours}h</span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="px-4 py-3.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium uppercase tracking-wider text-slate-500">Productive</span>
                <MonitorCheck className="h-4 w-4 text-emerald-600" />
              </div>
              <p className="mt-1.5 text-xl font-medium text-emerald-700">
                {formatDurationSeconds(summary.productive_seconds)}
              </p>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-[2px] bg-slate-200">
                <div className="h-full bg-emerald-600" style={{ width: `${goalPct}%` }} />
              </div>
              <p className="mt-1.5 text-xs text-slate-500">{goalPct}% of daily goal</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="px-4 py-3.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium uppercase tracking-wider text-slate-500">Focus Score</span>
                <Activity className="h-4 w-4 text-blue-600" />
              </div>
              <p className="mt-1.5 text-xl font-medium text-slate-900">
                {summary.productivity_score.toFixed(1)}%
              </p>
              <p className="mt-1.5 text-xs text-slate-500">
                Active {formatDurationSeconds(summary.total_active_seconds)} · Neutral{" "}
                {formatDurationSeconds(summary.neutral_seconds)}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="px-4 py-3.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium uppercase tracking-wider text-slate-500">Unprod &amp; Idle</span>
                <Clock className="h-4 w-4 text-amber-600" />
              </div>
              <p className="mt-1.5 text-xl font-medium text-slate-900">
                {formatDurationSeconds(summary.unproductive_seconds)}{" "}
                <span className="text-xs font-normal text-slate-500">
                  / {formatDurationSeconds(summary.idle_seconds)} idle
                </span>
              </p>
              <p className="mt-1.5 text-xs text-slate-500">
                Total Tracked {formatDurationSeconds(summary.total_tracked_seconds)}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="px-4 py-3.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium uppercase tracking-wider text-slate-500">Current Window</span>
                <Laptop className="h-4 w-4 text-slate-600" />
              </div>
              <p className="mt-1.5 truncate text-base font-medium text-slate-900">
                {employee.current_app || "No active app"}
              </p>
              <p className="mt-1 truncate text-xs text-slate-500" title={distinctWindowSubtitle}>
                {distinctWindowSubtitle}
              </p>
            </CardContent>
          </Card>
        </div>

        {/* Full-width Spacious Hourly Activity Breakdown Chart (Focused on Active / Shift Hours) */}
        <Card className="overflow-hidden">
          <CardHeader className="flex flex-col gap-2 border-b border-slate-200 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="text-xs font-medium uppercase tracking-wide text-slate-800">
                Hourly Activity Breakdown
              </CardTitle>
              <CardDescription className="text-xs text-slate-500">
                {chartScope === "shift" && employee.track_only_shift_hours
                  ? `Showing configured work hours (${employee.shift_start_time} – ${employee.shift_end_time})`
                  : chartScope === "active"
                    ? "Showing active tracked hours today"
                    : "Showing full 24-hour timeline"}
              </CardDescription>
            </div>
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
                  chartScope === "active" || (!employee.track_only_shift_hours && chartScope === "shift")
                    ? "rounded-[2px] bg-white px-2.5 py-1 font-medium text-slate-900 shadow-xs"
                    : "px-2.5 py-1 text-slate-600 hover:text-slate-900"
                }
              >
                Active Hours
              </button>
              <button
                type="button"
                onClick={() => setChartScope("all")}
                className={
                  chartScope === "all"
                    ? "rounded-[2px] bg-white px-2.5 py-1 font-medium text-slate-900 shadow-xs"
                    : "px-2.5 py-1 text-slate-600 hover:text-slate-900"
                }
              >
                24h
              </button>
            </div>
          </CardHeader>
          <CardContent className="p-4">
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
                // If active samples exist outside shift too and shift has none yet, still include active hours gracefully
                visibleBuckets = anyInShift
                  ? shiftOnly
                  : hourly_breakdown.filter(
                      (b) =>
                        isHourInShift(b.hour) ||
                        b.productive_seconds + b.neutral_seconds + b.unproductive_seconds + b.idle_seconds > 0,
                    );
              } else if (effectiveScope === "active") {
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

              const localMax = Math.max(
                60,
                ...visibleBuckets.map(
                  (b) => b.productive_seconds + b.neutral_seconds + b.unproductive_seconds + b.idle_seconds,
                ),
              );

              return (
                <>
                  <div className="flex h-56 items-end gap-2 overflow-x-auto pb-1 sm:h-64">
                    {visibleBuckets.map((b) => {
                      const prodPct = (b.productive_seconds / localMax) * 100;
                      const neutPct = (b.neutral_seconds / localMax) * 100;
                      const unprodPct = (b.unproductive_seconds / localMax) * 100;
                      const idlePct = (b.idle_seconds / localMax) * 100;
                      const totalMin = Math.round(
                        (b.productive_seconds + b.neutral_seconds + b.unproductive_seconds + b.idle_seconds) / 60,
                      );
                      return (
                        <div
                          key={b.hour}
                          className="flex h-full min-w-[28px] flex-1 flex-col items-center justify-end"
                          title={`${String(b.hour).padStart(2, "0")}:00 — ${totalMin}m tracked (${Math.round(b.productive_seconds / 60)}m productive)`}
                        >
                          <span className="mb-1 text-[10px] text-slate-500">
                            {totalMin > 0 ? `${totalMin}m` : ""}
                          </span>
                          <div className="flex w-full max-w-[44px] flex-1 flex-col justify-end overflow-hidden rounded-[2px] border border-slate-200/70 bg-slate-100">
                            <div className="bg-amber-400" style={{ height: `${idlePct}%` }} />
                            <div className="bg-red-500" style={{ height: `${unprodPct}%` }} />
                            <div className="bg-slate-400" style={{ height: `${neutPct}%` }} />
                            <div className="bg-emerald-600" style={{ height: `${prodPct}%` }} />
                          </div>
                          <span className="mt-1.5 text-[11px] font-medium text-slate-600">
                            {String(b.hour).padStart(2, "0")}:00
                          </span>
                        </div>
                      );
                    })}
                  </div>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                    <div className="flex flex-wrap gap-4">
                      <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-[2px] bg-emerald-600" /> Productive</span>
                      <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-[2px] bg-slate-400" /> Neutral</span>
                      <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-[2px] bg-red-500" /> Unproductive</span>
                      <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-[2px] bg-amber-400" /> Idle</span>
                    </div>
                    <span className="text-[11px] text-slate-400">
                      Tracks continuously whenever PC is on
                    </span>
                  </div>
                </>
              );
            })()}
          </CardContent>
        </Card>

        {/* Larger Side-by-Side Top Apps & Recent Activity Samples */}
        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
          <Card className="overflow-hidden">
            <CardHeader className="border-b border-slate-200 px-4 py-3">
              <CardTitle className="text-xs font-medium uppercase tracking-wide text-slate-800">
                Top Apps &amp; Websites ({top_apps.length})
              </CardTitle>
            </CardHeader>
            <CardContent className="max-h-80 overflow-auto p-0">
              {top_apps.length === 0 ? (
                <p className="px-4 py-10 text-center text-xs text-slate-500">No app usage yet.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>APP / SITE</TableHead>
                      <TableHead>CATEGORY</TableHead>
                      <TableHead>TIME</TableHead>
                      <TableHead>SHARE</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {top_apps.map((app) => (
                      <TableRow key={`${app.app}-${app.category}`}>
                        <TableCell className="text-xs font-medium text-slate-900">{app.app}</TableCell>
                        <TableCell>
                          <Badge variant={categoryVariant(app.category)}>{app.category}</Badge>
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

          <Card className="overflow-hidden">
            <CardHeader className="border-b border-slate-200 px-4 py-3">
              <CardTitle className="text-xs font-medium uppercase tracking-wide text-slate-800">
                Recent Activity Samples ({recent_samples.length})
              </CardTitle>
            </CardHeader>
            <CardContent className="max-h-80 overflow-auto p-0">
              {recent_samples.length === 0 ? (
                <p className="px-4 py-10 text-center text-xs text-slate-500">Waiting for sync...</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>TIME</TableHead>
                      <TableHead>ACTIVITY</TableHead>
                      <TableHead>STATUS</TableHead>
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
                          <Badge variant={categoryVariant(s.category)}>{s.category}</Badge>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* SECTION 2 & 3: SEPARATE LARGER WEEKLY AND MONTHLY PRODUCTIVITY SECTIONS */}
      <div className="grid grid-cols-1 gap-3.5 xl:grid-cols-2">
        {/* Weekly Productivity Section */}
        <Card className="overflow-hidden">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 border-b border-slate-200 px-3.5 py-2.5">
            <div className="flex items-center gap-2">
              <CalendarRange className="h-4 w-4 text-blue-600" />
              <div>
                <CardTitle className="text-xs font-medium uppercase tracking-wide text-slate-800">
                  Weekly Productivity
                </CardTitle>
                <CardDescription className="text-[11px] text-slate-500">
                  {weekly_report.label}
                </CardDescription>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant={weekly_report.productivity_score >= 70 ? "success" : "neutral"}>
                {weekly_report.productivity_score.toFixed(0)}% Focus
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            <div className="grid grid-cols-3 divide-x divide-slate-200 border-b border-slate-200 bg-slate-50/70 text-center">
              <div className="px-2 py-2">
                <p className="text-[10px] uppercase tracking-wide text-slate-500">Productive</p>
                <p className="text-sm font-medium text-emerald-700">{weekly_report.productive_hours.toFixed(2)}h</p>
              </div>
              <div className="px-2 py-2">
                <p className="text-[10px] uppercase tracking-wide text-slate-500">Active Days</p>
                <p className="text-sm font-medium text-slate-900">{weekly_report.days_active} / 7</p>
              </div>
              <div className="px-2 py-2">
                <p className="text-[10px] uppercase tracking-wide text-slate-500">Unprod / Idle</p>
                <p className="text-sm font-medium text-slate-700">
                  {formatDurationSeconds(weekly_report.unproductive_seconds)} / {formatDurationSeconds(weekly_report.idle_seconds)}
                </p>
              </div>
            </div>

            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>DAY</TableHead>
                  <TableHead>PRODUCTIVE</TableHead>
                  <TableHead>UNPROD / IDLE</TableHead>
                  <TableHead>SCORE</TableHead>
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
                      <TableCell className="text-xs font-medium text-slate-800">
                        <span>{pt.day_label || ""}</span>{" "}
                        <span className="font-normal text-slate-500">{pt.date.slice(5)}</span>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <span className="w-11 text-xs text-emerald-700">{pt.productive_hours.toFixed(2)}h</span>
                          <div className="h-1.5 flex-1 overflow-hidden rounded-[2px] bg-slate-200">
                            <div className="h-full bg-emerald-600" style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="text-xs text-slate-600">
                        {pt.unproductive_hours.toFixed(1)}h / {pt.idle_hours.toFixed(1)}h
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

        {/* Monthly Productivity Section */}
        <Card className="overflow-hidden">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 border-b border-slate-200 px-3.5 py-2.5">
            <div className="flex items-center gap-2">
              <CalendarDays className="h-4 w-4 text-emerald-600" />
              <div>
                <CardTitle className="text-xs font-medium uppercase tracking-wide text-slate-800">
                  Monthly Productivity
                </CardTitle>
                <CardDescription className="text-[11px] text-slate-500">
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
                onClick={() =>
                  setSearchParams({ date: selectedDate, month: shiftMonthString(selectedMonth, -1) })
                }
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-[28px] w-[28px] p-0"
                title="Next month"
                onClick={() =>
                  setSearchParams({ date: selectedDate, month: shiftMonthString(selectedMonth, 1) })
                }
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
              <Badge variant={monthly_report.productivity_score >= 70 ? "success" : "neutral"}>
                {monthly_report.productivity_score.toFixed(0)}% Focus
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            <div className="grid grid-cols-3 divide-x divide-slate-200 border-b border-slate-200 bg-slate-50/70 text-center">
              <div className="px-2 py-2">
                <p className="text-[10px] uppercase tracking-wide text-slate-500">Productive</p>
                <p className="text-sm font-medium text-emerald-700">{monthly_report.productive_hours.toFixed(2)}h</p>
              </div>
              <div className="px-2 py-2">
                <p className="text-[10px] uppercase tracking-wide text-slate-500">Days Tracked</p>
                <p className="text-sm font-medium text-slate-900">{monthly_report.days_active} days</p>
              </div>
              <div className="px-2 py-2">
                <p className="text-[10px] uppercase tracking-wide text-slate-500">Unprod / Idle</p>
                <p className="text-sm font-medium text-slate-700">
                  {formatDurationSeconds(monthly_report.unproductive_seconds)} / {formatDurationSeconds(monthly_report.idle_seconds)}
                </p>
              </div>
            </div>

            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>WEEK</TableHead>
                  <TableHead>DAYS</TableHead>
                  <TableHead>PRODUCTIVE</TableHead>
                  <TableHead>UNPROD / IDLE</TableHead>
                  <TableHead>SCORE</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {monthly_report.weeks.map((wk) => (
                  <TableRow
                    key={wk.start_date}
                    className="cursor-pointer hover:bg-slate-50"
                    onClick={() => setSearchParams({ date: wk.start_date, month: monthly_report.month })}
                  >
                    <TableCell className="text-xs font-medium text-slate-800">{wk.week_label}</TableCell>
                    <TableCell className="text-xs text-slate-600">{wk.days_active}d</TableCell>
                    <TableCell className="text-xs text-emerald-700">{wk.productive_hours.toFixed(2)}h</TableCell>
                    <TableCell className="text-xs text-slate-600">
                      {wk.unproductive_hours.toFixed(1)}h / {wk.idle_hours.toFixed(1)}h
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

      {/* Registered Windows PCs */}
      <Card className="overflow-hidden">
        <CardHeader className="flex flex-row items-center justify-between space-y-0 border-b border-slate-200 px-3.5 py-2.5">
          <div>
            <CardTitle className="text-xs font-medium uppercase tracking-wide text-slate-800">
              Registered Windows PCs ({devices.length})
            </CardTitle>
          </div>
        </CardHeader>
        <CardContent className="p-0">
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
