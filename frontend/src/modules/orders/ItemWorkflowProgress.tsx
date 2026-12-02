import * as React from "react";
import { AlertCircle, Check, PackageCheck, Printer, Wrench } from "lucide-react";
import { cn } from "@/lib/utils";
import type { ItemCategory } from "@/types/orders";
import type { PrintingStatus, ProductionJobSummary } from "@/types/production";

export type StepState = "completed" | "current" | "pending" | "blocked";

export interface WorkflowStep {
  key: string;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
  state: StepState;
  statusText: string;
  detailText?: string;
  blockingReason?: string;
}

interface ItemWorkflowProgressProps {
  category: ItemCategory;
  job?: ProductionJobSummary | null;
  orderedQuantity: number;
  dispatchedQuantity: number;
  isCancelled?: boolean;
  className?: string;
}

export function computeWorkflowSteps(
  _category: ItemCategory,
  job: ProductionJobSummary | null | undefined,
  orderedQuantity: number,
  dispatchedQuantity: number,
  isCancelled = false,
): WorkflowStep[] {
  if (isCancelled) {
    return [
      {
        key: "cancelled",
        label: "Order Cancelled",
        shortLabel: "Cancelled",
        icon: AlertCircle,
        state: "blocked",
        statusText: "Cancelled",
        detailText: "Order was cancelled.",
      },
    ];
  }

  // Step 1: Printing (no Design step; order starts ready for printing)
  const printingStatus: PrintingStatus = job?.printing_status || "not_started";
  const printedQty = job?.successful_printed_quantity || 0;
  const requiredQty = job?.required_quantity ?? orderedQuantity;
  const isPrintingDone =
    printingStatus === "completed" || (requiredQty === 0 && (job?.is_production_completed ?? false)) || (requiredQty > 0 && printedQty >= requiredQty);
  const isSentToPrint = printingStatus === "in_progress" || printingStatus === "partially_printed";

  const printingStep: WorkflowStep = {
    key: "printing",
    label: "1. Printing",
    shortLabel: "Printing",
    icon: Printer,
    state: isPrintingDone ? "completed" : "current",
    statusText: isPrintingDone
      ? requiredQty === 0
        ? "From Prev. Stock"
        : `Printed (${printedQty.toLocaleString("en-IN")} pcs)`
      : isSentToPrint
        ? printedQty > 0
          ? `${printedQty.toLocaleString("en-IN")} / ${requiredQty.toLocaleString("en-IN")} pcs`
          : "Sent for Printing"
        : "Not Sent",
    detailText: isPrintingDone
      ? "Printing completed"
      : isSentToPrint
        ? "Item went for printing"
        : "Awaiting print run",
  };

  // Step 2: Making (In Office vs By Labour, and status Done / In Progress / Pending)
  const makingLoc = job?.making_location || "";
  const makingLocLabel =
    makingLoc === "in_office" ? "In Office" : makingLoc === "by_labour" ? "By Labour" : "Select Mode";
  const makingStatus = job?.making_status || "not_started";
  const isMakingDone =
    makingStatus === "completed" ||
    Boolean(job?.is_production_completed) ||
    Boolean(job?.is_ready_for_dispatch);
  const isMakingActive = isPrintingDone && !isMakingDone;

  const makingStep: WorkflowStep = {
    key: "making",
    label: "2. Making",
    shortLabel: "Making",
    icon: Wrench,
    state: isMakingDone ? "completed" : isMakingActive ? "current" : "pending",
    statusText: isMakingDone
      ? `${makingLocLabel} · Done`
      : isMakingActive
        ? makingStatus === "in_progress"
          ? `${makingLocLabel} · In Progress`
          : makingLoc
            ? `${makingLocLabel} · Pending`
            : "Select Office / Labour"
        : "Awaiting Printing",
    detailText: isMakingDone
      ? `Finished (${makingLocLabel})`
      : isPrintingDone
        ? "Finish items in office or by labour"
        : "Blocked until printing completes",
  };

  // Step 3: Completed & Dispatch
  const isDispatched = dispatchedQuantity >= orderedQuantity && orderedQuantity > 0;
  const isCompletedReady = isMakingDone;
  const surplusInOffice = job?.actual_printed_surplus || 0;
  const remainingDue = Math.max(0, orderedQuantity - dispatchedQuantity);

  const dispatchStep: WorkflowStep = {
    key: "dispatch",
    label: "3. Dispatch",
    shortLabel: "Dispatch",
    icon: PackageCheck,
    state: isDispatched ? "completed" : isCompletedReady ? "current" : "pending",
    statusText: isDispatched
      ? surplusInOffice > 0
        ? `Gone (${dispatchedQuantity}) · ${surplusInOffice} in office`
        : `Dispatched (${dispatchedQuantity.toLocaleString("en-IN")})`
      : isCompletedReady
        ? dispatchedQuantity > 0
          ? `Partial (${dispatchedQuantity} gone, ${remainingDue} left)`
          : "Completed · Ready"
        : "Not Completed",
    detailText: isDispatched
      ? "All ordered items dispatched"
      : isCompletedReady
        ? "Ready to dispatch to client"
        : "Pending making completion",
  };

  return [printingStep, makingStep, dispatchStep];
}

