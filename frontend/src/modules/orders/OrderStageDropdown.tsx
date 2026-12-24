import * as React from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Building2,
  Check,
  ChevronDown,
  CreditCard,
  HardHat,
  RotateCcw,
  Tag,
  X,
} from "lucide-react";
import { orderService } from "@/services/orderService";
import { productionService } from "@/services/productionService";
import { ApiClientError } from "@/services/apiClient";
import { useUiShellStore } from "@/hooks/useToastStore";
import { ConfirmDeleteDialog } from "@/components/shared/ConfirmDeleteDialog";
import { cn } from "@/lib/utils";
import type { OrderListItem, OrderListSummaryItem, OrderStageKey } from "@/types/orders";
import type { MakingLocation } from "@/types/production";

type PendingUndoAction =
  | { kind: "undo_printing" }
  | { kind: "undo_making" }
  | { kind: "switch_to_office" }
  | { kind: "undo_ready" }
  | { kind: "undo_dispatch" }
  | null;

interface StageCheckboxRowProps {
  checked: boolean;
  disabled?: boolean;
  label: string;
  hint?: string;
  testId?: string;
  onToggle: () => void;
}

function StageCheckboxRow({
  checked,
  disabled = false,
  label,
  hint,
  testId,
  onToggle,
}: StageCheckboxRowProps): React.ReactElement {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      disabled={disabled}
      onClick={onToggle}
      data-testid={testId}
      className={cn(
        "flex w-full items-start gap-2.5 rounded-[5px] px-2.5 py-2 text-left transition-colors",
        disabled
          ? "cursor-not-allowed bg-slate-100/80"
          : "hover:bg-slate-100/80 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600",
      )}
    >
      <span
        className={cn(
          "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border transition-colors",
          checked
            ? disabled
              ? "border-blue-500 bg-blue-500 text-white"
              : "border-blue-600 bg-blue-600 text-white"
            : disabled
              ? "border-slate-300 bg-slate-200 text-transparent"
              : "border-slate-300 bg-white text-transparent",
        )}
      >
        <Check className="h-3 w-3 stroke-[2.5]" />
      </span>
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            "block text-xs font-medium",
            disabled ? "text-slate-600" : "text-slate-900",
          )}
        >
          {label}
        </span>
        {hint ? (
          <span
            className={cn(
              "block text-[11px]",
              disabled ? "text-slate-600" : "text-slate-500",
            )}
          >
            {hint}
          </span>
        ) : null}
      </span>
    </button>
  );
}

function getStageTriggerButtonClasses(
  stageKey?: OrderStageKey,
  orderStatus?: string,
  stageLabel?: string,
): { button: string; dot: string } {
  if (orderStatus === "cancelled" || stageKey === "cancelled") {
    return {
      button: "border-zinc-300 bg-zinc-800 text-white hover:bg-zinc-700",
      dot: "bg-rose-400",
    };
  }
  if (stageKey === "draft") {
    return {
      button: "border-slate-300 bg-slate-500 text-white hover:bg-slate-600",
      dot: "bg-slate-100",
    };
  }
  if (stageKey === "completed") {
    return {
      button: "border-green-200 bg-green-700 text-white hover:bg-green-600",
      dot: "bg-green-200",
    };
  }
  if (stageKey === "ready_to_dispatch") {
    return {
      button: "border-emerald-200 bg-emerald-500 text-white hover:bg-emerald-400",
      dot: "bg-emerald-50",
    };
  }
  if (stageKey === "partial_dispatch") {
    return {
      button: "border-orange-200 bg-orange-500 text-white hover:bg-orange-400",
      dot: "bg-orange-50",
    };
  }
  if (stageKey === "in_making") {
    if (stageLabel === "At Making") {
      return {
        button: "border-fuchsia-200 bg-fuchsia-600 text-white hover:bg-fuchsia-500",
        dot: "bg-fuchsia-100",
      };
    }
    if (stageLabel === "Needs Labour" || stageLabel === "Labour Fitting") {
      return {
        button: "border-amber-200 bg-amber-400 text-slate-950 hover:bg-amber-300",
        dot: "bg-amber-900",
      };
    }
    if (stageLabel && (stageLabel.startsWith("With ") || stageLabel.startsWith("Split"))) {
      return {
        button: "border-teal-200 bg-teal-600 text-white hover:bg-teal-500",
        dot: "bg-teal-100",
      };
    }
    return {
      button: "border-violet-200 bg-violet-600 text-white hover:bg-violet-500",
      dot: "bg-violet-100",
    };
  }
  if (stageKey === "in_printing") {
    return {
      button: "border-cyan-200 bg-cyan-400 text-slate-950 hover:bg-cyan-300",
      dot: "bg-cyan-950",
    };
  }
  return {
    button: "border-slate-300 bg-slate-900 text-white hover:bg-slate-800",
    dot: "bg-slate-300",
  };
}

