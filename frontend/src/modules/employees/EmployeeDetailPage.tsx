import * as React from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AppWindow,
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
import { formatDurationSeconds } from "@/modules/employees/EmployeesPage";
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
import { PageHeader } from "@/components/shared/PageHeader";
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

function categoryVariant(cat: ActivityCategory): "success" | "destructive" | "warning" | "neutral" {
  if (cat === "productive") return "success";
  if (cat === "unproductive") return "destructive";
  if (cat === "idle") return "warning";
  return "neutral";
}

export function EmployeeDetailPage(): React.ReactElement {
  const { employeeId } = useParams<{ employeeId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const addToast = useUiShellStore((s) => s.addToast);

  const canManage =
    Boolean(user?.is_owner_admin) ||
    Boolean(user?.can_manage_employees) ||
    Boolean(user?.permissions.includes("employees.manage"));

  const selectedDate = searchParams.get("date") || todayIsoLocal();

  // Enroll PC Dialog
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

  const reportQuery = useQuery({
    queryKey: ["employees", "report", employeeId, selectedDate],
    queryFn: () =>
      employeeService.getEmployeeReport(employeeId!, {
        date: selectedDate,
        days: 7,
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
        title: "Token Rotated",
        description: "Previous agent token revoked. Download a fresh Installer ZIP to reconnect the PC.",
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

  const { employee, devices, hourly_breakdown, top_apps, trend, recent_samples } = report;
  const summary = employee.today_summary;
  const targetSeconds = Math.max(1, Math.round(parseFloat(employee.work_shift_hours || "8") * 3600));
  const goalPct = Math.min(100, Math.round((summary.productive_seconds / targetSeconds) * 100));

  const maxHourlyTotal = Math.max(
    60,
    ...hourly_breakdown.map(
      (b) => b.productive_seconds + b.neutral_seconds + b.unproductive_seconds + b.idle_seconds,
    ),
  );

  return (
    <div className="space-y-3 pb-6">
      <PageHeader
        backLink={{ to: "/employees", label: "Back to Employees" }}
        title={`${employee.full_name} (${employee.employee_code})`}
        subtitle={`${employee.department} · ${employee.designation} · ${employee.track_only_shift_hours ? `Tracking Window: ${employee.shift_start_time}–${employee.shift_end_time}` : "Tracking: All Hours"} · Goal: ${employee.work_shift_hours}h`}
        badge={
          <Badge
            variant={
              employee.live_status === "active"
                ? "success"
                : employee.live_status === "idle"
                  ? "warning"
                  : employee.live_status === "off_shift"
                    ? "default"
                    : "neutral"
            }
            dot
          >
            {employee.live_status === "active"
              ? "Active Now"
              : employee.live_status === "idle"
                ? "Idle"
                : employee.live_status === "off_shift"
                  ? "Off Shift"
                  : "Offline"}
          </Badge>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-36">
              <DatePicker
                value={selectedDate}
                onChange={(next) => {
                  if (next) setSearchParams({ date: next });
                }}
                clearable={false}
                className="h-[32px] text-xs"
              />
            </div>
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
              <>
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
                  Tracking Hours
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    setEnrolledBundleInfo(null);
                    setEnrollOpen(true);
                  }}
                >
                  <Plus className="h-3.5 w-3.5" />
                  Enroll Windows PC
                </Button>
              </>
            ) : null}
          </div>
        }
      />

      {/* Daily Summary KPI Cards */}
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <Card>
          <CardContent className="px-3.5 py-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500">Productive Time</span>
              <MonitorCheck className="h-4 w-4 text-emerald-600" />
            </div>
            <p className="mt-1 text-xl font-medium text-emerald-700">
              {formatDurationSeconds(summary.productive_seconds)}
            </p>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-[2px] bg-slate-200">
              <div className="h-full bg-emerald-600" style={{ width: `${goalPct}%` }} />
            </div>
            <p className="mt-1 text-[11px] text-slate-500">{goalPct}% of {employee.work_shift_hours}h goal</p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="px-3.5 py-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500">Focus Score</span>
              <Activity className="h-4 w-4 text-blue-600" />
            </div>
            <p className="mt-1 text-xl font-medium text-slate-900">
              {summary.productivity_score.toFixed(1)}%
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              Active {formatDurationSeconds(summary.total_active_seconds)} · Neutral{" "}
              {formatDurationSeconds(summary.neutral_seconds)}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="px-3.5 py-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500">Unproductive / Idle</span>
              <Clock className="h-4 w-4 text-amber-600" />
            </div>
            <p className="mt-1 text-xl font-medium text-slate-900">
              {formatDurationSeconds(summary.unproductive_seconds)}{" "}
              <span className="text-xs font-normal text-slate-500">
                / {formatDurationSeconds(summary.idle_seconds)} idle
              </span>
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              Total Tracked: {formatDurationSeconds(summary.total_tracked_seconds)}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="px-3.5 py-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500">Live PC Window</span>
              <Laptop className="h-4 w-4 text-slate-600" />
            </div>
            <p className="mt-1 truncate text-sm font-medium text-slate-900">
              {employee.current_app || "No active app"}
            </p>
            <p className="mt-0.5 truncate text-[11px] text-slate-500" title={employee.current_window_title}>
              {employee.current_window_title || (employee.last_seen_at ? formatDateTimeIST(employee.last_seen_at) : "Waiting for sync")}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Enrolled Windows PCs & 1-Click Installer Downloads */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 border-b border-slate-200 px-4 py-3">
          <div>
            <CardTitle className="text-sm font-medium">Registered Windows PCs (Kumaran eTRK Agent)</CardTitle>
            <CardDescription className="text-xs">
              Click <strong>Download Installer ZIP</strong> to get the compiled <code>AdarshEtrkAgent.exe</code> pre-configured for this PC.
            </CardDescription>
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
                  <TableHead>DEVICE NAME</TableHead>
                  <TableHead>STATUS</TableHead>
                  <TableHead>CURRENT APP</TableHead>
                  <TableHead>OS / AGENT</TableHead>
                  <TableHead>LAST SYNC / IP</TableHead>
                  <TableHead className="text-right">INSTALLER & TOKEN</TableHead>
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
                      <Badge
                        variant={
                          dev.live_status === "active"
                            ? "success"
                            : dev.live_status === "idle"
                              ? "warning"
                              : dev.live_status === "off_shift"
                                ? "default"
                                : "neutral"
                        }
                        dot
                      >
                        {dev.live_status === "off_shift" ? "off shift" : dev.live_status}
                      </Badge>
                    </TableCell>
                    <TableCell className="max-w-[200px] truncate text-xs text-slate-700">
                      {dev.current_app || "—"}
                    </TableCell>
                    <TableCell className="text-xs text-slate-600">
                      <div>{dev.os_version || "Windows"}</div>
                      <div className="text-[11px] text-slate-400">{dev.agent_version || "Not synced yet"}</div>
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
                              title="Revoke old token and issue a new key (requires re-installing ZIP on PC)"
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

      {/* Hourly Activity Timeline & 7-Day Trend */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <Card>
          <CardHeader className="border-b border-slate-200 px-4 py-2.5">
            <CardTitle className="text-sm font-medium">Hourly Productivity Breakdown ({selectedDate})</CardTitle>
          </CardHeader>
          <CardContent className="p-4">
            <div className="flex h-36 items-end gap-1">
              {hourly_breakdown.map((b) => {
                const prodPct = (b.productive_seconds / maxHourlyTotal) * 100;
                const neutPct = (b.neutral_seconds / maxHourlyTotal) * 100;
                const unprodPct = (b.unproductive_seconds / maxHourlyTotal) * 100;
                const idlePct = (b.idle_seconds / maxHourlyTotal) * 100;
                const totalMin = Math.round(
                  (b.productive_seconds + b.neutral_seconds + b.unproductive_seconds + b.idle_seconds) / 60,
                );
                return (
                  <div
                    key={b.hour}
                    className="group flex h-full flex-1 flex-col items-center justify-end"
                    title={`${String(b.hour).padStart(2, "0")}:00 — ${totalMin}m tracked (${Math.round(b.productive_seconds / 60)}m productive)`}
                  >
                    <div className="flex w-full flex-1 flex-col justify-end overflow-hidden rounded-[2px] bg-slate-100">
                      <div className="bg-amber-400" style={{ height: `${idlePct}%` }} />
                      <div className="bg-red-500" style={{ height: `${unprodPct}%` }} />
                      <div className="bg-slate-400" style={{ height: `${neutPct}%` }} />
                      <div className="bg-emerald-600" style={{ height: `${prodPct}%` }} />
                    </div>
                    <span className="mt-1 text-[10px] text-slate-500">
                      {b.hour % 3 === 0 ? String(b.hour).padStart(2, "0") : ""}
                    </span>
                  </div>
                );
              })}
            </div>
            <div className="mt-3 flex flex-wrap gap-3 text-[11px] text-slate-600">
              <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-[2px] bg-emerald-600" /> Productive</span>
              <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-[2px] bg-slate-400" /> Neutral</span>
              <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-[2px] bg-red-500" /> Unproductive</span>
              <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-[2px] bg-amber-400" /> Idle</span>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="border-b border-slate-200 px-4 py-2.5">
            <CardTitle className="text-sm font-medium">7-Day Productive Hours Trend</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>DATE</TableHead>
                  <TableHead>PRODUCTIVE</TableHead>
                  <TableHead>UNPROD</TableHead>
                  <TableHead>IDLE</TableHead>
                  <TableHead>SCORE</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {trend.map((pt) => (
                  <TableRow
                    key={pt.date}
                    className="cursor-pointer hover:bg-slate-50"
                    onClick={() => setSearchParams({ date: pt.date })}
                  >
                    <TableCell className="text-xs font-medium text-slate-800">{pt.date}</TableCell>
                    <TableCell className="text-xs text-emerald-700">{pt.productive_hours.toFixed(2)}h</TableCell>
                    <TableCell className="text-xs text-red-600">{pt.unproductive_hours.toFixed(2)}h</TableCell>
                    <TableCell className="text-xs text-amber-700">{pt.idle_hours.toFixed(2)}h</TableCell>
                    <TableCell>
                      <Badge variant={pt.productivity_score >= 70 ? "success" : "neutral"}>
                        {pt.productivity_score.toFixed(0)}%
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>

      {/* Top Apps & Live Window Log */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <Card>
          <CardHeader className="border-b border-slate-200 px-4 py-2.5">
            <CardTitle className="text-sm font-medium">Top Apps & Websites ({selectedDate})</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {top_apps.length === 0 ? (
              <p className="px-4 py-8 text-center text-xs text-slate-500">No app activity recorded for this date.</p>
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
                      <TableCell className="text-xs text-slate-700">{formatDurationSeconds(app.seconds)}</TableCell>
                      <TableCell className="text-xs text-slate-500">{app.share_percent.toFixed(1)}%</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="border-b border-slate-200 px-4 py-2.5">
            <CardTitle className="text-sm font-medium">Recent Activity Samples ({recent_samples.length})</CardTitle>
          </CardHeader>
          <CardContent className="max-h-96 overflow-auto p-0">
            {recent_samples.length === 0 ? (
              <p className="px-4 py-8 text-center text-xs text-slate-500">Waiting for Windows agent telemetry...</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>TIME</TableHead>
                    <TableHead>WINDOW / PROCESS</TableHead>
                    <TableHead>CATEGORY</TableHead>
                    <TableHead>DUR</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {recent_samples.map((s) => (
                    <TableRow key={s.id}>
                      <TableCell className="whitespace-nowrap text-[11px] text-slate-500">
                        {formatDateTimeIST(s.recorded_at)}
                      </TableCell>
                      <TableCell className="max-w-[230px]">
                        <div className="truncate text-xs font-medium text-slate-800">{s.app_or_domain || s.process_name}</div>
                        <div className="truncate text-[11px] text-slate-500" title={s.window_title}>
                          {s.window_title || s.process_name}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant={categoryVariant(s.category)}>{s.category}</Badge>
                      </TableCell>
                      <TableCell className="text-xs text-slate-600">{s.duration_seconds}s</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>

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
              PC <strong>{enrolledBundleInfo.device.device_name}</strong> is enrolled! Download the ZIP below, extract all files on the employee&apos;s PC, and run <code>Install-Adarsh-Tracker.bat</code>. It installs invisibly, auto-starts on boot, and auto-recovers after Sleep/Wakeup.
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
        title="Tracking Hours Schedule"
        description="When enabled, the background Windows agent stops capturing activity outside these hours."
        size="md"
      >
        <div className="space-y-3.5">
          <label className="flex cursor-pointer items-center justify-between rounded-[3px] border border-slate-300 bg-slate-50 px-3 py-2.5">
            <div>
              <div className="text-xs font-medium text-slate-900">Track Only During Work Hours</div>
              <div className="text-[11px] text-slate-500">Automatically pauses capture outside shift times.</div>
            </div>
            <input
              type="checkbox"
              className="h-4 w-4 rounded-[2px] border-slate-300 accent-red-600"
              checked={schedOnlyShift}
              onChange={(e) => setSchedOnlyShift(e.target.checked)}
            />
          </label>

          {schedOnlyShift ? (
            <div className="grid grid-cols-2 gap-3">
              <FormField id="sched-start" label="Shift Start Time">
                <Input
                  id="sched-start"
                  type="time"
                  value={schedStart}
                  onChange={(e) => setSchedStart(e.target.value)}
                />
              </FormField>
              <FormField id="sched-end" label="Shift End Time">
                <Input
                  id="sched-end"
                  type="time"
                  value={schedEnd}
                  onChange={(e) => setSchedEnd(e.target.value)}
                />
              </FormField>
            </div>
          ) : null}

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