export function ItemWorkflowProgress({
  category,
  job,
  orderedQuantity,
  dispatchedQuantity,
  isCancelled = false,
  className,
}: ItemWorkflowProgressProps): React.ReactElement {
  const steps = React.useMemo(
    () => computeWorkflowSteps(category, job, orderedQuantity, dispatchedQuantity, isCancelled),
    [category, job, orderedQuantity, dispatchedQuantity, isCancelled],
  );

  return (
    <div className={cn("w-full space-y-2 select-none", className)}>
      <div className="flex w-full items-center justify-between gap-1 overflow-x-auto py-1">
        {steps.map((step, idx) => {
          const isFirst = idx === 0;
          return (
            <React.Fragment key={step.key}>
              {!isFirst && (
                <div
                  className={cn(
                    "h-0.5 min-w-4 flex-1 transition-colors sm:min-w-8",
                    step.state === "completed"
                      ? "bg-emerald-500"
                      : step.state === "current"
                        ? "bg-blue-400"
                        : "bg-slate-200",
                  )}
                />
              )}

              <div
                className={cn(
                  "group relative flex shrink-0 items-center gap-2 rounded-[8px] border px-2.5 py-1.5 transition-all",
                  step.state === "completed" &&
                    "border-emerald-300 bg-emerald-50/70 text-emerald-950",
                  step.state === "current" &&
                    "border-blue-400 bg-blue-50/90 text-blue-950 shadow-sm ring-2 ring-blue-200/60",
                  step.state === "pending" &&
                    "border-slate-200 bg-slate-50/60 text-slate-500 opacity-80",
                  step.state === "blocked" && "border-amber-300 bg-amber-50 text-amber-950",
                )}
                title={step.blockingReason || step.detailText}
              >
                <div
                  className={cn(
                    "flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold",
                    step.state === "completed" && "bg-emerald-600 text-white",
                    step.state === "current" && "bg-blue-600 text-white",
                    step.state === "pending" && "bg-slate-200 text-slate-600",
                    step.state === "blocked" && "bg-amber-600 text-white",
                  )}
                >
                  {step.state === "completed" ? (
                    <Check className="h-3 w-3 stroke-[3]" />
                  ) : step.state === "blocked" ? (
                    "!"
                  ) : (
                    idx + 1
                  )}
                </div>

                <div className="min-w-0 text-left">
                  <p
                    className={cn(
                      "text-[12px] font-semibold leading-tight",
                      step.state === "completed" && "text-emerald-900",
                      step.state === "current" && "font-bold text-blue-900",
                      step.state === "pending" && "text-slate-600",
                      step.state === "blocked" && "text-amber-900",
                    )}
                  >
                    {step.label}
                  </p>
                  <p
                    className={cn(
                      "truncate text-[11px] leading-tight",
                      step.state === "completed" && "font-medium text-emerald-700",
                      step.state === "current" && "font-medium text-blue-700",
                      step.state === "pending" && "text-slate-400",
                      step.state === "blocked" && "text-amber-700",
                    )}
                  >
                    {step.statusText}
                  </p>
                </div>
              </div>
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
}

export interface ItemNextAction {
  actionId:
    | "record_printing"
    | "update_making"
    | "update_dispatch"
    | "all_completed"
    | "none";
  label: string;
  variant: "default" | "secondary" | "outline" | "success";
  description: string;
  isAvailable: boolean;
  canExecute: boolean;
  blockingMessage?: string;
}

export function resolveItemNextAction(
  _category: ItemCategory,
  job: ProductionJobSummary | null | undefined,
  orderedQuantity: number,
  dispatchedQuantity: number,
  userPermissions: string[] = [],
  isOrderCancelled = false,
): ItemNextAction {
  if (isOrderCancelled) {
    return {
      actionId: "none",
      label: "Cancelled",
      variant: "outline",
      description: "Order is cancelled.",
      isAvailable: false,
      canExecute: false,
    };
  }

  const canManageProduction =
    userPermissions.includes("production.manage") || userPermissions.length === 0;
  const canManageOrders =
    userPermissions.includes("orders.manage") || userPermissions.length === 0;

  const printingStatus = job?.printing_status || "not_started";
  const printedQty = job?.successful_printed_quantity || 0;
  const requiredQty = job?.required_quantity ?? orderedQuantity;
  const isPrintingDone =
    printingStatus === "completed" ||
    (requiredQty === 0 && Boolean(job?.is_production_completed)) ||
    (requiredQty > 0 && printedQty >= requiredQty);

  if (!isPrintingDone) {
    return {
      actionId: "record_printing",
      label: printingStatus === "in_progress" ? "Mark Printed" : "Send for Printing",
      variant: "default",
      description:
        printedQty > 0
          ? `${printedQty.toLocaleString("en-IN")} of ${requiredQty.toLocaleString("en-IN")} pcs printed.`
          : "Not sent to print yet. Send for printing or record run output.",
      isAvailable: true,
      canExecute: canManageProduction,
    };
  }

  const isMakingDone =
    job?.making_status === "completed" ||
    Boolean(job?.is_production_completed) ||
    Boolean(job?.is_ready_for_dispatch);

  if (!isMakingDone) {
    return {
      actionId: "update_making",
      label: job?.making_location ? "Complete Making" : "Assign Office / Labour",
      variant: "default",
      description: "Choose In Office or By Labour and mark making Done.",
      isAvailable: true,
      canExecute: canManageProduction,
    };
  }

  if (dispatchedQuantity < orderedQuantity) {
    return {
      actionId: "update_dispatch",
      label: "Record Dispatch",
      variant: "default",
      description: `${(orderedQuantity - dispatchedQuantity).toLocaleString("en-IN")} pcs completed and ready to dispatch.`,
      isAvailable: true,
      canExecute: canManageOrders,
    };
  }

  return {
    actionId: "all_completed",
    label: "Dispatched",
    variant: "success",
    description: "All ordered units are completed and dispatched.",
    isAvailable: false,
    canExecute: false,
  };
}