export function getItemStageMeta(
  order: OrderListItem,
  item: OrderListSummaryItem,
): { stageKey: OrderStageKey; label: string; title?: string } {
  if (order.status === "cancelled") return { stageKey: "cancelled", label: "Cancelled" };
  if (order.status === "draft") return { stageKey: "draft", label: "Draft" };
  const nilQty = item.nil_quantity ?? 0;
  if (item.ordered_quantity > 0 && item.dispatched_quantity + nilQty >= item.ordered_quantity) {
    return { stageKey: "completed", label: "Dispatched" };
  }
  const job = item.production_job;
  if (!job) {
    if (order.stage_key) {
      return {
        stageKey: order.stage_key,
        label:
          order.stage_key === "ready_to_dispatch"
            ? "Dispatch Ready"
            : order.stage_label || "In Queue",
      };
    }
    return { stageKey: "in_queue", label: "In Queue" };
  }
  const isLanyard = item.category === "lanyard";
  if (job?.is_ready_for_dispatch || job?.is_production_completed || job?.making_status === "completed") {
    if (item.dispatched_quantity > 0) {
      return { stageKey: "partial_dispatch", label: "Partial Dispatch" };
    }
    return { stageKey: "ready_to_dispatch", label: "Dispatch Ready" };
  }
  if (job?.printing_status === "completed") {
    if (isLanyard) {
      if (job.making_location === "by_labour") {
        const splitAssignments = (job.making_assignments || []).filter((a) => Boolean(a.labourer));
        const splitCount = splitAssignments.length;
        if (splitCount > 1) {
          const doneCount = splitAssignments.filter((a) => a.status === "completed").length;
          return {
            stageKey: "in_making",
            label: doneCount > 0 ? `Split ${doneCount}/${splitCount}` : `Split (${splitCount})`,
            title: `${doneCount}/${splitCount} split labourers received`,
          };
        }
        const singleWorkerName =
          splitAssignments[0]?.labourer_name || job.making_labourer_name || "";
        if (singleWorkerName) {
          return {
            stageKey: "in_making",
            label: `With ${singleWorkerName}`,
            title: `Assigned By Labour: ${singleWorkerName}`,
          };
        }
        return {
          stageKey: "in_making",
          label: "Needs Labour",
          title: "By Labour selected — click Send To Labour to assign",
        };
      }
      if (job.making_location === "in_office") {
        return { stageKey: "in_making", label: "Office Fitting" };
      }
      return { stageKey: "in_making", label: "At Fitting" };
    }
    return { stageKey: "in_making", label: "At Making" };
  }
  if (job?.printing_status === "in_progress" || job?.printing_status === "partially_printed") {
    return { stageKey: "in_printing", label: "In Printing" };
  }
  return { stageKey: "in_queue", label: "In Queue" };
}

interface OrderStageDropdownProps {
  order: OrderListItem;
  item: OrderListSummaryItem;
  canManage: boolean;
  onOpenSendToLabour?: () => void;
  onDarkRow?: boolean;
}

