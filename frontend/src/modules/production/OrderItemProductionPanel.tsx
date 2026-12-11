import * as React from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  Building2,
  Calculator,
  CheckCircle2,
  Clock,
  HardHat,
  History,
  Lock,
  PackageCheck,
  Plus,
  Printer,
  RotateCcw,
  Sliders,
  Wrench,
} from "lucide-react";
import { labourService } from "@/services/labourService";
import { productionService } from "@/services/productionService";
import { ApiClientError } from "@/services/apiClient";
import { useUiShellStore } from "@/hooks/useToastStore";
import { useAuth } from "@/hooks/useAuth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
import { cn, formatDateTimeIST } from "@/lib/utils";
import { getPrintingBadgeVariant } from "@/modules/production/ProductionDashboardPage";
import type { MakingLocation } from "@/types/production";

interface OrderItemProductionPanelProps {
  jobId: string;
  showHistory?: boolean;
  onJobLoaded?: (jobTitle: string) => void;
}

export function OrderItemProductionPanel({
  jobId,
  showHistory = true,
  onJobLoaded,
}: OrderItemProductionPanelProps): React.ReactElement {
  const queryClient = useQueryClient();
  const addToast = useUiShellStore((state) => state.addToast);
  const { hasPermission } = useAuth();
  const canManageProduction = hasPermission("production.manage");
  const prevJobIdRef = React.useRef<string | null>(null);

  const [actionError, setActionError] = React.useState<string | null>(null);

  // Step 1: Printing run form state
  const [runPlannedBatches, setRunPlannedBatches] = React.useState(1);
  const [runPlannedQty, setRunPlannedQty] = React.useState(100);
  const [runActualPrintedQty, setRunActualPrintedQty] = React.useState(100);
  const [runRejectedQty, setRunRejectedQty] = React.useState(0);
  const [runNotes, setRunNotes] = React.useState("");

  // Batch plan override dialog state (Lanyards)
  const [isOverrideOpen, setIsOverrideOpen] = React.useState(false);
  const [overrideBatches, setOverrideBatches] = React.useState(1);
  const [overrideReason, setOverrideReason] = React.useState("");
  const [overrideError, setOverrideError] = React.useState<string | null>(null);

  // Step 2: Making (In Office vs By Labour) state
  const [makingLocation, setMakingLocation] = React.useState<MakingLocation>("");
  const [makingLabourerId, setMakingLabourerId] = React.useState<string>("");
  const [makingNotes, setMakingNotes] = React.useState("");
  const [makingQty, setMakingQty] = React.useState(0);

  const {
    data: job,
    isLoading,
    isError,
  } = useQuery({
    queryKey: ["production", "job", jobId],
    queryFn: () => productionService.getJob(jobId),
    enabled: Boolean(jobId),
  });

  const { data: activeLabourersData } = useQuery({
    queryKey: ["labourers", "active-for-panel"],
    queryFn: () => labourService.listLabourers({ is_active: true }),
    enabled: makingLocation === "by_labour",
  });

  React.useEffect(() => {
    if (!job) return;
    onJobLoaded?.(job.item.item_name);

    if (prevJobIdRef.current !== job.id) {
      prevJobIdRef.current = job.id;
      setMakingLocation(job.making_location || "");
      setMakingLabourerId(job.making_labourer || "");
      setMakingNotes(job.making_notes || "");
      setRunNotes("");
      setActionError(null);
      setOverrideError(null);
    }

    const remainingToPrint = Math.max(
      1,
      job.planned_printing_quantity - job.successful_printed_quantity,
    );
    const defaultBatches =
      job.item.category === "lanyard"
        ? Math.max(1, Math.ceil(remainingToPrint / Math.max(1, job.batch_capacity)))
        : 1;
    const defaultPlannedQty =
      job.item.category === "lanyard"
        ? defaultBatches * job.batch_capacity
        : remainingToPrint;

    setRunPlannedBatches(defaultBatches);
    setRunPlannedQty(defaultPlannedQty);
    setRunActualPrintedQty(defaultPlannedQty);
    setRunRejectedQty(0);

    setOverrideBatches(job.planned_batches);
    setMakingQty(
      job.completed_assembly_quantity > 0
        ? job.completed_assembly_quantity
        : job.required_quantity,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job?.id, job?.printing_runs.length, job?.planned_batches, job?.successful_printed_quantity, job?.making_location]);

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ["production"] });
    void queryClient.invalidateQueries({ queryKey: ["orders"] });
    void queryClient.invalidateQueries({ queryKey: ["labourers"] });
    void queryClient.invalidateQueries({ queryKey: ["labour"] });
  };

  const handleMutationError = (err: unknown) => {
    if (err instanceof ApiClientError) {
      setActionError(err.message);
    } else {
      setActionError("Operation could not be completed. Please try again.");
    }
  };

  // --- Step 1: Printing & Batch Override Mutations ---
  const sendToPrintMutation = useMutation({
    mutationFn: () =>
      productionService.createPrintingRun(jobId, {
        planned_batches: runPlannedBatches,
        planned_quantity: Math.max(1, runPlannedQty),
        actual_printed_quantity: 0,
        rejected_quantity: 0,
        complete_immediately: false,
        notes: runNotes || "Sent for printing",
      }),
    onSuccess: () => {
      setActionError(null);
      invalidateAll();
      addToast({ title: "Sent for Printing", variant: "success" });
    },
    onError: handleMutationError,
  });
  const overridePlanMutation = useMutation({
    mutationFn: () =>
      productionService.overridePrintingPlan(jobId, {
        planned_batches: overrideBatches,
        override_reason: overrideReason,
      }),
    onSuccess: (updated) => {
      setOverrideError(null);
      setIsOverrideOpen(false);
      invalidateAll();
      addToast({
        title: "Printing Batch Plan Updated",
        description: `Plan set to ${updated.planned_batches} batches (${updated.planned_printing_quantity} pcs).`,
        variant: "success",
      });
    },
    onError: (err) => {
      setOverrideError(
        err instanceof ApiClientError ? err.message : "Could not override batch plan.",
      );
    },
  });

  const recordPrintingRunMutation = useMutation({
    mutationFn: () =>
      productionService.createPrintingRun(jobId, {
        planned_batches: runPlannedBatches,
        planned_quantity: runPlannedQty,
        actual_printed_quantity: runActualPrintedQty,
        rejected_quantity: runRejectedQty,
        successful_quantity: Math.max(0, runActualPrintedQty - runRejectedQty),
        complete_immediately: true,
        notes: runNotes,
      }),
    onSuccess: () => {
      setActionError(null);
      setRunNotes("");
      invalidateAll();
      addToast({
        title: "Printing Run Recorded",
        description: "Printing run saved and cumulative production updated.",
        variant: "success",
      });
    },
    onError: handleMutationError,
  });

  const completeInProgressRunMutation = useMutation({
    mutationFn: (run: {
      id: string;
      planned_quantity: number;
      actual_printed_quantity: number;
      rejected_quantity: number;
    }) => {
      const targetActual =
        run.actual_printed_quantity > 0
          ? run.actual_printed_quantity
          : Math.max(1, run.planned_quantity || job?.planned_printing_quantity || job?.required_quantity || 1);
      return productionService.completePrintingRun(run.id, {
        actual_printed_quantity: targetActual,
        rejected_quantity: run.rejected_quantity ?? 0,
        notes: "Completed from production panel.",
      });
    },
    onSuccess: () => {
      setActionError(null);
      invalidateAll();
      addToast({ title: "Printing Run Completed", variant: "success" });
    },
    onError: handleMutationError,
  });

  // --- Step 2: Making (In Office / By Labour) Mutation ---
  const updateMakingMutation = useMutation({
    mutationFn: (payload: {
      making_location?: MakingLocation;
      making_status?: "not_started" | "in_progress" | "completed";
      making_labourer?: string | null;
    }) => {
      const targetLoc = payload.making_location ?? makingLocation;
      const targetLabourer =
        payload.making_labourer !== undefined
          ? payload.making_labourer
          : targetLoc === "by_labour"
            ? makingLabourerId || null
            : null;
      return productionService.updateMaking(jobId, {
        making_location: targetLoc,
        making_status: payload.making_status,
        making_labourer: targetLabourer,
        making_notes: makingNotes,
        completed_quantity: job?.item.category === "lanyard" ? makingQty : undefined,
      });
    },
    onSuccess: (_data, vars) => {
      setActionError(null);
      invalidateAll();
      addToast({
        title:
          vars.making_status === "completed"
            ? "Making Completed — Ready for Dispatch"
            : vars.making_status === "in_progress"
              ? "Making Marked In Progress"
              : vars.making_status === "not_started"
                ? "Making Marked Not Done"
                : "Making Assignment Updated",
        variant: "success",
      });
    },
    onError: handleMutationError,
  });

  const resetPrintingMutation = useMutation({
    mutationFn: () => productionService.updatePrintingStatus(jobId, "not_started"),
    onSuccess: () => {
      setActionError(null);
      invalidateAll();
      addToast({ title: "Printing Marked Not Done", variant: "success" });
    },
    onError: handleMutationError,
  });

  const toggleSplitAssignmentMutation = useMutation({
    mutationFn: ({
      assignmentId,
      status,
    }: {
      assignmentId: string;
      status: "in_progress" | "completed";
    }) => productionService.updateMakingAssignmentStatus(assignmentId, status),
    onSuccess: () => {
      setActionError(null);
      invalidateAll();
      addToast({ title: "Split Making Status Updated", variant: "success" });
    },
    onError: handleMutationError,
  });

  if (isLoading) {
    return (
      <div className="py-10 text-center">
        <Spinner label="Loading production details..." />
      </div>
    );
  }

  if (isError || !job) {
    return (
      <p className="py-6 text-center text-xs text-red-600">
        Unable to load production job details.
      </p>
    );
  }

  const isLanyard = job.item.category === "lanyard";
  const isPrintingDone =
    job.printing_status === "completed" ||
    (job.required_quantity > 0 && job.successful_printed_quantity >= job.required_quantity);
  const previewSuccessfulRunQty = Math.max(
    0,
    (Number.isFinite(runActualPrintedQty) ? runActualPrintedQty : 0) -
      (Number.isFinite(runRejectedQty) ? runRejectedQty : 0),
  );

  return (
    <div className="space-y-5">
      {actionError ? (
        <div
          className="flex items-start gap-2.5 rounded-lg border border-red-300 bg-red-50 p-3.5 text-xs text-red-800"
          role="alert"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <div>
            <p className="font-semibold">Production Validation Notice</p>
            <p className="mt-0.5">{actionError}</p>
          </div>
        </div>
      ) : null}

      {/* Step Timeline + Quantity Strip (No Design Step) */}
      <div className="grid gap-3 sm:grid-cols-3">
        {job.workflow_stages.map((st) => (
          <div
            key={st.key}
            className={`rounded-lg border p-3 ${
              st.is_completed
                ? "border-emerald-300 bg-emerald-50/60 text-emerald-950"
                : st.is_active
                  ? "border-blue-400 bg-blue-50/70 text-blue-950 ring-1 ring-blue-400"
                  : "border-slate-200 bg-slate-50/60 text-slate-600"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold">{st.label}</span>
              {st.is_completed ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : null}
            </div>
            <p className="mt-1 text-xs font-medium opacity-90">{st.status_label}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-[6px] border border-slate-200 bg-white p-3.5">
          <p className="text-[12.5px] font-medium text-slate-500">
            {(job.item.allocated_from_surplus_quantity ?? 0) > 0 ? "Net To Print" : "To Print"}
          </p>
          <p className="mt-1 font-mono text-base font-bold text-slate-900 tabular-nums">
            {job.required_quantity.toLocaleString("en-IN")}
          </p>
          {(job.item.allocated_from_surplus_quantity ?? 0) > 0 ? (
            <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
              {job.item.ordered_quantity.toLocaleString("en-IN")} ordered &minus;{" "}
              {job.item.allocated_from_surplus_quantity} prev
            </p>
          ) : null}
        </div>
        <div className="rounded-[6px] border border-slate-200 bg-white p-3.5">
          <p className="text-[12.5px] font-medium text-slate-500">Good Printed</p>
          <p className="mt-1 font-mono text-base font-bold text-blue-800">
            {job.successful_printed_quantity.toLocaleString("en-IN")}
          </p>
        </div>
        <div className="rounded-[6px] border border-slate-200 bg-white p-3.5">
          <p className="text-[12.5px] font-medium text-slate-500">Printing Waste</p>
          <p className="mt-1 font-mono text-base font-bold text-red-700">
            {job.total_rejected_quantity.toLocaleString("en-IN")}
          </p>
        </div>
        <div className="rounded-[6px] border border-slate-200 bg-white p-3.5">
          <p className="text-[12.5px] font-medium text-slate-500">Remaining in Office</p>
          <p className="mt-1 font-mono text-base font-bold text-amber-800">
            {job.actual_printed_surplus.toLocaleString("en-IN")}
          </p>
        </div>
        <div className="rounded-[6px] border border-slate-200 bg-white p-3.5">
          <p className="text-[12.5px] font-medium text-slate-500">Gone (Dispatched)</p>
          <p className="mt-1 font-mono text-base font-bold text-emerald-800">
            {job.item.dispatched_quantity.toLocaleString("en-IN")} /{" "}
            <span className="text-slate-600">{job.item.ordered_quantity.toLocaleString("en-IN")}</span>
          </p>
        </div>
        <div className="rounded-[6px] border border-slate-200 bg-white p-3.5">
          <p className="text-[12.5px] font-medium text-slate-500">Pending Dispatch</p>
          <p className="mt-1 font-mono text-base font-bold text-slate-900">
            {job.item.remaining_quantity.toLocaleString("en-IN")}
          </p>
        </div>
      </div>

      {/* STEP 1: PRINTING MANAGEMENT */}
      <Card>
        <CardHeader className="py-3.5">
          <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Printer className="h-4 w-4 text-blue-700" />
              Step 1 — Printing ({job.printing_runs.length} runs)
            </CardTitle>
            <div className="flex items-center gap-2">
              {job.printing_status === "not_started" && !job.is_production_completed ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => sendToPrintMutation.mutate()}
                  disabled={!canManageProduction || sendToPrintMutation.isPending}
                  data-testid="panel-send-to-print-btn"
                >
                  Mark Sent to Print
                </Button>
              ) : null}
              {job.printing_status !== "not_started" &&
              !job.is_production_completed &&
              job.item.dispatched_quantity === 0 ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => resetPrintingMutation.mutate()}
                  disabled={!canManageProduction || resetPrintingMutation.isPending}
                >
                  <RotateCcw className="h-3 w-3" />
                  Mark Not Printed
                </Button>
              ) : null}
              <Badge variant={getPrintingBadgeVariant(job.printing_status)}>
                {job.printing_status_label}
              </Badge>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {isLanyard ? (
            <div
              className="rounded-lg border border-blue-200 bg-blue-50/40 p-4"
              data-testid="lanyard-batch-calculator-panel"
            >
              <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
                <div className="flex items-center gap-2">
                  <Calculator className="h-4 w-4 text-blue-700" />
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-blue-950">
                    Lanyard Batch Printing Calculator
                  </h4>
                  {job.is_plan_overridden ? (
                    <Badge variant="warning">Overridden Plan</Badge>
                  ) : (
                    <Badge variant="default">Standard Calculation</Badge>
                  )}
                </div>

                {!job.is_production_completed && canManageProduction ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setOverrideBatches(job.planned_batches);
                      setOverrideReason(job.plan_override_reason || "");
                      setOverrideError(null);
                      setIsOverrideOpen(true);
                    }}
                  >
                    <Sliders className="h-3.5 w-3.5" />
                    Override Batch Plan
                  </Button>
                ) : null}
              </div>

              <div className="mt-3 grid grid-cols-2 gap-3 rounded-md border border-blue-100 bg-white p-3 text-xs sm:grid-cols-6">
                <div>
                  <span className="text-slate-500">Required</span>
                  <p className="mt-0.5 font-mono text-sm font-bold text-slate-900">
                    {job.required_quantity.toLocaleString("en-IN")} pcs
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Size</span>
                  <p className="mt-0.5 font-semibold text-slate-900">
                    {job.item.lanyard_size_option_detail?.name || "16 mm"}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Batch Capacity</span>
                  <p className="mt-0.5 font-mono text-sm font-bold text-blue-800">
                    {job.batch_capacity} pcs / batch
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Planned Batches</span>
                  <p className="mt-0.5 font-mono text-sm font-bold text-slate-900">
                    {job.planned_batches} batches
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Planned Printed Qty</span>
                  <p className="mt-0.5 font-mono text-sm font-bold text-blue-900">
                    {job.planned_printing_quantity.toLocaleString("en-IN")} pcs
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Expected Surplus</span>
                  <p className="mt-0.5 font-mono text-sm font-bold text-amber-800">
                    {job.expected_surplus_quantity.toLocaleString("en-IN")} pcs
                  </p>
                </div>
              </div>
            </div>
          ) : null}

          {!job.is_production_completed && !isPrintingDone ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-700">
                Record Printing Run
              </h4>

              <div
                className={`mt-3 grid items-end gap-3 sm:grid-cols-2 ${isLanyard ? "lg:grid-cols-6" : "lg:grid-cols-5"}`}
              >
                {isLanyard ? (
                  <FormField id="run-planned-batches" label="Planned Batches">
                    <Input
                      id="run-planned-batches"
                      type="number"
                      min={1}
                      value={Number.isFinite(runPlannedBatches) ? runPlannedBatches : 1}
                      onChange={(e) => {
                        const parsed = parseInt(e.target.value, 10);
                        const b = Number.isNaN(parsed) ? 1 : Math.max(1, parsed);
                        setRunPlannedBatches(b);
                        const calcQty = b * job.batch_capacity;
                        setRunPlannedQty(calcQty);
                        setRunActualPrintedQty(calcQty);
                      }}
                    />
                  </FormField>
                ) : null}

                <FormField id="run-planned-qty" label="Planned Qty">
                  <Input
                    id="run-planned-qty"
                    type="number"
                    min={1}
                    value={Number.isFinite(runPlannedQty) ? runPlannedQty : 0}
                    onChange={(e) => {
                      const parsed = parseInt(e.target.value, 10);
                      setRunPlannedQty(Number.isNaN(parsed) ? 0 : Math.max(0, parsed));
                    }}
                  />
                </FormField>

                <FormField id="run-actual-qty" label="Gross Printed Qty" required>
                  <Input
                    id="run-actual-qty"
                    type="number"
                    min={1}
                    value={Number.isFinite(runActualPrintedQty) ? runActualPrintedQty : 0}
                    onChange={(e) => {
                      const parsed = parseInt(e.target.value, 10);
                      setRunActualPrintedQty(Number.isNaN(parsed) ? 0 : Math.max(0, parsed));
                    }}
                  />
                </FormField>

                <FormField id="run-rejected-qty" label="Rejected Qty">
                  <Input
                    id="run-rejected-qty"
                    type="number"
                    min={0}
                    value={Number.isFinite(runRejectedQty) ? runRejectedQty : 0}
                    onChange={(e) => {
                      const parsed = parseInt(e.target.value, 10);
                      setRunRejectedQty(Number.isNaN(parsed) ? 0 : Math.max(0, parsed));
                    }}
                  />
                </FormField>

                <div>
                  <span className="block text-xs font-medium text-slate-700">
                    Successful Output
                  </span>
                  <div className="mt-1.5 flex h-9 items-center rounded-md border border-emerald-200 bg-emerald-50 px-3 font-mono text-sm font-bold text-emerald-900">
                    {previewSuccessfulRunQty.toLocaleString("en-IN")} good
                  </div>
                </div>

                <FormField id="run-notes" label="Run Notes">
                  <Input
                    id="run-notes"
                    value={runNotes}
                    onChange={(e) => setRunNotes(e.target.value)}
                    placeholder="Batch remarks"
                  />
                </FormField>
              </div>

              <div className="mt-3 flex justify-end">
                <Button
                  size="sm"
                  onClick={() => recordPrintingRunMutation.mutate()}
                  disabled={!canManageProduction || recordPrintingRunMutation.isPending}
                  data-testid="record-printing-run-btn"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {recordPrintingRunMutation.isPending
                    ? "Recording Run..."
                    : "Record Printing Run"}
                </Button>
              </div>
            </div>
          ) : null}

          {job.printing_runs.length > 0 ? (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="px-2.5 whitespace-nowrap">Run ID</TableHead>
                    <TableHead className="px-2.5 whitespace-nowrap">Date</TableHead>
                    <TableHead className="px-2.5 whitespace-nowrap text-right">Planned</TableHead>
                    <TableHead className="px-2.5 whitespace-nowrap text-right">Gross</TableHead>
                    <TableHead className="px-2.5 whitespace-nowrap text-right">Rej.</TableHead>
                    <TableHead className="px-2.5 whitespace-nowrap text-right">Good</TableHead>
                    <TableHead className="px-2.5 whitespace-nowrap">Staff</TableHead>
                    <TableHead className="px-2.5 whitespace-nowrap text-right">Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {job.printing_runs.map((run) => (
                    <TableRow key={run.id}>
                      <TableCell className="px-2.5 whitespace-nowrap font-mono text-xs font-semibold text-slate-900">
                        {run.run_identifier}
                      </TableCell>
                      <TableCell className="px-2.5 whitespace-nowrap text-xs text-slate-600">
                        {run.run_date}
                      </TableCell>
                      <TableCell className="px-2.5 whitespace-nowrap text-right font-mono text-xs text-slate-600">
                        {run.planned_quantity.toLocaleString("en-IN")}
                        {isLanyard ? ` (${run.planned_batches}b)` : ""}
                      </TableCell>
                      <TableCell className="px-2.5 whitespace-nowrap text-right font-mono text-xs text-slate-900">
                        {run.actual_printed_quantity.toLocaleString("en-IN")}
                      </TableCell>
                      <TableCell className="px-2.5 whitespace-nowrap text-right font-mono text-xs text-red-700">
                        {run.rejected_quantity.toLocaleString("en-IN")}
                      </TableCell>
                      <TableCell className="px-2.5 whitespace-nowrap text-right font-mono text-xs font-bold text-emerald-800">
                        {run.successful_quantity.toLocaleString("en-IN")}
                      </TableCell>
                      <TableCell className="px-2.5 whitespace-nowrap text-xs text-slate-600">
                        {run.responsible_username || "—"}
                      </TableCell>
                      <TableCell className="px-2.5 whitespace-nowrap text-right">
                        {run.status === "completed" ? (
                          <Badge variant="success">
                            <Lock className="h-3 w-3" />
                            Completed
                          </Badge>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => completeInProgressRunMutation.mutate(run)}
                            disabled={!canManageProduction || completeInProgressRunMutation.isPending}
                          >
                            Complete Run
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* STEP 2 & 3: MAKING (IN OFFICE / BY LABOUR) & COMPLETION */}
      <Card>
          <CardHeader className="py-3.5">
            <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
              <CardTitle className="flex items-center gap-2 text-sm">
                <Wrench className="h-4 w-4 text-blue-700" />
                Step 2 — Making (In Office / By Labour)
              </CardTitle>
              <Badge
                variant={
                  job.is_production_completed || job.making_status === "completed"
                    ? "success"
                    : job.making_status === "in_progress"
                      ? "default"
                      : "neutral"
                }
              >
                {(job.making_assignments?.length ?? 0) > 1
                  ? `Split (${job.making_assignments!.length} workers)`
                  : job.making_location === "by_labour" && job.making_labourer_name
                    ? `Labour: ${job.making_labourer_name} · ${job.making_status_label || "Not Started"}`
                    : job.making_location_label && job.making_location
                      ? `${job.making_location_label} · ${job.making_status_label || "Not Started"}`
                      : job.making_status_label || "Not Started"}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {(job.making_assignments?.length ?? 0) > 1 ? (
              <div className="space-y-2">
                <p className="text-xs text-slate-500">
                  Divided across {job.making_assignments!.length} workers. Mark each person Done as
                  they finish, or edit the split from the Making column above.
                </p>
                <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                  {job.making_assignments!.map((asg) => {
                    const asgDone = asg.status === "completed";
                    return (
                      <div
                        key={asg.id}
                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                      >
                        <div className="flex items-center gap-2">
                          {asg.location === "by_labour" && asg.labourer ? (
                            <Link
                              to={`/labour/${asg.labourer}`}
                              className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline"
                            >
                              <HardHat className="h-3.5 w-3.5 text-amber-600" />
                              {asg.labourer_name}
                            </Link>
                          ) : (
                            <span className="inline-flex items-center gap-1 font-semibold text-blue-800">
                              <Building2 className="h-3.5 w-3.5 text-blue-600" />
                              In Office
                            </span>
                          )}
                          <Badge variant="neutral" className="font-mono">
                            {asg.quantity.toLocaleString("en-IN")} pcs
                          </Badge>
                          {asg.notes ? (
                            <span className="text-slate-500">&middot; {asg.notes}</span>
                          ) : null}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Badge variant={asgDone ? "success" : "default"}>
                            {asg.status_label}
                          </Badge>
                          {canManageProduction && job.item.dispatched_quantity === 0 ? (
                            asgDone ? (
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 px-2 text-xs"
                                disabled={toggleSplitAssignmentMutation.isPending}
                                onClick={() =>
                                  toggleSplitAssignmentMutation.mutate({
                                    assignmentId: asg.id,
                                    status: "in_progress",
                                  })
                                }
                              >
                                <RotateCcw className="h-3 w-3" />
                                Undo
                              </Button>
                            ) : (
                              <Button
                                size="sm"
                                className="h-7 px-2.5 text-xs"
                                disabled={
                                  toggleSplitAssignmentMutation.isPending || !isPrintingDone
                                }
                                onClick={() =>
                                  toggleSplitAssignmentMutation.mutate({
                                    assignmentId: asg.id,
                                    status: "completed",
                                  })
                                }
                              >
                                <CheckCircle2 className="h-3 w-3" />
                                Done
                              </Button>
                            )
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : !job.is_production_completed ? (
              <div className="space-y-3">
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => {
                      setMakingLocation("in_office");
                      setMakingLabourerId("");
                      updateMakingMutation.mutate({
                        making_location: "in_office",
                        making_labourer: null,
                      });
                    }}
                    disabled={!canManageProduction || updateMakingMutation.isPending}
                    className={cn(
                      "flex items-center gap-2.5 rounded-lg border p-2.5 text-left text-xs font-semibold transition-colors",
                      makingLocation === "in_office"
                        ? "border-blue-600 bg-blue-50 text-blue-900 ring-1 ring-blue-600"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50",
                    )}
                  >
                    <Building2 className="h-4 w-4 text-blue-600" />
                    <div>
                      <p>In Office</p>
                      <p className="text-[11px] font-normal text-slate-500">Made by office team</p>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMakingLocation("by_labour");
                      updateMakingMutation.mutate({ making_location: "by_labour" });
                    }}
                    disabled={!canManageProduction || updateMakingMutation.isPending}
                    className={cn(
                      "flex items-center gap-2.5 rounded-lg border p-2.5 text-left text-xs font-semibold transition-colors",
                      makingLocation === "by_labour"
                        ? "border-amber-600 bg-amber-50 text-amber-950 ring-1 ring-amber-600"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50",
                    )}
                  >
                    <HardHat className="h-4 w-4 text-amber-600" />
                    <div>
                      <p>By Labour</p>
                      <p className="text-[11px] font-normal text-slate-500">
                        Assign to a labourer from directory
                      </p>
                    </div>
                  </button>
                </div>

                {makingLocation === "by_labour" ? (
                  <div className="rounded-lg border border-amber-200 bg-amber-50/40 p-3">
                    <div className="mb-1.5 flex items-center justify-between">
                      <label
                        htmlFor="panel-making-labourer-select"
                        className="text-xs font-semibold text-slate-800"
                      >
                        Assign Labourer
                      </label>
                      <Link to="/labour" className="text-[11px] font-medium text-blue-700 hover:underline">
                        Manage Labourers
                      </Link>
                    </div>
                    <Select
                      id="panel-making-labourer-select"
                      value={makingLabourerId}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        setMakingLabourerId(nextId);
                        updateMakingMutation.mutate({
                          making_location: "by_labour",
                          making_labourer: nextId || null,
                        });
                      }}
                    >
                      <option value="">Select a labourer...</option>
                      {(activeLabourersData?.results || []).map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.name}
                          {l.contact_number ? ` (${l.contact_number})` : ""} —{" "}
                          {l.active_jobs_count > 0 ? `${l.active_jobs_count} active` : "Free"}
                        </option>
                      ))}
                    </Select>
                  </div>
                ) : null}

                <div className="grid gap-4 sm:grid-cols-2">
                  {isLanyard ? (
                    <FormField
                      id="making-completed-qty"
                      label={`Making Quantity (Required: ${job.required_quantity.toLocaleString("en-IN")})`}
                    >
                      <Input
                        id="making-completed-qty"
                        type="number"
                        min={0}
                        max={job.successful_printed_quantity}
                        value={Number.isFinite(makingQty) ? makingQty : 0}
                        onChange={(e) => {
                          const parsed = parseInt(e.target.value, 10);
                          setMakingQty(Number.isNaN(parsed) ? 0 : Math.max(0, parsed));
                        }}
                      />
                    </FormField>
                  ) : null}

                  <FormField
                    id="making-notes-input"
                    label="Making Notes (Optional)"
                    className={!isLanyard ? "sm:col-span-2" : ""}
                  >
                    <Input
                      id="making-notes-input"
                      value={makingNotes}
                      onChange={(e) => setMakingNotes(e.target.value)}
                      placeholder="e.g. Instructions or batch remarks"
                    />
                  </FormField>
                </div>

                {!isPrintingDone ? (
                  <p className="text-xs text-slate-500">
                    Complete printing first before marking making done.
                  </p>
                ) : null}

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      updateMakingMutation.mutate({
                        making_location: makingLocation || "in_office",
                        making_status: "in_progress",
                      })
                    }
                    disabled={
                      !canManageProduction ||
                      updateMakingMutation.isPending ||
                      job.printing_status === "not_started"
                    }
                    data-testid="making-start-panel-btn"
                  >
                    Mark In Progress
                  </Button>
                  <Button
                    size="sm"
                    onClick={() =>
                      updateMakingMutation.mutate({
                        making_location: makingLocation || "in_office",
                        making_status: "completed",
                      })
                    }
                    disabled={
                      !canManageProduction ||
                      updateMakingMutation.isPending ||
                      !isPrintingDone
                    }
                    data-testid="making-complete-panel-btn"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Mark Making Done
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-emerald-200 bg-emerald-50/50 p-3 text-xs">
                <div className="flex flex-wrap items-center gap-4">
                  <div>
                    <span className="text-slate-500">Completed By:</span>{" "}
                    <strong className="text-slate-900">
                      {job.making_location === "by_labour"
                        ? job.making_labourer_name
                          ? `Labour (${job.making_labourer_name})`
                          : "By Labour"
                        : "In Office"}
                    </strong>
                    {job.making_notes ? ` — ${job.making_notes}` : ""}
                  </div>
                  <div>
                    <span className="text-slate-500">Completed At:</span>{" "}
                    <strong>
                      {formatDateTimeIST(job.making_completed_at || job.production_completed_at)}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Status:</span>{" "}
                    <strong className="text-emerald-700">Done &amp; Ready for Dispatch</strong>
                  </div>
                </div>
                {job.item.dispatched_quantity === 0 && canManageProduction ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      updateMakingMutation.mutate({
                        making_location: (job.making_location || "in_office") as MakingLocation,
                        making_status: "in_progress",
                      })
                    }
                    disabled={updateMakingMutation.isPending}
                  >
                    <RotateCcw className="h-3 w-3" />
                    Mark Not Done
                  </Button>
                ) : null}
              </div>
            )}
          </CardContent>
        </Card>

      <Card>
        <CardHeader className="py-3.5">
          <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
            <CardTitle className="flex items-center gap-2 text-sm">
              <PackageCheck className="h-4 w-4 text-blue-700" />
              Step 3 — Completion &amp; Office Balance
            </CardTitle>
            <Badge variant={job.is_ready_for_dispatch ? "success" : "neutral"}>
              {job.is_ready_for_dispatch ? "Completed · Ready for Dispatch" : "Not Completed"}
            </Badge>
          </div>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
            <div>
              <span className="text-slate-500">Ordered:</span>{" "}
              <strong className="tabular-nums text-slate-900">
                {job.item.ordered_quantity.toLocaleString("en-IN")} pcs
              </strong>
            </div>
            <div>
              <span className="text-slate-500">Gone (Dispatched):</span>{" "}
              <strong className="tabular-nums text-emerald-700">
                {job.item.dispatched_quantity.toLocaleString("en-IN")} pcs
              </strong>
            </div>
            <div>
              <span className="text-slate-500">Remaining to Send:</span>{" "}
              <strong className="tabular-nums text-slate-900">
                {job.item.remaining_quantity.toLocaleString("en-IN")} pcs
              </strong>
            </div>
            <div>
              <span className="text-slate-500">Extra Left in Office:</span>{" "}
              <strong className="tabular-nums text-amber-800">
                {job.actual_printed_surplus.toLocaleString("en-IN")} pcs
              </strong>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Production History */}
      {showHistory && job.history.length > 0 ? (
        <Card>
          <CardHeader className="py-3.5">
            <CardTitle className="flex items-center gap-2 text-sm">
              <History className="h-4 w-4 text-blue-700" />
              Production History ({job.history.length})
            </CardTitle>
            <CardDescription>
              Printing, making, batch override, and completion log for this item
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="divide-y divide-slate-100">
              {job.history.map((entry) => (
                <div
                  key={entry.id}
                  className="flex flex-col justify-between gap-2 py-2.5 text-xs sm:flex-row sm:items-start"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <Badge variant="neutral" className="uppercase">
                        {entry.stage}
                      </Badge>
                      <span className="font-semibold text-slate-900">{entry.summary}</span>
                    </div>
                    {entry.notes ? (
                      <p className="mt-1 text-slate-600">Notes: {entry.notes}</p>
                    ) : null}
                  </div>
                  <div className="shrink-0 text-right text-[11px] text-slate-500">
                    <p className="font-medium text-slate-700">
                      {entry.changed_by_username || "system"}
                    </p>
                    <p className="inline-flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      {formatDateTimeIST(entry.created_at)}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      ) : null}

      {/* Override Batch Plan Drawer */}
      <Drawer
        open={isOverrideOpen}
        onOpenChange={setIsOverrideOpen}
        title="Override Calculated Lanyard Batch Plan"
        description={`Calculated ${job.calculated_batches} batches (${job.calculated_planned_quantity} pcs, ${job.calculated_expected_surplus} surplus) at ${job.batch_capacity} pcs/batch.`}
        size="md"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setOverrideError(null);
            overridePlanMutation.mutate();
          }}
          className="space-y-4"
        >
          {overrideError ? (
            <div className="rounded-[4px] border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {overrideError}
            </div>
          ) : null}

          <FormField id="override-batches-input" label="New Planned Batches" required>
            <Input
              id="override-batches-input"
              type="number"
              min={1}
              value={Number.isFinite(overrideBatches) ? overrideBatches : 1}
              onChange={(e) => {
                const parsed = parseInt(e.target.value, 10);
                setOverrideBatches(Number.isNaN(parsed) ? 1 : Math.max(1, parsed));
              }}
            />
          </FormField>

          <FormField id="override-reason-input" label="Override Reason" required>
            <Input
              id="override-reason-input"
              value={overrideReason}
              onChange={(e) => setOverrideReason(e.target.value)}
              placeholder="e.g. Extra buffer batch for colour matching test"
            />
          </FormField>

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-3.5">
            <Button variant="outline" onClick={() => setIsOverrideOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={overridePlanMutation.isPending}>
              Save Override Plan
            </Button>
          </div>
        </form>
      </Drawer>
    </div>
  );
}
