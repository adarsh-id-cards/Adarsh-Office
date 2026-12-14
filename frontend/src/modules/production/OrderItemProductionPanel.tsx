import * as React from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowRight,
  Building2,
  Calculator,
  CheckCircle2,
  ChevronDown,
  Clock,
  HardHat,
  History,
  Lock,
  PackageCheck,
  Plus,
  Printer,
  RotateCcw,
  Sliders,
  UserPlus,
  Wrench,
} from "lucide-react";
import { labourService } from "@/services/labourService";
import { orderService } from "@/services/orderService";
import { productionService } from "@/services/productionService";
import { ApiClientError } from "@/services/apiClient";
import { useUiShellStore } from "@/hooks/useToastStore";
import { useAuth } from "@/hooks/useAuth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
  variant?: "default" | "workspace";
  onJobLoaded?: (jobTitle: string) => void;
}

export function OrderItemProductionPanel({
  jobId,
  showHistory = true,
  variant = "default",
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
  const [makingQty, setMakingQty] = React.useState(0);
  const [isAssignMenuOpen, setIsAssignMenuOpen] = React.useState(false);
  const [isHistoryOpen, setIsHistoryOpen] = React.useState(false);

  // Step 3: Dispatch state
  const [dispatchQtyText, setDispatchQtyText] = React.useState("0");
  const [dispatchError, setDispatchError] = React.useState<string | null>(null);

  // One-step-at-a-time progression state
  const [activeStep, setActiveStep] = React.useState<"printing" | "making" | "dispatch">("printing");
  const prevAutoStepRef = React.useRef<"printing" | "making" | "dispatch" | null>(null);
  const assignMenuRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!isAssignMenuOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (assignMenuRef.current && !assignMenuRef.current.contains(event.target as Node)) {
        setIsAssignMenuOpen(false);
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsAssignMenuOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [isAssignMenuOpen]);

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
    enabled: makingLocation === "by_labour" || variant === "workspace",
  });

  React.useEffect(() => {
    if (!job) return;
    onJobLoaded?.(job.item.item_name);

    if (prevJobIdRef.current !== job.id) {
      prevJobIdRef.current = job.id;
      prevAutoStepRef.current = null;
      setMakingLocation(job.making_location || "");
      setMakingLabourerId(job.making_labourer || "");
      setRunNotes("");
      setActionError(null);
      setOverrideError(null);
      setIsAssignMenuOpen(false);
      setIsHistoryOpen(false);
    }

    const nextPrintingDone =
      job.printing_status === "completed" ||
      (job.required_quantity > 0 && job.successful_printed_quantity >= job.required_quantity);
    const nextMakingDone = Boolean(job.is_production_completed || job.making_status === "completed");
    const nextAutoStep: "printing" | "making" | "dispatch" = !nextPrintingDone
      ? "printing"
      : !nextMakingDone
        ? "making"
        : "dispatch";
    if (prevAutoStepRef.current !== nextAutoStep) {
      prevAutoStepRef.current = nextAutoStep;
      setActiveStep(nextAutoStep);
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
    setDispatchQtyText(String(job.item.dispatched_quantity));
    setDispatchError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job?.id, job?.printing_runs.length, job?.planned_batches, job?.successful_printed_quantity, job?.printing_status, job?.making_location, job?.making_status, job?.is_production_completed, job?.item.dispatched_quantity]);

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ["production"] });
    void queryClient.invalidateQueries({ queryKey: ["orders"] });
    void queryClient.invalidateQueries({ queryKey: ["clients"] });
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

  // --- Step 3: Dispatch Quantity Mutation ---
  const updateDispatchMutation = useMutation({
    mutationFn: (dispatchedQty: number) =>
      orderService.updateOrderItemQuantities(job!.item.id, {
        dispatched_quantity: dispatchedQty,
      }),
    onSuccess: (updatedItem) => {
      setActionError(null);
      setDispatchError(null);
      invalidateAll();
      addToast({
        title: "Dispatched Quantity Updated",
        description: `Recorded ${updatedItem.dispatched_quantity.toLocaleString("en-IN")} pcs dispatched for ${updatedItem.item_name}.`,
        variant: "success",
      });
    },
    onError: (err) => {
      setDispatchError(
        err instanceof ApiClientError ? err.message : "Could not update dispatched quantity.",
      );
    },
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
  const isMakingDone = Boolean(job.is_production_completed || job.making_status === "completed");
  const previewSuccessfulRunQty = Math.max(
    0,
    (Number.isFinite(runActualPrintedQty) ? runActualPrintedQty : 0) -
      (Number.isFinite(runRejectedQty) ? runRejectedQty : 0),
  );

  const steps: Array<{
    key: "printing" | "making" | "dispatch";
    num: string;
    label: string;
    statusText: string;
    completed: boolean;
    unlocked: boolean;
  }> = [
    {
      key: "printing",
      num: "1",
      label: "Printing",
      statusText: isPrintingDone
        ? `Done (${job.successful_printed_quantity.toLocaleString("en-IN")})`
        : job.printing_status_label,
      completed: isPrintingDone,
      unlocked: true,
    },
    {
      key: "making",
      num: "2",
      label: "Making",
      statusText: !isPrintingDone
        ? "Pending"
        : isMakingDone
          ? "Completed"
          : (job.making_assignments?.length ?? 0) > 1
            ? `Split (${job.making_assignments!.length})`
            : job.making_location === "by_labour"
              ? job.making_labourer_name || "By Labour"
              : job.making_location === "in_office"
                ? "In Office"
                : "Not Assigned",
      completed: isMakingDone,
      unlocked: isPrintingDone,
    },
    {
      key: "dispatch",
      num: "3",
      label: "Dispatch",
      statusText: !isMakingDone
        ? "Pending"
        : job.item.remaining_quantity === 0
          ? "Dispatched"
          : "Ready",
      completed: isMakingDone && job.item.remaining_quantity === 0,
      unlocked: isMakingDone,
    },
  ];

  const isWorkspace = variant === "workspace";

  const mainWorkflowContent = (
    <div className="space-y-4">
      {actionError ? (
        <div
          className="flex items-start gap-2.5 rounded-[6px] border border-red-300 bg-red-50 p-3 text-xs text-red-800"
          role="alert"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <div>
            <p className="font-semibold">Production Validation Notice</p>
            <p className="mt-0.5">{actionError}</p>
          </div>
        </div>
      ) : null}

      {/* Interactive 3-Step Stepper (shows one step at a time, auto-advances on completion) */}
      <div className="grid grid-cols-3 gap-2.5" role="tablist" aria-label="Production steps">
        {steps.map((st) => {
          const isCurrent = activeStep === st.key;
          const canClick = isWorkspace || st.unlocked;
          return (
            <button
              key={st.key}
              type="button"
              role="tab"
              aria-selected={isCurrent}
              disabled={!canClick}
              onClick={() => canClick && setActiveStep(st.key)}
              className={cn(
                "rounded-[6px] border px-3 py-2.5 text-left transition-colors",
                isCurrent
                  ? "border-blue-600 bg-blue-50/70 text-blue-950 ring-1 ring-blue-600/20"
                  : st.completed
                    ? "border-emerald-200 bg-emerald-50/50 text-emerald-950 hover:border-emerald-300"
                    : "border-slate-200 bg-slate-50/70 text-slate-600 hover:border-slate-300 hover:bg-slate-100/70",
                !canClick && "cursor-not-allowed opacity-55",
              )}
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-xs font-semibold">
                  {st.num}. {st.label}
                </span>
                {st.completed ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                ) : !st.unlocked && !isWorkspace ? (
                  <Lock className="h-3 w-3 shrink-0 text-slate-400" />
                ) : null}
              </div>
              <p className="mt-0.5 truncate text-[11.5px] font-medium opacity-85">
                {st.statusText}
              </p>
            </button>
          );
        })}
      </div>

      {/* Compact Single Summary Strip (shown in default/drawer mode; workspace shows status in right sidebar) */}
      {!isWorkspace ? (
      <div className="grid grid-cols-2 gap-2.5 rounded-[6px] border border-slate-200 bg-slate-50/60 px-3.5 py-2.5 text-xs sm:grid-cols-4">
        <div>
          <span className="text-[11px] font-medium text-slate-500">Printed</span>
          <p className="mt-0.5 font-mono text-sm font-semibold text-slate-900">
            {job.successful_printed_quantity.toLocaleString("en-IN")} /{" "}
            <span className="text-slate-500">{job.required_quantity.toLocaleString("en-IN")}</span>
          </p>
          {job.total_rejected_quantity > 0 ? (
            <span className="text-[10.5px] font-medium text-red-600">
              {job.total_rejected_quantity.toLocaleString("en-IN")} waste
            </span>
          ) : null}
        </div>
        <div>
          <span className="text-[11px] font-medium text-slate-500">Extra in Office</span>
          <p className="mt-0.5 font-mono text-sm font-semibold text-amber-800">
            {job.actual_printed_surplus.toLocaleString("en-IN")}
          </p>
        </div>
        <div>
          <span className="text-[11px] font-medium text-slate-500">Dispatched</span>
          <p className="mt-0.5 font-mono text-sm font-semibold text-emerald-700">
            {job.item.dispatched_quantity.toLocaleString("en-IN")} /{" "}
            <span className="text-slate-500">{job.item.ordered_quantity.toLocaleString("en-IN")}</span>
          </p>
        </div>
        <div>
          <span className="text-[11px] font-medium text-slate-500">Pending</span>
          <p className="mt-0.5 font-mono text-sm font-semibold text-slate-900">
            {job.item.remaining_quantity.toLocaleString("en-IN")}
          </p>
        </div>
      </div>
      ) : null}

      {/* STEP 1: PRINTING (shown only when Step 1 is active) */}
      {activeStep === "printing" ? (
      <Card>
        <CardHeader className="py-3.5">
          <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Printer className="h-4 w-4 text-blue-700" />
              Printing
              {job.printing_runs.length > 0 ? (
                <span className="text-xs font-normal text-slate-500">
                  ({job.printing_runs.length} {job.printing_runs.length === 1 ? "run" : "runs"})
                </span>
              ) : null}
            </CardTitle>
            <div className="flex items-center gap-2">
              {job.printing_status === "not_started" && !isMakingDone ? (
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
              !isMakingDone &&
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
              className="rounded-[6px] border border-blue-200 bg-blue-50/40 p-3.5"
              data-testid="lanyard-batch-calculator-panel"
            >
              <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
                <div className="flex items-center gap-2">
                  <Calculator className="h-4 w-4 text-blue-700" />
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-blue-950">
                    Lanyard Batch Calculator
                  </h4>
                  {job.is_plan_overridden ? (
                    <Badge variant="warning">Overridden</Badge>
                  ) : null}
                </div>

                {!isMakingDone && canManageProduction ? (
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
                    Override Plan
                  </Button>
                ) : null}
              </div>

              <div className="mt-2.5 grid grid-cols-2 gap-3 rounded-[4px] border border-blue-100 bg-white p-2.5 text-xs sm:grid-cols-5">
                <div>
                  <span className="text-slate-500">Size</span>
                  <p className="mt-0.5 font-semibold text-slate-900">
                    {job.item.lanyard_size_option_detail?.name || "16 mm"}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Capacity</span>
                  <p className="mt-0.5 font-mono text-sm font-bold text-blue-800">
                    {job.batch_capacity} pcs / batch
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Batches</span>
                  <p className="mt-0.5 font-mono text-sm font-bold text-slate-900">
                    {job.planned_batches} batches
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Planned Qty</span>
                  <p className="mt-0.5 font-mono text-sm font-bold text-blue-900">
                    {job.planned_printing_quantity.toLocaleString("en-IN")} pcs
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Surplus</span>
                  <p className="mt-0.5 font-mono text-sm font-bold text-amber-800">
                    {job.expected_surplus_quantity.toLocaleString("en-IN")} pcs
                  </p>
                </div>
              </div>
            </div>
          ) : null}

          {!isMakingDone && !isPrintingDone ? (
            <div className="rounded-[6px] border border-slate-200 bg-slate-50/70 p-3.5">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-700">
                Record Printing Run
              </h4>

              <div
                className={`mt-3 grid items-end gap-3 sm:grid-cols-2 ${isLanyard ? "lg:grid-cols-6" : "lg:grid-cols-5"}`}
              >
                {isLanyard ? (
                  <FormField id="run-planned-batches" label="Batches">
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

                <FormField id="run-actual-qty" label="Gross Printed" required>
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
                  <span className="block text-xs font-medium text-slate-700">Good Output</span>
                  <div className="mt-1.5 flex h-9 items-center rounded-[4px] border border-emerald-200 bg-emerald-50 px-3 font-mono text-sm font-bold text-emerald-900">
                    {previewSuccessfulRunQty.toLocaleString("en-IN")} good
                  </div>
                </div>

                <FormField id="run-notes" label="Notes">
                  <Input
                    id="run-notes"
                    value={runNotes}
                    onChange={(e) => setRunNotes(e.target.value)}
                    placeholder="Optional"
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
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-emerald-200 bg-emerald-50/50 px-3.5 py-2.5 text-xs">
              <span className="font-medium text-emerald-900">
                Printing completed ({job.successful_printed_quantity.toLocaleString("en-IN")} good pcs).
              </span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setActiveStep("making")}
              >
                Next: Making
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          )}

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
      ) : null}

      {/* STEP 2: MAKING (shown only when Step 2 is active) */}
      {activeStep === "making" ? (
      <Card>
        <CardHeader className="py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Wrench className="h-4 w-4 text-blue-700" />
              Making
            </CardTitle>

            <div className="flex items-center gap-2">
              {!isMakingDone && (job.making_assignments?.length ?? 0) <= 1 ? (
                <div className="relative" ref={assignMenuRef}>
                  <Button
                    size="sm"
                    variant={makingLocation ? "outline" : "default"}
                    onClick={() => setIsAssignMenuOpen((prev) => !prev)}
                    disabled={!canManageProduction || updateMakingMutation.isPending}
                    data-testid="panel-making-assign-btn"
                    aria-haspopup="menu"
                    aria-expanded={isAssignMenuOpen}
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    {makingLocation ? "Reassign" : "Assign"}
                    <ChevronDown className="h-3.5 w-3.5 opacity-75" />
                  </Button>

                  {isAssignMenuOpen ? (
                    <div
                      role="menu"
                      className="absolute right-0 z-30 mt-1.5 w-44 rounded-[6px] border border-slate-200 bg-white p-1 shadow-lg"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setIsAssignMenuOpen(false);
                          setMakingLocation("in_office");
                          setMakingLabourerId("");
                          updateMakingMutation.mutate({
                            making_location: "in_office",
                            making_labourer: null,
                          });
                        }}
                        data-testid="panel-assign-office-btn"
                        className="flex w-full items-center gap-2 rounded-[4px] px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-blue-50 hover:text-blue-700"
                      >
                        <Building2 className="h-3.5 w-3.5 text-blue-600" />
                        <span>In Office</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setIsAssignMenuOpen(false);
                          setMakingLocation("by_labour");
                          updateMakingMutation.mutate({ making_location: "by_labour" });
                        }}
                        data-testid="panel-assign-labour-btn"
                        className="flex w-full items-center gap-2 rounded-[4px] px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-amber-50 hover:text-amber-800"
                      >
                        <HardHat className="h-3.5 w-3.5 text-amber-600" />
                        <span>By Labour</span>
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : null}

              <Badge
                variant={
                  isMakingDone
                    ? "success"
                    : job.making_status === "in_progress"
                      ? "default"
                      : "neutral"
                }
              >
                {(job.making_assignments?.length ?? 0) > 1
                  ? `Split (${job.making_assignments!.length})`
                  : job.making_location === "by_labour" && job.making_labourer_name
                    ? `Labour: ${job.making_labourer_name}`
                    : job.making_location === "in_office"
                      ? "In Office"
                      : job.making_location === "by_labour"
                        ? "By Labour"
                        : "Unassigned"}
              </Badge>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {(job.making_assignments?.length ?? 0) > 1 ? (
            <div className="space-y-2">
              <p className="text-xs text-slate-500">
                Divided across {job.making_assignments!.length} workers. Mark each Done as they finish.
              </p>
              <div className="divide-y divide-slate-100 rounded-[6px] border border-slate-200">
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
                              disabled={toggleSplitAssignmentMutation.isPending || !isPrintingDone}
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
          ) : !isMakingDone ? (
            <div className="space-y-3.5">
              {!makingLocation ? (
                <div className="rounded-[6px] border border-dashed border-slate-300 bg-slate-50/60 px-4 py-5 text-center text-xs text-slate-600">
                  Use <strong className="text-slate-900">Assign</strong> above to choose{" "}
                  <strong className="text-blue-700">In Office</strong> or{" "}
                  <strong className="text-amber-800">By Labour</strong>.
                </div>
              ) : null}

              {makingLocation === "by_labour" ? (
                <div className="rounded-[6px] border border-amber-200 bg-amber-50/40 p-3">
                  <div className="mb-1.5 flex items-center justify-between">
                    <label
                      htmlFor="panel-making-labourer-select"
                      className="text-xs font-semibold text-slate-800"
                    >
                      Select Labourer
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

              {isLanyard && makingLocation ? (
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

              <div className="flex items-center justify-end gap-2 pt-1">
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
                    !isPrintingDone ||
                    !makingLocation
                  }
                  data-testid="making-complete-panel-btn"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Mark Making Done
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-emerald-200 bg-emerald-50/50 p-3 text-xs">
              <div className="space-y-0.5">
                <p className="font-semibold text-emerald-900">
                  Completed by{" "}
                  {job.making_location === "by_labour"
                    ? job.making_labourer_name
                      ? `Labour (${job.making_labourer_name})`
                      : "By Labour"
                    : "In Office"}
                </p>
                <p className="text-[11.5px] text-slate-600">
                  {formatDateTimeIST(job.making_completed_at || job.production_completed_at)}
                </p>
              </div>
              <div className="flex items-center gap-2">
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
                    Undo
                  </Button>
                ) : null}
                <Button size="sm" variant="outline" onClick={() => setActiveStep("dispatch")}>
                  Next: Dispatch
                  <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
      ) : null}

      {/* STEP 3: DISPATCH (shown only when Step 3 is active) */}
      {activeStep === "dispatch" ? (
      <Card>
        <CardHeader className="py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <PackageCheck className="h-4 w-4 text-emerald-700" />
              Dispatch & Delivery
            </CardTitle>
            <Badge variant={job.item.remaining_quantity === 0 ? "success" : "info"}>
              {job.item.remaining_quantity === 0
                ? "Dispatched in Full"
                : `${job.item.remaining_quantity.toLocaleString("en-IN")} pcs pending`}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-emerald-200 bg-emerald-50/50 p-3.5 text-xs">
            <div className="space-y-1">
              <p className="font-semibold text-emerald-950">
                Production completed by{" "}
                {job.making_location === "by_labour"
                  ? job.making_labourer_name
                    ? `Labour (${job.making_labourer_name})`
                    : "By Labour"
                  : "In Office"}
              </p>
              <p className="text-slate-600">
                Completed {formatDateTimeIST(job.making_completed_at || job.production_completed_at)}
                {" · "}
                {job.item.remaining_quantity === 0
                  ? "All ordered pieces have been dispatched."
                  : `${job.item.remaining_quantity.toLocaleString("en-IN")} pcs ready to dispatch.`}
              </p>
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
                Reopen Making
              </Button>
            ) : null}
          </div>

          {canManageProduction && job.item.order_status !== "cancelled" && job.item.order_status !== "draft" ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setDispatchError(null);
                const trimmed = dispatchQtyText.trim();
                if (!trimmed) {
                  setDispatchError("Enter a dispatched quantity (0 or greater).");
                  return;
                }
                const parsed = Number.parseInt(trimmed, 10);
                if (!Number.isFinite(parsed) || parsed < 0) {
                  setDispatchError("Quantity must be 0 or greater.");
                  return;
                }
                if (parsed > job.item.ordered_quantity) {
                  setDispatchError(
                    `Dispatched quantity cannot exceed ordered quantity (${job.item.ordered_quantity}).`,
                  );
                  return;
                }
                updateDispatchMutation.mutate(parsed);
              }}
              className="rounded-[6px] border border-slate-200 bg-slate-50/70 p-3.5"
            >
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="w-full max-w-xs">
                  <FormField
                    id={`inline-dispatched-qty-${job.id}`}
                    label={`Dispatched Quantity (of ${job.item.ordered_quantity.toLocaleString("en-IN")} pcs)`}
                    error={dispatchError || undefined}
                  >
                    <Input
                      id={`inline-dispatched-qty-${job.id}`}
                      type="number"
                      min={0}
                      max={job.item.ordered_quantity}
                      value={dispatchQtyText}
                      onChange={(e) => {
                        setDispatchError(null);
                        setDispatchQtyText(e.target.value);
                      }}
                    />
                  </FormField>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {job.item.dispatched_quantity < job.item.ordered_quantity ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={updateDispatchMutation.isPending}
                      onClick={() => {
                        setDispatchError(null);
                        setDispatchQtyText(String(job.item.ordered_quantity));
                        updateDispatchMutation.mutate(job.item.ordered_quantity);
                      }}
                    >
                      <PackageCheck className="h-3.5 w-3.5" />
                      Dispatch All ({job.item.ordered_quantity.toLocaleString("en-IN")})
                    </Button>
                  ) : null}
                  <Button
                    type="submit"
                    size="sm"
                    disabled={updateDispatchMutation.isPending}
                  >
                    Save Dispatch
                  </Button>
                </div>
              </div>
            </form>
          ) : null}
        </CardContent>
      </Card>
      ) : null}

      {/* Collapsible Production History */}
      {showHistory && job.history.length > 0 ? (
        <Card className="overflow-hidden">
          <button
            type="button"
            onClick={() => setIsHistoryOpen((prev) => !prev)}
            aria-expanded={isHistoryOpen}
            data-testid="production-history-toggle"
            className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-slate-50/80 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-blue-600"
          >
            <span className="flex items-center gap-2 text-sm font-semibold text-slate-800">
              <History className="h-4 w-4 text-slate-500" />
              <span>Production History</span>
              <Badge variant="neutral" className="font-mono text-[11px]">
                {job.history.length}
              </Badge>
            </span>
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500">
              <span>{isHistoryOpen ? "Hide" : "Show"}</span>
              <ChevronDown
                className={cn(
                  "h-4 w-4 text-slate-400 transition-transform duration-150",
                  isHistoryOpen && "rotate-180 text-slate-600",
                )}
              />
            </span>
          </button>

          {isHistoryOpen ? (
            <CardContent className="border-t border-slate-100 pt-2">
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
          ) : null}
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

  if (!isWorkspace) {
    return mainWorkflowContent;
  }

  return (
    <div className="grid flex-1 lg:grid-cols-[minmax(0,1fr)_330px]">
      <div className="p-4 sm:p-5">{mainWorkflowContent}</div>

      {/* Right Sidebar inside the Unified Order Box: Status Check, Assign to Labour/Office, Manage Status */}
      <aside className="space-y-5 border-t border-slate-200 bg-slate-50/50 p-4 sm:p-5 lg:border-t-0 lg:border-l">
        {/* 1. Live Status Check */}
        <div className="space-y-2.5">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Current Status
          </h3>
          <div className="space-y-2 rounded-[6px] border border-slate-200 bg-white p-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-600">Printing</span>
              <div className="flex items-center gap-2">
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  {job.successful_printed_quantity.toLocaleString("en-IN")}/
                  {job.required_quantity.toLocaleString("en-IN")}
                </span>
                <Badge variant={getPrintingBadgeVariant(job.printing_status)}>
                  {job.printing_status_label}
                </Badge>
              </div>
            </div>

            {job.actual_printed_surplus > 0 ? (
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-600">Extra in Office</span>
                <span className="font-mono font-semibold text-amber-700 tabular-nums">
                  +{job.actual_printed_surplus.toLocaleString("en-IN")} pcs
                </span>
              </div>
            ) : null}

            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-600">Making</span>
              <Badge variant={isMakingDone ? "success" : makingLocation ? "info" : "neutral"}>
                {isMakingDone
                  ? "Done"
                  : job.making_status === "in_progress"
                    ? "In Progress"
                    : "Not Started"}
              </Badge>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-600">Assigned To</span>
              <span className="font-medium text-slate-900">
                {job.making_location === "by_labour"
                  ? job.making_labourer_name || "By Labour"
                  : job.making_location === "in_office"
                    ? "In Office"
                    : "Unassigned"}
              </span>
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-2">
              <span className="text-slate-600">Dispatched</span>
              <span className="font-mono font-semibold text-emerald-700 tabular-nums">
                {job.item.dispatched_quantity.toLocaleString("en-IN")} /{" "}
                {job.item.ordered_quantity.toLocaleString("en-IN")} pcs
              </span>
            </div>
          </div>
        </div>

        {/* 2. Assign to Office or Labour */}
        <div className="space-y-2.5" data-testid="workspace-assign-section">
          <div className="flex items-center justify-between">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Assign Making
            </h3>
            <Link to="/labour" className="text-[11px] font-medium text-blue-700 hover:underline">
              Labour Directory
            </Link>
          </div>

          <div className="space-y-2.5 rounded-[6px] border border-slate-200 bg-white p-3">
            <div className="grid grid-cols-2 gap-2">
              <Button
                type="button"
                size="sm"
                variant={makingLocation === "in_office" ? "default" : "outline"}
                disabled={!canManageProduction || updateMakingMutation.isPending || isMakingDone}
                onClick={() => {
                  setMakingLocation("in_office");
                  setMakingLabourerId("");
                  updateMakingMutation.mutate({
                    making_location: "in_office",
                    making_labourer: null,
                    making_status:
                      job.making_status === "not_started" ? "in_progress" : undefined,
                  });
                }}
                data-testid="workspace-assign-office-btn"
              >
                <Building2 className="h-3.5 w-3.5" />
                In Office
              </Button>
              <Button
                type="button"
                size="sm"
                variant={makingLocation === "by_labour" ? "default" : "outline"}
                disabled={!canManageProduction || updateMakingMutation.isPending || isMakingDone}
                onClick={() => {
                  setMakingLocation("by_labour");
                  updateMakingMutation.mutate({
                    making_location: "by_labour",
                    making_labourer: makingLabourerId || null,
                    making_status:
                      job.making_status === "not_started" ? "in_progress" : undefined,
                  });
                }}
                data-testid="workspace-assign-labour-btn"
              >
                <HardHat className="h-3.5 w-3.5" />
                By Labour
              </Button>
            </div>

            {makingLocation === "by_labour" ? (
              <div className="space-y-1.5 pt-1">
                <label
                  htmlFor="workspace-labourer-select"
                  className="block text-xs font-medium text-slate-700"
                >
                  Select Labourer
                </label>
                <Select
                  id="workspace-labourer-select"
                  value={makingLabourerId}
                  disabled={!canManageProduction || updateMakingMutation.isPending || isMakingDone}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setMakingLabourerId(nextId);
                    updateMakingMutation.mutate({
                      making_location: "by_labour",
                      making_labourer: nextId || null,
                    });
                  }}
                >
                  <option value="">Choose labourer...</option>
                  {(activeLabourersData?.results || []).map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                      {l.active_jobs_count > 0 ? ` (${l.active_jobs_count} active)` : " (Free)"}
                    </option>
                  ))}
                </Select>
              </div>
            ) : null}
          </div>
        </div>

        {/* 3. Manage Status */}
        <div className="space-y-2.5" data-testid="workspace-status-section">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Manage Status
          </h3>
          <div className="space-y-3 rounded-[6px] border border-slate-200 bg-white p-3">
            {/* Printing Status Control */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700">Printing</span>
                <span className="text-[11px] text-slate-500">{job.printing_status_label}</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {job.printing_status === "not_started" && !isMakingDone ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="w-full"
                    disabled={!canManageProduction || sendToPrintMutation.isPending}
                    onClick={() => sendToPrintMutation.mutate()}
                  >
                    <Printer className="h-3.5 w-3.5" />
                    Mark Sent to Print
                  </Button>
                ) : null}
                {job.printing_status !== "not_started" &&
                !isMakingDone &&
                job.item.dispatched_quantity === 0 ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="w-full"
                    disabled={!canManageProduction || resetPrintingMutation.isPending}
                    onClick={() => resetPrintingMutation.mutate()}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Reset Printing
                  </Button>
                ) : null}
              </div>
            </div>

            {/* Making Status Control */}
            <div className="space-y-1.5 border-t border-slate-100 pt-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700">Making</span>
                <span className="text-[11px] text-slate-500">
                  {isMakingDone
                    ? "Done"
                    : job.making_status === "in_progress"
                      ? "In Progress"
                      : "Not Started"}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={job.making_status === "not_started" ? "default" : "outline"}
                  className="px-2 text-[11.5px]"
                  disabled={
                    !canManageProduction ||
                    updateMakingMutation.isPending ||
                    job.item.dispatched_quantity > 0
                  }
                  onClick={() =>
                    updateMakingMutation.mutate({
                      making_location: makingLocation || "in_office",
                      making_status: "not_started",
                    })
                  }
                >
                  Not Started
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={job.making_status === "in_progress" ? "default" : "outline"}
                  className="px-2 text-[11.5px]"
                  disabled={
                    !canManageProduction ||
                    updateMakingMutation.isPending ||
                    job.item.dispatched_quantity > 0
                  }
                  onClick={() =>
                    updateMakingMutation.mutate({
                      making_location: makingLocation || "in_office",
                      making_status: "in_progress",
                    })
                  }
                >
                  In Progress
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={isMakingDone ? "default" : "outline"}
                  className="px-2 text-[11.5px]"
                  disabled={
                    !canManageProduction ||
                    updateMakingMutation.isPending ||
                    !isPrintingDone
                  }
                  onClick={() =>
                    updateMakingMutation.mutate({
                      making_location: makingLocation || "in_office",
                      making_status: "completed",
                    })
                  }
                >
                  Done
                </Button>
              </div>
              {!isPrintingDone ? (
                <p className="text-[11px] text-slate-500">
                  Complete printing before marking Making as Done.
                </p>
              ) : null}
            </div>

            {/* Dispatch Quick Action */}
            {isMakingDone && job.item.remaining_quantity > 0 && canManageProduction ? (
              <div className="border-t border-slate-100 pt-2.5">
                <Button
                  type="button"
                  size="sm"
                  className="w-full"
                  disabled={updateDispatchMutation.isPending}
                  onClick={() => {
                    setDispatchError(null);
                    setDispatchQtyText(String(job.item.ordered_quantity));
                    updateDispatchMutation.mutate(job.item.ordered_quantity);
                  }}
                >
                  <PackageCheck className="h-3.5 w-3.5" />
                  Dispatch All ({job.item.ordered_quantity.toLocaleString("en-IN")} pcs)
                </Button>
              </div>
            ) : null}
          </div>
        </div>
      </aside>
    </div>
  );
}