export function OrderStageDropdown({
  order,
  item,
  canManage,
  onOpenSendToLabour,
  onDarkRow = false,
}: OrderStageDropdownProps): React.ReactElement {
  const queryClient = useQueryClient();
  const addToast = useUiShellStore((state) => state.addToast);

  const [isOpen, setIsOpen] = React.useState(false);
  const [localError, setLocalError] = React.useState<string | null>(null);
  const [pendingUndo, setPendingUndo] = React.useState<PendingUndoAction>(null);
  const [modalError, setModalError] = React.useState<string | null>(null);
  const [labourCompleteWarning, setLabourCompleteWarning] = React.useState(false);

  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const [coords, setCoords] = React.useState<{ top: number; left: number }>({ top: 0, left: 0 });

  const activeJobId = item.production_job?.id || "";
  const isLanyard = item.category === "lanyard";
  const stageMeta = getItemStageMeta(order, item);

  const updatePosition = React.useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const menuWidth = 316;
    const estimatedHeight = 380;
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - menuWidth - 12));
    const spaceBelow = window.innerHeight - rect.bottom;
    const top =
      spaceBelow >= estimatedHeight || spaceBelow >= rect.top
        ? rect.bottom + 6
        : Math.max(12, rect.top - estimatedHeight - 6);
    setCoords({ top, left });
  }, []);

  React.useEffect(() => {
    if (!isOpen) return;
    updatePosition();
    const handleOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        menuRef.current &&
        !menuRef.current.contains(target) &&
        triggerRef.current &&
        !triggerRef.current.contains(target)
      ) {
        setIsOpen(false);
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleEsc);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleEsc);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [isOpen, updatePosition]);

  const { data: liveJob } = useQuery({
    queryKey: ["production", "job", activeJobId],
    queryFn: () => productionService.getJob(activeJobId),
    enabled: Boolean(isOpen && activeJobId),
  });

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ["orders"] });
    void queryClient.invalidateQueries({ queryKey: ["production"] });
    void queryClient.invalidateQueries({ queryKey: ["clients"] });
    void queryClient.invalidateQueries({ queryKey: ["labourers"] });
    void queryClient.invalidateQueries({ queryKey: ["labour"] });
  };

  const handleError = (err: unknown) => {
    const msg =
      err instanceof ApiClientError ? err.message : "Could not update stage. Try again.";
    setLocalError(msg);
    setModalError(msg);
  };

  const undoDispatchMutation = useMutation({
    mutationFn: () => orderService.updateOrderItemQuantities(item.id, { undo_dispatch: true }),
    onSuccess: () => {
      setLocalError(null);
      setModalError(null);
      setPendingUndo(null);
      setIsOpen(false);
      invalidateAll();
      addToast({
        title: "Dispatch Undone",
        description: `${order.order_number} · ${item.item_name} restored to Dispatch Ready (${item.ordered_quantity.toLocaleString("en-IN")} in office).`,
        variant: "success",
      });
    },
    onError: (err) => {
      const msg = err instanceof ApiClientError ? err.message : "Could not undo dispatch.";
      setModalError(msg);
    },
  });

  const printingStatusMutation = useMutation({
    mutationFn: (status: "not_started" | "in_progress" | "completed") =>
      productionService.updatePrintingStatus(activeJobId, status),
    onSuccess: (updatedJob) => {
      if (activeJobId && updatedJob) {
        queryClient.setQueryData(["production", "job", activeJobId], updatedJob);
      }
      setLocalError(null);
      setPendingUndo(null);
      invalidateAll();
    },
    onError: handleError,
  });

  const makingMutation = useMutation({
    mutationFn: (payload: {
      making_location?: MakingLocation;
      making_status?: "not_started" | "in_progress" | "completed";
      making_labourer?: string | null;
      closeAfter?: boolean;
    }) =>
      productionService.updateMaking(activeJobId, {
        making_location: payload.making_location,
        making_status: payload.making_status,
        making_labourer: payload.making_labourer,
      }),
    onSuccess: (updatedJob, vars) => {
      if (activeJobId && updatedJob) {
        queryClient.setQueryData(["production", "job", activeJobId], updatedJob);
      }
      setLocalError(null);
      setPendingUndo(null);
      invalidateAll();
      if (vars.making_status === "completed") {
        addToast({
          title: "Ready to Dispatch",
          description: `${order.order_number} · ${item.item_name} confirmed done.`,
          variant: "success",
        });
      }
      if (vars.closeAfter) {
        setIsOpen(false);
      }
    },
    onError: handleError,
  });

  const summaryJob = item.production_job;
  const printingStatus = liveJob?.printing_status ?? summaryJob?.printing_status ?? "not_started";
  const makingLocation = (liveJob?.making_location ??
    summaryJob?.making_location ??
    "") as MakingLocation;
  const makingStatus = liveJob?.making_status ?? summaryJob?.making_status ?? "not_started";
  const makingLabourerId = liveJob?.making_labourer ?? "";
  const makingLabourerName =
    liveJob?.making_labourer_name ?? summaryJob?.making_labourer_name ?? "";
  const hasAnyLabourAssigned = Boolean(
    makingLabourerId ||
      makingLabourerName ||
      (liveJob?.making_assignments || []).some((a) => Boolean(a.labourer)) ||
      (summaryJob?.making_assignments || []).some((a) => Boolean(a.labourer)),
  );
  const isPrintingStarted =
    printingStatus === "in_progress" ||
    printingStatus === "partially_printed" ||
    printingStatus === "completed";
  const isPrintingDone = printingStatus === "completed";
  const isMakingDone =
    Boolean(liveJob?.is_production_completed ?? summaryJob?.is_production_completed) ||
    makingStatus === "completed";
  const isDispatched =
    item.ordered_quantity > 0 &&
    item.dispatched_quantity + (item.nil_quantity ?? 0) >= item.ordered_quantity;
  const alreadyDispatchedAny = item.dispatched_quantity > 0 || (item.nil_quantity ?? 0) > 0;

  // For Lanyard Fitting: By Labour must first be marked received/complete via Send To Labour drawer;
  // In Office fitting can confirm Ready to Dispatch directly once Assigned.
  const requiresLabourDrawerCompletion =
    isLanyard && isPrintingDone && !isMakingDone && makingLocation === "by_labour";

  const isBusy =
    printingStatusMutation.isPending || makingMutation.isPending || undoDispatchMutation.isPending;
  const canEdit = canManage && order.status !== "cancelled" && order.status !== "draft";

  const stageTone = getStageTriggerButtonClasses(
    stageMeta.stageKey,
    order.status,
    stageMeta.label,
  );

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          setLocalError(null);
          setModalError(null);
          setLabourCompleteWarning(false);
          setIsOpen((prev) => !prev);
        }}
        title={stageMeta.title || "Click to select stage"}
        data-testid={`stage-btn-${order.order_number}-${item.category}`}
        className={cn(
          "inline-flex h-7 w-[7.75rem] xl:w-[8.625rem] 2xl:w-[9.125rem] cursor-pointer items-center justify-between gap-1 whitespace-nowrap rounded-[4px] border px-1.5 text-[10.5px] xl:text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600",
          stageTone.button,
          onDarkRow && "border-white/50 ring-1 ring-white/30 shadow-xs",
        )}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <span className={cn("h-1.5 w-1.5 shrink-0 rounded-[2px]", stageTone.dot)} />
          <span className="truncate">{stageMeta.label}</span>
        </span>
        <ChevronDown
          className={cn(
            "h-3.5 w-3.5 shrink-0 opacity-70 transition-transform duration-150",
            isOpen && "rotate-180 opacity-100",
          )}
        />
      </button>

      {isOpen
        ? createPortal(
            <div
              ref={menuRef}
              role="dialog"
              aria-label={`Stage checklist for ${order.order_number} ${item.item_name}`}
              data-testid={`stage-dropdown-${order.order_number}-${item.category}`}
              style={{ top: coords.top, left: coords.left }}
              className="animate-dropdown-pop-in fixed z-50 max-h-[calc(100vh-24px)] w-[19.75rem] overflow-y-auto rounded-[6px] border border-slate-200 bg-white p-3 shadow-xl"
            >
              {/* Header */}
              <div className="mb-2.5 flex items-center justify-between border-b border-slate-100 pb-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    {isLanyard ? (
                      <Tag className="h-3.5 w-3.5 shrink-0 text-violet-600" />
                    ) : (
                      <CreditCard className="h-3.5 w-3.5 shrink-0 text-blue-600" />
                    )}
                    <span className="truncate text-xs font-semibold text-slate-900">
                      {order.order_number} · {item.item_name}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-slate-500">
                    {order.client_name} · {item.ordered_quantity.toLocaleString("en-IN")} pcs
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="rounded-[4px] p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                  aria-label="Close stage dropdown"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              {localError ? (
                <div className="mb-2 rounded-[4px] border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] text-red-700">
                  {localError}
                </div>
              ) : null}

              {!activeJobId ? (
                <p className="px-2 py-3 text-xs text-slate-500">
                  No production job found for this item.
                </p>
              ) : (
                <div className="space-y-1">
                  {labourCompleteWarning ? (
                    <div
                      data-testid="stage-labour-complete-warning"
                      role="alert"
                      className="mb-2 rounded-[5px] border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-950"
                    >
                      <div className="flex items-start gap-2">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                        <div className="min-w-0 flex-1 space-y-1">
                          <p className="font-semibold text-amber-950">
                            Complete Labour Fitting First
                          </p>
                          <p className="leading-relaxed text-amber-900">
                            This order is in By Labour fitting. First mark it received / completed
                            from the Send To Labour drawer (step before Ready to Dispatch).
                          </p>
                          <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1">
                            <button
                              type="button"
                              onClick={() => setLabourCompleteWarning(false)}
                              data-testid="stage-labour-warning-dismiss-btn"
                              className="rounded-[4px] border border-amber-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                            >
                              OK
                            </button>
                            {onOpenSendToLabour ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setLabourCompleteWarning(false);
                                  setIsOpen(false);
                                  onOpenSendToLabour();
                                }}
                                data-testid="stage-open-send-labour-btn"
                                className="rounded-[4px] bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-700"
                              >
                                Open Send To Labour
                              </button>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : null}

                  {/* 1. Printing (Sent to Print) */}
                  <StageCheckboxRow
                    checked={isPrintingStarted}
                    disabled={
                      !canEdit || isBusy || isPrintingDone || isMakingDone || alreadyDispatchedAny
                    }
                    label="1. Printing"
                    hint={
                      isPrintingDone
                        ? isLanyard
                          ? "Undo At Fitting first"
                          : "Undo Making first"
                        : isPrintingStarted
                          ? "Sent for printing — click to undo"
                          : "Sent for printing"
                    }
                    testId="stage-check-printing-start"
                    onToggle={() => {
                      if (isPrintingStarted) {
                        setModalError(null);
                        setIsOpen(false);
                        setPendingUndo({ kind: "undo_printing" });
                      } else {
                        setPendingUndo(null);
                        printingStatusMutation.mutate("in_progress");
                      }
                    }}
                  />

                  {/* 2. ID Card -> Making (No assign) | Lanyard -> At Fitting (Assign In Office / By Labour) */}
                  <StageCheckboxRow
                    checked={isPrintingDone}
                    disabled={
                      !canEdit || isBusy || !isPrintingStarted || isMakingDone || alreadyDispatchedAny
                    }
                    label={isLanyard ? "2. At Fitting" : "2. Making"}
                    hint={
                      !isPrintingStarted
                        ? "Move to 1. Printing first"
                        : isMakingDone
                          ? "Undo Ready to Dispatch first"
                          : !isLanyard
                            ? isPrintingDone
                              ? "Card printed — in office making"
                              : "Moves ID Card from Printing to Making"
                            : isPrintingDone
                              ? makingLocation === "in_office"
                                ? "Fitting In Office"
                                : makingLocation === "by_labour"
                                  ? hasAnyLabourAssigned
                                    ? makingLabourerName
                                      ? `By Labour (${makingLabourerName})`
                                      : `By Labour (${(liveJob?.making_assignments ?? summaryJob?.making_assignments ?? []).filter((a) => Boolean(a.labourer)).length || "Split"})`
                                    : "By Labour — click Send To Labour"
                                  : "Choose Fitting: In Office or By Labour"
                              : "Moves Lanyard from Printing to Fitting"
                    }
                    testId="stage-check-making"
                    onToggle={() => {
                      if (isPrintingDone) {
                        setModalError(null);
                        setIsOpen(false);
                        setPendingUndo({ kind: "undo_making" });
                      } else {
                        setPendingUndo(null);
                        printingStatusMutation.mutate("completed");
                      }
                    }}
                  />

                  {/* Assign Fitting To ONLY appears for Lanyards once moved ahead to Fitting */}
                  {isLanyard && isPrintingDone && !isMakingDone ? (
                    <div
                      className="ml-6 space-y-2 rounded-[6px] border border-slate-200 bg-slate-50/90 p-2.5"
                      data-testid="stage-assign-box"
                    >
                      <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                        <span>Assign Fitting To</span>
                        {makingLocation === "by_labour" ? (
                          <span className="text-amber-700">By Labour</span>
                        ) : makingLocation === "in_office" ? (
                          <span className="text-blue-700">In Office</span>
                        ) : null}
                      </div>

                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          disabled={!canEdit || isBusy}
                          onClick={() => {
                            if (makingLocation === "by_labour") {
                              setLabourCompleteWarning(false);
                              setModalError(null);
                              setIsOpen(false);
                              setPendingUndo({ kind: "switch_to_office" });
                              return;
                            }
                            setLabourCompleteWarning(false);
                            setPendingUndo(null);
                            makingMutation.mutate({
                              making_location: "in_office",
                              making_labourer: null,
                              making_status: "in_progress",
                              closeAfter: true,
                            });
                          }}
                          data-testid="stage-assign-office-btn"
                          className={cn(
                            "inline-flex h-8 items-center justify-center gap-1.5 rounded-[4px] border text-xs font-medium transition-colors",
                            makingLocation === "in_office"
                              ? "border-blue-600 bg-blue-600 text-white shadow-2xs"
                              : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100",
                            !canEdit && "cursor-not-allowed opacity-55",
                          )}
                        >
                          <Building2 className="h-3.5 w-3.5" />
                          In Office
                        </button>
                        <button
                          type="button"
                          disabled={!canEdit || isBusy}
                          onClick={() => {
                            setPendingUndo(null);
                            makingMutation.mutate({
                              making_location: "by_labour",
                              making_labourer: makingLabourerId || null,
                              making_status: "in_progress",
                              closeAfter: true,
                            });
                          }}
                          data-testid="stage-assign-labour-btn"
                          className={cn(
                            "inline-flex h-8 items-center justify-center gap-1.5 rounded-[4px] border text-xs font-medium transition-colors",
                            makingLocation === "by_labour"
                              ? "border-amber-600 bg-amber-600 text-white shadow-2xs"
                              : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100",
                            !canEdit && "cursor-not-allowed opacity-55",
                          )}
                        >
                          <HardHat className="h-3.5 w-3.5" />
                          By Labour
                        </button>
                      </div>
                    </div>
                  ) : null}

                  {/* 3. Next Gate: Ready to Dispatch */}
                  <StageCheckboxRow
                    checked={isMakingDone}
                    disabled={
                      !canEdit ||
                      isBusy ||
                      alreadyDispatchedAny ||
                      !isPrintingDone ||
                      (!isMakingDone &&
                        isLanyard &&
                        makingLocation !== "in_office" &&
                        makingLocation !== "by_labour")
                    }
                    label="3. Ready to Dispatch"
                    hint={
                      !isPrintingDone
                        ? isLanyard
                          ? "Move to At Fitting first"
                          : "Move to Making first"
                        : requiresLabourDrawerCompletion
                          ? "First mark complete in Send To Labour drawer"
                          : isLanyard && !isMakingDone && makingLocation !== "in_office"
                            ? "Assign In Office or By Labour first"
                            : isMakingDone
                              ? alreadyDispatchedAny
                                ? "Undo Dispatch first"
                                : "Confirmed done — click to undo"
                              : isLanyard
                                ? "Confirm fitting is done"
                                : "Confirm card making is done"
                    }
                    testId="stage-check-making-done"
                    onToggle={() => {
                      if (isMakingDone) {
                        setLabourCompleteWarning(false);
                        setModalError(null);
                        setIsOpen(false);
                        setPendingUndo({ kind: "undo_ready" });
                      } else if (requiresLabourDrawerCompletion) {
                        setPendingUndo(null);
                        setLabourCompleteWarning(true);
                      } else {
                        setPendingUndo(null);
                        setLabourCompleteWarning(false);
                        makingMutation.mutate({
                          making_location: isLanyard ? makingLocation || "in_office" : "in_office",
                          making_status: "completed",
                        });
                      }
                    }}
                  />

                  {alreadyDispatchedAny ? (
                    <div className="mt-1.5 flex items-center justify-between gap-2 rounded-[5px] border border-slate-200 bg-slate-50 px-2.5 py-2">
                      <div className="min-w-0 text-[11px]">
                        <span className="font-semibold text-slate-800">
                          {isDispatched ? "Dispatched in Full" : `Dispatched ${item.dispatched_quantity} pcs`}
                        </span>
                        {(item.nil_quantity ?? 0) > 0 ? (
                          <span className="block text-[10.5px] text-slate-500">
                            Nil cleared: {(item.nil_quantity ?? 0).toLocaleString("en-IN")} pcs
                          </span>
                        ) : null}
                      </div>
                      {canEdit ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setModalError(null);
                            setIsOpen(false);
                            setPendingUndo({ kind: "undo_dispatch" });
                          }}
                          data-testid={`stage-undo-dispatch-btn-${order.order_number}-${item.category}`}
                          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-[4px] border border-amber-300 bg-amber-50 px-2 text-[11px] font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Undo Dispatch
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              )}
            </div>,
            document.body,
          )
        : null}

      <ConfirmDeleteDialog
        open={Boolean(pendingUndo)}
        onOpenChange={(open) => {
          if (!open && !isBusy) {
            setPendingUndo(null);
            setModalError(null);
          }
        }}
        title={
          pendingUndo?.kind === "undo_dispatch"
            ? "Undo Dispatch & Restore to Office"
            : pendingUndo?.kind === "undo_printing"
              ? "Undo Printing Step"
              : pendingUndo?.kind === "undo_making"
                ? isLanyard
                  ? "Undo At Fitting Step"
                  : "Undo Making Step"
                : pendingUndo?.kind === "switch_to_office"
                  ? "Switch Fitting to In Office"
                  : "Undo Ready to Dispatch"
        }
        description={
          pendingUndo?.kind === "undo_dispatch"
            ? "Return all dispatched pieces back to Dispatch Ready in office?"
            : pendingUndo?.kind === "undo_printing"
              ? "Move back to In Queue?"
              : pendingUndo?.kind === "undo_making"
                ? `Move back to 1. Printing${isLanyard ? " and clear fitting assignment" : ""}?`
                : pendingUndo?.kind === "switch_to_office"
                  ? "Switch fitting from By Labour to In Office?"
                  : `Move back to ${isLanyard ? "2. At Fitting" : "2. Making"}?`
        }
        targetName={`${order.order_number} — ${item.item_name} (${order.client_name})`}
        details={
          pendingUndo?.kind === "undo_dispatch"
            ? [
                {
                  label: "Currently Dispatched",
                  value: `${item.dispatched_quantity.toLocaleString("en-IN")} pcs`,
                },
                ...((item.nil_quantity ?? 0) > 0
                  ? [
                      {
                        label: "Currently Nil",
                        value: `${(item.nil_quantity ?? 0).toLocaleString("en-IN")} pcs`,
                      },
                    ]
                  : []),
                {
                  label: "Restored In Office",
                  value: `${item.ordered_quantity.toLocaleString("en-IN")} pcs`,
                },
              ]
            : [
                { label: "Current Stage", value: stageMeta.label },
                { label: "Quantity", value: `${item.ordered_quantity.toLocaleString("en-IN")} pcs` },
              ]
        }
        warningNote={
          pendingUndo?.kind === "undo_dispatch"
            ? "Moves this order back to Active Orders (Dispatch Ready) with 0 sent."
            : pendingUndo?.kind === "undo_making" && isLanyard
              ? "Items already given to labour stay saved on their record."
              : pendingUndo?.kind === "switch_to_office"
                ? "Clears current labour assignment. Items already given stay on their record."
                : "Reverts this stage step."
        }
        requirePin={pendingUndo?.kind === "undo_dispatch"}
        icon="undo"
        actionTone="warning"
        confirmLabel={pendingUndo?.kind === "undo_dispatch" ? "Undo Dispatch" : "Confirm Undo"}
        pendingLabel="Reverting..."
        isPending={isBusy}
        errorMessage={modalError}
        onConfirm={() => {
          if (!pendingUndo) return;
          setModalError(null);
          if (pendingUndo.kind === "undo_dispatch") {
            undoDispatchMutation.mutate();
          } else if (pendingUndo.kind === "undo_printing") {
            printingStatusMutation.mutate("not_started");
          } else if (pendingUndo.kind === "undo_making") {
            printingStatusMutation.mutate("in_progress");
          } else if (pendingUndo.kind === "switch_to_office") {
            makingMutation.mutate({
              making_location: "in_office",
              making_labourer: null,
              making_status: "in_progress",
              closeAfter: true,
            });
          } else {
            makingMutation.mutate({
              making_location: isLanyard ? makingLocation || "in_office" : "in_office",
              making_status: "in_progress",
            });
          }
        }}
        testId={
          pendingUndo?.kind === "undo_dispatch"
            ? "undo-dispatch-confirm-dialog"
            : "stage-undo-confirm-dialog"
        }
      />
    </>
  );
}
