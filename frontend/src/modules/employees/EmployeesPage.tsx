import * as React from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  Clock,
  Download,
  Laptop,
  MonitorCheck,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
  Users,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useUiShellStore } from "@/hooks/useToastStore";
import { ApiClientError } from "@/services/apiClient";
import { employeeService } from "@/services/employeeService";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { DatePicker } from "@/components/ui/date-picker";
import { Drawer } from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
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
import { ConfirmDeleteDialog } from "@/components/shared/ConfirmDeleteDialog";
import { formatDateTimeIST } from "@/lib/utils";
import type { EmployeeDto, ProductivityRuleDto } from "@/types/employee";

function todayIsoLocal(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function formatDurationSeconds(seconds: number): string {
  const clean = Math.max(0, Math.floor(seconds || 0));
  const hrs = Math.floor(clean / 3600);
  const mins = Math.floor((clean % 3600) / 60);
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins}m`;
}

export function calculateShiftHours(startTime: string, endTime: string): string | null {
  const sParts = startTime.split(":");
  const eParts = endTime.split(":");
  if (sParts.length < 2 || eParts.length < 2) return null;
  const sh = Number(sParts[0]);
  const sm = Number(sParts[1]);
  const eh = Number(eParts[0]);
  const em = Number(eParts[1]);
  if (![sh, sm, eh, em].every(Number.isFinite)) return null;
  let mins = eh * 60 + em - (sh * 60 + sm);
  if (mins <= 0) mins += 24 * 60;
  return (mins / 60).toFixed(2);
}

function statusBadgeVariant(status: EmployeeDto["live_status"]): "success" | "warning" | "neutral" | "default" {
  if (status === "active") return "success";
  if (status === "idle") return "warning";
  if (status === "off_shift") return "default";
  return "neutral";
}

function statusLabel(status: EmployeeDto["live_status"]): string {
  if (status === "active") return "Working";
  if (status === "idle") return "Not Working";
  if (status === "off_shift") return "Off Shift";
  return "Offline";
}

function ruleCategoryLabel(cat: ProductivityRuleDto["category"]): string {
  if (cat === "productive") return "Working";
  if (cat === "unproductive") return "Time Wasting";
  return "Not Working";
}

export function EmployeesPage(): React.ReactElement {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const addToast = useUiShellStore((s) => s.addToast);

  const canManage =
    Boolean(user?.is_owner_admin) ||
    Boolean(user?.can_manage_employees) ||
    Boolean(user?.permissions.includes("employees.manage"));

  const [selectedDate, setSelectedDate] = React.useState<string>(() => todayIsoLocal());
  const [searchText, setSearchText] = React.useState("");
  const [departmentFilter, setDepartmentFilter] = React.useState("");

  // Add / Edit Employee drawer
  const [empDrawerOpen, setEmpDrawerOpen] = React.useState(false);
  const [editingEmployee, setEditingEmployee] = React.useState<EmployeeDto | null>(null);
  const [empCode, setEmpCode] = React.useState("");
  const [fullName, setFullName] = React.useState("");
  const [department, setDepartment] = React.useState("Design");
  const [designation, setDesignation] = React.useState("Office Staff");
  const [email, setEmail] = React.useState("");
  const [phone, setPhone] = React.useState("");
  const [workShiftHours, setWorkShiftHours] = React.useState("9.00");
  const [trackOnlyShiftHours, setTrackOnlyShiftHours] = React.useState(true);
  const [shiftStartTime, setShiftStartTime] = React.useState("10:00");
  const [shiftEndTime, setShiftEndTime] = React.useState("19:00");
  const [idleThresholdMin, setIdleThresholdMin] = React.useState("5");
  const [initialDeviceName, setInitialDeviceName] = React.useState("");
  const [empFormError, setEmpFormError] = React.useState<string | null>(null);

  // Rules drawer
  const [rulesDrawerOpen, setRulesDrawerOpen] = React.useState(false);
  const [ruleLabel, setRuleLabel] = React.useState("");
  const [rulePattern, setRulePattern] = React.useState("");
  const [ruleMatchField, setRuleMatchField] = React.useState<"both" | "process_name" | "window_title">("both");
  const [ruleCategory, setRuleCategory] = React.useState<"productive" | "neutral" | "unproductive">("productive");
  const [rulePriority, setRulePriority] = React.useState("30");

  // Delete dialog
  const [deleteTarget, setDeleteTarget] = React.useState<EmployeeDto | null>(null);

  const employeesQuery = useQuery({
    queryKey: ["employees", "list", selectedDate, searchText.trim(), departmentFilter],
    queryFn: () =>
      employeeService.listEmployees({
        date: selectedDate,
        search: searchText.trim() || undefined,
        department: departmentFilter || undefined,
      }),
    refetchInterval: 20_000,
  });

  const rulesQuery = useQuery({
    queryKey: ["employees", "rules"],
    queryFn: () => employeeService.listRules(),
    enabled: rulesDrawerOpen,
  });

  const employees = employeesQuery.data?.results ?? [];
  const teamStats = employeesQuery.data?.team_stats ?? {
    active_count: 0,
    idle_count: 0,
    offline_count: 0,
    total_productive_hours: 0,
    avg_productive_hours: 0,
    team_productivity_score: 0,
  };
  const exeAvailable = employeesQuery.data?.agent_exe_available ?? false;

  const departments = React.useMemo(() => {
    const set = new Set<string>();
    for (const row of employees) {
      if (row.department) set.add(row.department);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [employees]);

  const resetEmpForm = () => {
    setEditingEmployee(null);
    setEmpCode("");
    setFullName("");
    setDepartment("Design");
    setDesignation("Office Staff");
    setEmail("");
    setPhone("");
    setWorkShiftHours("9.00");
    setTrackOnlyShiftHours(true);
    setShiftStartTime("10:00");
    setShiftEndTime("19:00");
    setIdleThresholdMin("5");
    setInitialDeviceName("");
    setEmpFormError(null);
  };

  const openAddDrawer = () => {
    resetEmpForm();
    setEmpDrawerOpen(true);
  };

  const openEditDrawer = (emp: EmployeeDto) => {
    setEditingEmployee(emp);
    setEmpCode(emp.employee_code);
    setFullName(emp.full_name);
    setDepartment(emp.department || "Operations");
    setDesignation(emp.designation || "Office Staff");
    setEmail(emp.email || "");
    setPhone(emp.phone || "");
    setWorkShiftHours(emp.work_shift_hours || "8.00");
    setTrackOnlyShiftHours(Boolean(emp.track_only_shift_hours));
    setShiftStartTime(emp.shift_start_time || "10:00");
    setShiftEndTime(emp.shift_end_time || "19:00");
    setIdleThresholdMin(String(Math.max(1, Math.round((emp.idle_threshold_seconds || 300) / 60))));
    setInitialDeviceName("");
    setEmpFormError(null);
    setEmpDrawerOpen(true);
  };

  const saveEmployeeMutation = useMutation({
    mutationFn: async () => {
      const idleSeconds = Math.max(60, (parseInt(idleThresholdMin, 10) || 5) * 60);
      if (editingEmployee) {
        return employeeService.updateEmployee(editingEmployee.id, {
          employee_code: empCode.trim(),
          full_name: fullName.trim(),
          department: department.trim(),
          designation: designation.trim(),
          email: email.trim(),
          phone: phone.trim(),
          work_shift_hours: workShiftHours,
          track_only_shift_hours: trackOnlyShiftHours,
          shift_start_time: shiftStartTime || "10:00",
          shift_end_time: shiftEndTime || "19:00",
          idle_threshold_seconds: idleSeconds,
        });
      }
      return employeeService.createEmployee({
        employee_code: empCode.trim() || undefined,
        full_name: fullName.trim(),
        department: department.trim() || "Operations",
        designation: designation.trim() || "Office Staff",
        email: email.trim(),
        phone: phone.trim(),
        work_shift_hours: workShiftHours,
        track_only_shift_hours: trackOnlyShiftHours,
        shift_start_time: shiftStartTime || "10:00",
        shift_end_time: shiftEndTime || "19:00",
        idle_threshold_seconds: idleSeconds,
        initial_device_name: initialDeviceName.trim() || undefined,
      });
    },
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ["employees"] });
      addToast({
        title: editingEmployee ? "Employee Updated" : "Employee Added",
        description: editingEmployee
          ? `${fullName.trim()} updated.`
          : `${fullName.trim()} added. Open their profile to download their PC installer ZIP.`,
        variant: "success",
      });
      setEmpDrawerOpen(false);
      resetEmpForm();
      if (!editingEmployee && "employee" in res && res.employee?.id) {
        navigate(`/employees/${res.employee.id}`);
      }
    },
    onError: (err) => {
      setEmpFormError(err instanceof ApiClientError ? err.message : "Could not save employee.");
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => employeeService.deleteEmployee(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["employees"] });
      addToast({
        title: "Employee Archived",
        description: `${deleteTarget?.full_name ?? "Employee"} moved to archive.`,
        variant: "success",
      });
      setDeleteTarget(null);
    },
  });

  const addRuleMutation = useMutation({
    mutationFn: () =>
      employeeService.createRule({
        label: ruleLabel.trim(),
        pattern: rulePattern.trim().toLowerCase(),
        match_field: ruleMatchField,
        category: ruleCategory,
        priority: parseInt(rulePriority, 10) || 30,
        is_active: true,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["employees"] });
      setRuleLabel("");
      setRulePattern("");
      addToast({
        title: "Rule Added & Reclassified",
        description: "Productivity rule saved and applied across recent 7 days.",
        variant: "success",
      });
    },
    onError: (err) => {
      addToast({
        title: "Could not add rule",
        description: err instanceof ApiClientError ? err.message : "Invalid rule fields.",
        variant: "error",
      });
    },
  });

  const deleteRuleMutation = useMutation({
    mutationFn: (id: string) => employeeService.deleteRule(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["employees"] });
    },
  });

  const recalculateMutation = useMutation({
    mutationFn: () => employeeService.recalculateRules(7),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ["employees"] });
      addToast({
        title: "Recalculated",
        description: `Re-classified ${res.reclassified_samples} recent activity sample(s).`,
        variant: "success",
      });
    },
  });

  const handleEmpSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setEmpFormError(null);
    if (!fullName.trim()) {
      setEmpFormError("Employee full name is required.");
      return;
    }
    saveEmployeeMutation.mutate();
  };

  const handleDownloadExe = async () => {
    try {
      await employeeService.downloadAgentExe();
      addToast({
        title: "Downloading Windows Agent EXE",
        description: "Pair it with etrk-config.json from an employee's Enroll PC action.",
        variant: "success",
      });
    } catch (err) {
      addToast({
        title: "Download Failed",
        description: err instanceof Error ? err.message : "EXE not available on server.",
        variant: "error",
      });
    }
  };

  return (
    <div className="flex flex-col space-y-2.5 lg:h-[calc(100dvh-4.25rem)] lg:overflow-hidden">
      {/* Top Toolbar Card matching Pro Office table design */}
      <Card className="shrink-0">
        <div className="flex flex-col gap-2.5 px-3 py-2.5 lg:flex-row lg:flex-wrap lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-60">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <Input
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Search employee, code, dept..."
                className="h-[32px] pl-8 text-xs"
              />
            </div>

            <div className="w-[calc(50%-0.25rem)] sm:w-36">
              <Select
                value={departmentFilter}
                onChange={(e) => setDepartmentFilter(e.target.value)}
                className="h-[32px] text-xs"
                aria-label="Filter by department"
              >
                <option value="">All Departments</option>
                {departments.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </Select>
            </div>

            <div className="w-[calc(50%-0.25rem)] sm:w-36">
              <DatePicker
                value={selectedDate}
                onChange={(val) => setSelectedDate(val || todayIsoLocal())}
                placeholder="Select date"
                clearable={false}
                className="h-[32px] text-xs"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {exeAvailable ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleDownloadExe}
              >
                <Download className="h-3.5 w-3.5" />
                Agent EXE
              </Button>
            ) : null}

            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setRulesDrawerOpen(true)}
            >
              <Settings2 className="h-3.5 w-3.5" />
              eTRK Rules
            </Button>

            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => employeesQuery.refetch()}
              disabled={employeesQuery.isFetching}
            >
              <RefreshCw className={employeesQuery.isFetching ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"} />
              Refresh
            </Button>

            {canManage ? (
              <Button type="button" size="sm" onClick={openAddDrawer}>
                <Plus className="h-3.5 w-3.5" />
                Add Employee
              </Button>
            ) : null}
          </div>
        </div>
      </Card>

      {/* Summary KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="flex items-center justify-between px-3.5 py-2.5">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">Live Status</p>
              <p className="mt-0.5 text-lg font-medium text-slate-900">
                {teamStats.active_count} Working
                <span className="ml-1.5 text-xs font-normal text-slate-500">
                  / {teamStats.idle_count} Not Working
                </span>
              </p>
            </div>
            <div className="flex h-9 w-9 items-center justify-center rounded-[3px] border border-emerald-600/30 bg-emerald-50 text-emerald-700">
              <MonitorCheck className="h-4 w-4" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex items-center justify-between px-3.5 py-2.5">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">Team Working Hours</p>
              <p className="mt-0.5 text-lg font-medium text-slate-900">
                {teamStats.total_productive_hours.toFixed(2)} hrs
              </p>
            </div>
            <div className="flex h-9 w-9 items-center justify-center rounded-[3px] border border-blue-600/30 bg-blue-50 text-blue-700">
              <Clock className="h-4 w-4" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex items-center justify-between px-3.5 py-2.5">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">Team Working %</p>
              <p className="mt-0.5 text-lg font-medium text-slate-900">
                {teamStats.team_productivity_score.toFixed(1)}%
              </p>
            </div>
            <div className="flex h-9 w-9 items-center justify-center rounded-[3px] border border-amber-600/30 bg-amber-50 text-amber-700">
              <Activity className="h-4 w-4" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex items-center justify-between px-3.5 py-2.5">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">Tracked Staff</p>
              <p className="mt-0.5 text-lg font-medium text-slate-900">
                {employees.length} Staff
                <span className="ml-1.5 text-xs font-normal text-slate-500">
                  ({teamStats.offline_count} offline)
                </span>
              </p>
            </div>
            <div className="flex h-9 w-9 items-center justify-center rounded-[3px] border border-slate-300 bg-slate-100 text-slate-700">
              <Users className="h-4 w-4" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Main Employees Table */}
      <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <CardContent className="flex min-h-0 flex-1 flex-col p-0">
          {employeesQuery.isLoading ? (
            <div className="flex flex-1 items-center justify-center py-12">
              <Spinner />
            </div>
          ) : employees.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 px-4 py-12 text-center">
              <Laptop className="h-8 w-8 text-slate-400" />
              <p className="text-sm font-medium text-slate-800">No tracked employees found</p>
              <p className="max-w-md text-xs text-slate-500">
                Add an employee, download their pre-configured Windows eTRK Installer ZIP, and run it once on their PC to track productive hours live.
              </p>
              {canManage ? (
                <Button type="button" size="sm" className="mt-1" onClick={openAddDrawer}>
                  <Plus className="h-3.5 w-3.5" />
                  Add First Employee
                </Button>
              ) : null}
            </div>
          ) : (
            <div className="min-h-0 flex-1 overflow-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[100px]">CODE</TableHead>
                    <TableHead>EMPLOYEE</TableHead>
                    <TableHead>STATUS</TableHead>
                    <TableHead>CURRENT WINDOW / APP</TableHead>
                    <TableHead className="w-[115px]">WORKING</TableHead>
                    <TableHead className="w-[145px]">NOT WORKING / WASTING</TableHead>
                    <TableHead className="w-[85px]">WORK %</TableHead>
                    <TableHead className="w-[140px]">LAST SYNC</TableHead>
                    <TableHead className="w-[130px] text-right">ACTIONS</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {employees.map((emp) => {
                    const summary = emp.today_summary;
                    const notWorkingSec = summary.not_working_seconds ?? (summary.neutral_seconds + summary.idle_seconds);
                    const wastingSec = summary.wasting_seconds ?? summary.unproductive_seconds;
                    return (
                      <TableRow
                        key={emp.id}
                        className="cursor-pointer hover:bg-slate-50"
                        onClick={() => navigate(`/employees/${emp.id}?date=${selectedDate}`)}
                      >
                        <TableCell className="font-mono text-xs text-slate-700">
                          {emp.employee_code}
                        </TableCell>
                        <TableCell>
                          <div className="text-sm font-medium text-slate-900">{emp.full_name}</div>
                          <div className="text-[11px] text-slate-500">
                            {emp.department} · {emp.track_only_shift_hours ? `${emp.shift_start_time}–${emp.shift_end_time}` : "All hours"}
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge variant={statusBadgeVariant(emp.live_status)} dot>
                            {statusLabel(emp.live_status)}
                          </Badge>
                        </TableCell>
                        <TableCell className="max-w-[260px]">
                          <div className="truncate text-xs font-medium text-slate-800">
                            {emp.current_app || "—"}
                          </div>
                          <div className="truncate text-[11px] text-slate-500" title={emp.current_window_title}>
                            {emp.current_window_title &&
                            emp.current_window_title.trim().toLowerCase() !== (emp.current_app || "").trim().toLowerCase()
                              ? emp.current_window_title
                              : `${emp.devices_count} enrolled PC(s)`}
                          </div>
                        </TableCell>
                        <TableCell>
                          <span className="text-xs font-medium text-emerald-700">
                            {formatDurationSeconds(summary.productive_seconds)}
                          </span>
                          <div className="text-[11px] text-slate-500">
                            of {emp.work_shift_hours}h shift
                          </div>
                        </TableCell>
                        <TableCell className="text-xs text-slate-600">
                          <div>{formatDurationSeconds(notWorkingSec)} not working</div>
                          <div className="text-[11px] text-red-600">
                            {formatDurationSeconds(wastingSec)} time wasting
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              summary.productivity_score >= 70
                                ? "success"
                                : summary.productivity_score >= 45
                                  ? "warning"
                                  : "neutral"
                            }
                          >
                            {summary.productivity_score.toFixed(0)}%
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs text-slate-600">
                          {emp.last_seen_at ? formatDateTimeIST(emp.last_seen_at) : "Never synced"}
                        </TableCell>
                        <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                          <div className="inline-flex items-center gap-1.5">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-[28px] px-2.5 text-xs"
                              onClick={() => navigate(`/employees/${emp.id}?date=${selectedDate}`)}
                            >
                              Report
                            </Button>
                            {canManage ? (
                              <>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="h-[28px] w-[28px] p-0"
                                  title="Edit Employee"
                                  onClick={() => openEditDrawer(emp)}
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="h-[28px] w-[28px] p-0 text-red-600 hover:text-red-700"
                                  title="Archive Employee"
                                  onClick={() => setDeleteTarget(emp)}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                              </>
                            ) : null}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Add / Edit Employee Drawer */}
      <Drawer
        open={empDrawerOpen}
        onOpenChange={(open) => {
          setEmpDrawerOpen(open);
          if (!open) resetEmpForm();
        }}
        title={editingEmployee ? `Edit Employee — ${editingEmployee.full_name}` : "Add Tracked Employee"}
        description="Configure work shift hours, idle threshold, and initial PC enrollment for background eTRK tracking."
        size="md"
      >
        <form onSubmit={handleEmpSubmit} className="space-y-3.5" noValidate>
          {empFormError ? (
            <div className="rounded-[3px] border border-red-600 bg-red-50 px-3 py-2 text-xs text-red-800" role="alert">
              {empFormError}
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <FormField id="emp-code" label="Employee Code">
              <Input
                id="emp-code"
                value={empCode}
                onChange={(e) => setEmpCode(e.target.value)}
                placeholder="Auto (EMP-001)"
              />
            </FormField>
            <div className="sm:col-span-2">
              <FormField id="emp-name" label="Full Name" required>
                <Input
                  id="emp-name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="e.g. Rohan Sharma"
                  autoFocus
                />
              </FormField>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField id="emp-dept" label="Department">
              <Input
                id="emp-dept"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                placeholder="e.g. Design, Accounts, Sales"
              />
            </FormField>
            <FormField id="emp-desig" label="Designation">
              <Input
                id="emp-desig"
                value={designation}
                onChange={(e) => setDesignation(e.target.value)}
                placeholder="e.g. CorelDRAW Operator"
              />
            </FormField>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField id="emp-email" label="Email">
              <Input
                id="emp-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@adarshbhopal.in"
              />
            </FormField>
            <FormField id="emp-phone" label="Phone">
              <Input
                id="emp-phone"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="10-digit mobile"
              />
            </FormField>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField id="emp-shift" label="Daily Target (Hours)">
              <Input
                id="emp-shift"
                type="number"
                step="0.5"
                min="1"
                max="16"
                value={workShiftHours}
                onChange={(e) => setWorkShiftHours(e.target.value)}
              />
            </FormField>
            <FormField id="emp-idle" label="Idle Cutoff (Minutes)">
              <Input
                id="emp-idle"
                type="number"
                min="1"
                max="60"
                value={idleThresholdMin}
                onChange={(e) => setIdleThresholdMin(e.target.value)}
              />
            </FormField>
          </div>

          <div className="rounded-[3px] border border-slate-300 bg-slate-50 p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-800">Working Hours Schedule</span>
              <span className="text-[11px] text-slate-500">
                {trackOnlyShiftHours ? "Focus tracking on this window" : "Tracking all hours"}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <FormField id="emp-start-time" label="Work From (Start Time)" required>
                <Input
                  id="emp-start-time"
                  type="time"
                  value={shiftStartTime}
                  onChange={(e) => {
                    const next = e.target.value;
                    setShiftStartTime(next);
                    const hrs = calculateShiftHours(next, shiftEndTime);
                    if (hrs) setWorkShiftHours(hrs);
                  }}
                />
              </FormField>
              <FormField id="emp-end-time" label="Work To (End Time)" required>
                <Input
                  id="emp-end-time"
                  type="time"
                  value={shiftEndTime}
                  onChange={(e) => {
                    const next = e.target.value;
                    setShiftEndTime(next);
                    const hrs = calculateShiftHours(shiftStartTime, next);
                    if (hrs) setWorkShiftHours(hrs);
                  }}
                />
              </FormField>
            </div>

            <label className="flex cursor-pointer items-center justify-between gap-2 border-t border-slate-200 pt-2">
              <div>
                <div className="text-xs font-medium text-slate-800">Focus Hourly Bars on Work Hours</div>
                <div className="text-[11px] text-slate-500">
                  Tracks continuously while PC is on; chart highlights {shiftStartTime || "10:00"} – {shiftEndTime || "19:00"}.
                </div>
              </div>
              <input
                type="checkbox"
                className="h-4 w-4 rounded-[2px] border-slate-300 accent-red-600"
                checked={trackOnlyShiftHours}
                onChange={(e) => setTrackOnlyShiftHours(e.target.checked)}
              />
            </label>
          </div>

          {!editingEmployee ? (
            <FormField
              id="emp-device"
              label="First Windows PC Name (Optional)"
              hint="Automatically enrolls a PC so you can immediately download its ready-to-install eTRK ZIP."
            >
              <Input
                id="emp-device"
                value={initialDeviceName}
                onChange={(e) => setInitialDeviceName(e.target.value)}
                placeholder="e.g. Design-PC-01"
              />
            </FormField>
          ) : null}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setEmpDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saveEmployeeMutation.isPending}>
              {saveEmployeeMutation.isPending ? "Saving..." : editingEmployee ? "Save Changes" : "Save & Enroll PC"}
            </Button>
          </div>
        </form>
      </Drawer>

      {/* Activity Rules Drawer */}
      <Drawer
        open={rulesDrawerOpen}
        onOpenChange={setRulesDrawerOpen}
        title="Activity Classification Rules"
        description="Assign apps and website titles into Working, Not Working, or Time Wasting."
        size="lg"
      >
        <div className="space-y-4">
          {canManage ? (
            <div className="rounded-[3px] border border-slate-300 bg-slate-50 p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-medium text-slate-800">Add Custom App / Site Rule</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => recalculateMutation.mutate()}
                  disabled={recalculateMutation.isPending}
                >
                  <RefreshCw className={recalculateMutation.isPending ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"} />
                  Recalculate Last 7 Days
                </Button>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                <div className="sm:col-span-3">
                  <Input
                    value={ruleLabel}
                    onChange={(e) => setRuleLabel(e.target.value)}
                    placeholder="Label (e.g. Canva)"
                  />
                </div>
                <div className="sm:col-span-3">
                  <Input
                    value={rulePattern}
                    onChange={(e) => setRulePattern(e.target.value)}
                    placeholder="Match text (e.g. canva)"
                  />
                </div>
                <div className="sm:col-span-2">
                  <Select
                    value={ruleMatchField}
                    onChange={(e) => setRuleMatchField(e.target.value as ProductivityRuleDto["match_field"])}
                  >
                    <option value="both">App & Title</option>
                    <option value="process_name">Process</option>
                    <option value="window_title">Window Title</option>
                  </Select>
                </div>
                <div className="sm:col-span-2">
                  <Select
                    value={ruleCategory}
                    onChange={(e) => setRuleCategory(e.target.value as ProductivityRuleDto["category"])}
                  >
                    <option value="productive">Working</option>
                    <option value="neutral">Not Working</option>
                    <option value="unproductive">Time Wasting</option>
                  </Select>
                </div>
                <div className="sm:col-span-1">
                  <Input
                    type="number"
                    min="1"
                    max="999"
                    value={rulePriority}
                    onChange={(e) => setRulePriority(e.target.value)}
                    title="Priority (lower runs first)"
                  />
                </div>
                <div className="sm:col-span-1 flex justify-end">
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => addRuleMutation.mutate()}
                    disabled={!ruleLabel.trim() || !rulePattern.trim() || addRuleMutation.isPending}
                  >
                    Add
                  </Button>
                </div>
              </div>
            </div>
          ) : null}

          {rulesQuery.isLoading ? (
            <div className="flex justify-center py-8">
              <Spinner />
            </div>
          ) : (
            <div className="overflow-hidden rounded-[3px] border border-slate-300">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[65px]">PRI</TableHead>
                    <TableHead>LABEL</TableHead>
                    <TableHead>PATTERN</TableHead>
                    <TableHead>MATCH</TableHead>
                    <TableHead>TYPE</TableHead>
                    {canManage ? <TableHead className="w-[60px] text-right">DEL</TableHead> : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(rulesQuery.data?.results ?? []).map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="text-xs text-slate-500">{r.priority}</TableCell>
                      <TableCell className="text-xs font-medium text-slate-900">{r.label}</TableCell>
                      <TableCell className="font-mono text-xs text-slate-700">{r.pattern}</TableCell>
                      <TableCell className="text-xs text-slate-600">{r.match_field}</TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            r.category === "productive"
                              ? "success"
                              : r.category === "unproductive"
                                ? "destructive"
                                : "neutral"
                          }
                        >
                          {ruleCategoryLabel(r.category)}
                        </Badge>
                      </TableCell>
                      {canManage ? (
                        <TableCell className="text-right">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-[28px] w-[28px] p-0 text-red-600"
                            onClick={() => deleteRuleMutation.mutate(r.id)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </TableCell>
                      ) : null}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </div>
      </Drawer>

      <ConfirmDeleteDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title="Archive Employee"
        description="Archive this employee from active tracking. Historical activity logs are preserved."
        targetName={deleteTarget?.full_name}
        isPending={deleteMutation.isPending}
        requirePin={false}
        onConfirm={() => {
          if (deleteTarget) deleteMutation.mutate(deleteTarget.id);
        }}
      />
    </div>
  );
}
