import * as React from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Check, CreditCard, HardHat, Tag, X } from "lucide-react";
import { labourService } from "@/services/labourService";
import { productionService } from "@/services/productionService";
import { ApiClientError } from "@/services/apiClient";
import { useUiShellStore } from "@/hooks/useToastStore";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/select";
import { cn, getOrderStageBadgeVariant } from "@/lib/utils";
import type { OrderListItem, OrderListSummaryItem } from "@/types/orders";
import type { MakingLocation } from "@/types/production";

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
          ? "cursor-not-allowed opacity-50"
          : "hover:bg-slate-100/80 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600",
      )}
    >
      <span
        className={cn(
          "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border transition-colors",
          checked
            ? "border-blue-600 bg-blue-600 text-white"
            : "border-slate-300 bg-white text-transparent",
        )}
      >
        <Check className="h-3 w-3 stroke-[2.5]" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-medium text-slate-900">{label}</span>
        {hint ? <span className="block text-[11px] text-slate-500">{hint}</span> : null}
      </span>
    </button>
  );
}

interface OrderStageDropdownProps {
  order: OrderListItem;
  canManage: boolean;
}

export function OrderStageDropdown({
  order,
  canManage,
}: OrderStageDropdownProps): React.ReactElement {
  const queryClient = useQueryClient();
  const addToast = useUiShellStore((state) => state.addToast);

  const [isOpen, setIsOpen] = React.useState(false);
  const [selectedItemId, setSelectedItemId] = React.useState<string>(
    () => order.items_summary?.[0]?.id || "",
  );
  const [localError, setLocalError] = React.useState<string | null>(null);
  const [makingExpanded, setMakingExpanded] = React.useState(false);

  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const [coords, setCoords] = React.useState<{ top: number; left: number }>({ top: 0, left: 0 });

  const items: OrderListSummaryItem[] = order.items_summary || [];
  const activeSummaryItem =
    items.find((it) => it.id === selectedItemId) || items[0] || null;
  const activeJobId = activeSummaryItem?.production_job?.id || "";

  React.useEffect(() => {
    if (!items.some((it) => it.id === selectedItemId)) {
      setSelectedItemId(items[0]?.id || "");
    }
  }, [items, selectedItemId]);

  const updatePosition = React.useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const menuWidth = 310;
    const estimatedHeight = 360;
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

  const { data: activeLabourers } = useQuery({
    queryKey: ["labourers", "active-for-panel"],
    queryFn: () => labourService.listLabourers({ is_active: true }),
    enabled: Boolean(isOpen),
  });

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ["orders"] });
    void queryClient.invalidateQueries({ queryKey: ["production"] });
    void queryClient.invalidateQueries({ queryKey: ["clients"] });
    void queryClient.invalidateQueries({ queryKey: ["labourers"] });
    void queryClient.invalidateQueries({ queryKey: ["labour"] });
  };

  const handleError = (err: unknown) => {
    setLocalError(
      err instanceof ApiClientError ? err.message : "Could not update stage. Try again.",
    );
  };

  const printingStatusMutation = useMutation({
    mutationFn: (status: "not_started" | "in_progress" | "completed") =>
      productionService.updatePrintingStatus(activeJobId, status),
    onSuccess: (_data, status) => {
      setLocalError(null);
      if (status === "completed") {
        setMakingExpanded(true);
      }
      invalidateAll();
    },
    onError: handleError,
  });

  const makingMutation = useMutation({
    mutationFn: (payload: {
      making_location?: MakingLocation;
      making_status?: "not_started" | "in_progress" | "completed";
      making_labourer?: string | null;
    }) =>
      productionService.updateMaking(activeJobId, {
        making_location: payload.making_location,
        making_status: payload.making_status,
        making_labourer: payload.making_labourer,
      }),
    onSuccess: (_data, vars) => {
      setLocalError(null);
      invalidateAll();
      if (vars.making_status === "completed") {
        addToast({
          title: "Ready to Dispatch",
          description: `${order.order_number} (${activeSummaryItem?.item_name || "Item"}) confirmed done.`,
          variant: "success",
        });
      }
    },
    onError: handleError,
  });

  // Derive live stage flags from liveJob or summary fallback
  const summaryJob = activeSummaryItem?.production_job;
  const printingStatus = liveJob?.printing_status ?? summaryJob?.printing_status ?? "not_started";
  const makingLocation = (liveJob?.making_location ??
    summaryJob?.making_location ??
    "") as MakingLocation;
  const makingStatus = liveJob?.making_status ?? summaryJob?.making_status ?? "not_started";
  const makingLabourerId = liveJob?.making_labourer ?? "";
  const makingLabourerName =
    liveJob?.making_labourer_name ?? summaryJob?.making_labourer_name ?? "";
  const isPrintingStarted =
    printingStatus === "in_progress" ||
    printingStatus === "partially_printed" ||
    printingStatus === "completed";
  const isPrintingDone = printingStatus === "completed";
  const isMakingDone =
    Boolean(liveJob?.is_production_completed ?? summaryJob?.is_production_completed) ||
    makingStatus === "completed";
  const isDispatched =
    activeSummaryItem !== null &&
    activeSummaryItem.ordered_quantity > 0 &&
    activeSummaryItem.dispatched_quantity >= activeSummaryItem.ordered_quantity;
  const alreadyDispatchedAny = (activeSummaryItem?.dispatched_quantity ?? 0) > 0;

  // Assigned gate: cannot confirm Making Done until assigned In Office OR By Labour (with labourer selected)
  const isAssigned =
    makingLocation === "in_office" ||
    (makingLocation === "by_labour" && Boolean(makingLabourerId || makingLabourerName));

  const isBusy = printingStatusMutation.isPending || makingMutation.isPending;
  const canEdit = canManage && order.status !== "cancelled" && order.status !== "draft";

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          setLocalError(null);
          setMakingExpanded(isPrintingDone && !isMakingDone);
          setIsOpen((prev) => !prev);
        }}
        title="Click to select stage"
        data-testid={`stage-btn-${order.order_number}`}
        className="inline-block rounded-[4px] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600"
      >
        <Badge
          dot
          variant={getOrderStageBadgeVariant(order.stage_key, order.status)}
          className="cursor-pointer hover:brightness-95"
        >
          {order.stage_label || order.status_label}
        </Badge>
      </button>

      {isOpen
        ? createPortal(
            <div
              ref={menuRef}
              role="dialog"
              aria-label={`Stage checklist for ${order.order_number}`}
              data-testid={`stage-dropdown-${order.order_number}`}
              style={{ top: coords.top, left: coords.left }}
              className="fixed z-50 w-[310px] rounded-[6px] border border-slate-200 bg-white p-2.5 shadow-lg"
            >
              {/* Header */}
              <div className="mb-2 flex items-center justify-between border-b border-slate-100 pb-2">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900">
                    {order.order_number} · Select Stage
                  </p>
                  <p className="truncate text-[11px] text-slate-500">{order.client_name}</p>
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

              {/* Multi-item switcher if needed */}
              {items.length > 1 ? (
                <div className="mb-2 flex flex-wrap gap-1 border-b border-slate-100 pb-2">
                  {items.map((it) => {
                    const active = it.id === activeSummaryItem?.id;
                    return (
                      <button
                        key={it.id}
                        type="button"
                        onClick={() => {
                          setLocalError(null);
                          setSelectedItemId(it.id);
                          const j = it.production_job;
                          setMakingExpanded(
                            j?.printing_status === "completed" && !j?.is_production_completed,
                          );
                        }}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-[4px] border px-2 py-1 text-[11px] font-medium transition-colors",
                          active
                            ? "border-blue-500 bg-blue-50 text-blue-800"
                            : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50",
                        )}
                      >
                        {it.category === "id_card" ? (
                          <CreditCard className="h-3 w-3" />
                        ) : (
                          <Tag className="h-3 w-3" />
                        )}
                        <span>{it.item_name}</span>
                      </button>
                    );
                  })}
                </div>
              ) : null}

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
                  {/* 1. Printing (Sent / In Progress) */}
                  <StageCheckboxRow
                    checked={isPrintingStarted}
                    disabled={!canEdit || isBusy || isMakingDone || alreadyDispatchedAny}
                    label="1. Printing (Sent to Print)"
                    hint={isPrintingDone ? "Printing completed" : undefined}
                    testId="stage-check-printing-start"
                    onToggle={() => {
                      if (isPrintingStarted) {
                        printingStatusMutation.mutate("not_started");
                      } else {
                        printingStatusMutation.mutate("in_progress");
                      }
                    }}
                  />

                  {/* 2. Printed (Moves to Making) */}
                  <StageCheckboxRow
                    checked={isPrintingDone}
                    disabled={!canEdit || isBusy || isMakingDone || alreadyDispatchedAny}
                    label="2. Printed (Start Making)"
                    hint="Required before assigning Making"
                    testId="stage-check-printed"
                    onToggle={() => {
                      if (isPrintingDone) {
                        printingStatusMutation.mutate("not_started");
                      } else {
                        printingStatusMutation.mutate("completed");
                      }
                    }}
                  />

                  {/* 3. Making Assignment (opens when Making is active/selected) */}
                  <StageCheckboxRow
                    checked={isPrintingDone && (makingExpanded || Boolean(makingLocation) || isMakingDone)}
                    disabled={!canEdit || !isPrintingDone || isBusy}
                    label="3. Assign Making (Office / Labour)"
                    hint={
                      !isPrintingDone
                        ? "Complete Printed first"
                        : isAssigned
                          ? makingLocation === "by_labour"
                            ? `Assigned: Labour (${makingLabourerName || "Selected"})`
                            : "Assigned: In Office"
                          : "Choose In Office or Labourer"
                    }
                    testId="stage-check-making-assign"
                    onToggle={() => setMakingExpanded((prev) => !prev)}
                  />

                  {isPrintingDone && (makingExpanded || !isMakingDone) ? (
                    <div
                      className="ml-6 space-y-2 rounded-[5px] border border-slate-200 bg-slate-50/80 p-2"
                      data-testid="stage-assign-box"
                    >
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          disabled={!canEdit || isBusy || isMakingDone}
                          onClick={() =>
                            makingMutation.mutate({
                              making_location: "in_office",
                              making_labourer: null,
                              making_status: "in_progress",
                            })
                          }
                          data-testid="stage-assign-office-btn"
                          className={cn(
                            "inline-flex h-7 items-center justify-center gap-1 rounded-[4px] border text-[11px] font-medium transition-colors",
                            makingLocation === "in_office"
                              ? "border-blue-600 bg-blue-600 text-white"
                              : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100",
                            (!canEdit || isMakingDone) && "cursor-not-allowed opacity-55",
                          )}
                        >
                          <Building2 className="h-3 w-3" />
                          In Office
                        </button>
                        <button
                          type="button"
                          disabled={!canEdit || isBusy || isMakingDone}
                          onClick={() =>
                            makingMutation.mutate({
                              making_location: "by_labour",
                              making_labourer: makingLabourerId || null,
                              making_status: "in_progress",
                            })
                          }
                          data-testid="stage-assign-labour-btn"
                          className={cn(
                            "inline-flex h-7 items-center justify-center gap-1 rounded-[4px] border text-[11px] font-medium transition-colors",
                            makingLocation === "by_labour"
                              ? "border-blue-600 bg-blue-600 text-white"
                              : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100",
                            (!canEdit || isMakingDone) && "cursor-not-allowed opacity-55",
                          )}
                        >
                          <HardHat className="h-3 w-3" />
                          By Labour
                        </button>
                      </div>

                      {makingLocation === "by_labour" ? (
                        <Select
                          value={makingLabourerId}
                          disabled={!canEdit || isBusy || isMakingDone}
                          className="h-8 text-xs"
                          aria-label="Select labourer"
                          data-testid="stage-assign-labourer-select"
                          onChange={(e) => {
                            const nextId = e.target.value;
                            makingMutation.mutate({
                              making_location: "by_labour",
                              making_labourer: nextId || null,
                              making_status: "in_progress",
                            });
                          }}
                        >
                          <option value="">Select labourer...</option>
                          {(activeLabourers?.results || []).map((l) => (
                            <option key={l.id} value={l.id}>
                              {l.name}
                            </option>
                          ))}
                        </Select>
                      ) : null}
                    </div>
                  ) : null}

                  {/* 4. Next Gate: Confirm Making Done -> Ready to Dispatch */}
                  <StageCheckboxRow
                    checked={isMakingDone}
                    disabled={
                      !canEdit ||
                      isBusy ||
                      alreadyDispatchedAny ||
                      !isPrintingDone ||
                      (!isMakingDone && !isAssigned)
                    }
                    label="4. Ready to Dispatch (Confirm Done)"
                    hint={
                      !isPrintingDone
                        ? "Requires Printing completed"
                        : !isMakingDone && !isAssigned
                          ? "Assign In Office or Labourer first"
                          : isMakingDone
                            ? alreadyDispatchedAny
                              ? "Already partially/fully dispatched"
                              : "Confirmed done — ready in office"
                            : "Confirm labour/office making is done"
                    }
                    testId="stage-check-making-done"
                    onToggle={() => {
                      if (isMakingDone) {
                        makingMutation.mutate({
                          making_location: makingLocation || "in_office",
                          making_status: "in_progress",
                        });
                      } else {
                        makingMutation.mutate({
                          making_location: makingLocation || "in_office",
                          making_status: "completed",
                        });
                      }
                    }}
                  />

                  {isDispatched ? (
                    <div className="mt-1 rounded-[4px] bg-emerald-50 px-2.5 py-1.5 text-[11px] font-medium text-emerald-800">
                      Dispatched in Full
                    </div>
                  ) : null}
                </div>
              )}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
