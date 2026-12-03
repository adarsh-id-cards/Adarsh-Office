import * as React from "react";
import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Building2,
  Check,
  ChevronDown,
  CreditCard,
  Edit3,
  HardHat,
  Printer,
  Ribbon,
  RotateCcw,
  Truck,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { productionService } from "@/services/productionService";
import { useUiShellStore } from "@/hooks/useToastStore";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { MakingAssignmentDialog } from "@/modules/orders/MakingAssignmentDialog";
import { OrderItemProductionPanel } from "@/modules/production/OrderItemProductionPanel";
import type { OrderDetailRecord, OrderItemRecord } from "@/types/orders";
import type { MakingLocation, MakingStatus } from "@/types/production";

interface OrderItemWorkflowTableProps {
  order: OrderDetailRecord;
  expandedItemLines: Record<number, boolean>;
  onToggleItemExpansion: (lineNumber: number) => void;
  onOpenDispatchModal: (item: OrderItemRecord) => void;
  isCancelled?: boolean;
}

export function OrderItemWorkflowTable({
  order,
  expandedItemLines,
  onToggleItemExpansion,
  onOpenDispatchModal,
  isCancelled = false,
}: OrderItemWorkflowTableProps): React.ReactElement {
  const queryClient = useQueryClient();
  const addToast = useUiShellStore((state) => state.addToast);

  // Modal state for selecting In Office vs specific Labourer
  const [makingModalState, setMakingModalState] = React.useState<{
    open: boolean;
    item: OrderItemRecord | null;
    initialMode?: MakingLocation;
  }>({ open: false, item: null });

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ["orders"] });
    void queryClient.invalidateQueries({ queryKey: ["production"] });
    void queryClient.invalidateQueries({ queryKey: ["clients"] });
    void queryClient.invalidateQueries({ queryKey: ["labourers"] });
    void queryClient.invalidateQueries({ queryKey: ["labour"] });
  };

  // Step 1a: Send item for printing (in-progress placeholder run)
  const sendToPrintMutation = useMutation({
    mutationFn: async ({
      job,
      isLanyard,
    }: {
      job: NonNullable<OrderItemRecord["production_job"]>;
      isLanyard: boolean;
    }) => {
      const plannedQty = Math.max(
        1,
        isLanyard ? job.planned_printing_quantity : job.required_quantity,
      );
      const plannedBatches = isLanyard ? Math.max(1, job.planned_batches) : 1;
      return productionService.createPrintingRun(job.id, {
        planned_batches: plannedBatches,
        planned_quantity: plannedQty,
        actual_printed_quantity: 0,
        rejected_quantity: 0,
        complete_immediately: false,
        notes: "Sent for printing",
      });
    },
    onSuccess: () => {
      addToast({ title: "Sent for Printing", variant: "success" });
      invalidateAll();
    },
    onError: (err) => {
      addToast({
        title: "Could Not Update Printing",
        description: err instanceof Error ? err.message : "Error sending to print",
        variant: "error",
      });
    },
  });

  // Step 1b: Mark remaining printing output as Printed (1-click Done)
  const markPrintedMutation = useMutation({
    mutationFn: async ({
      job,
      isLanyard,
    }: {
      job: NonNullable<OrderItemRecord["production_job"]>;
      isLanyard: boolean;
    }) => {
      const targetPrintQty = isLanyard ? job.planned_printing_quantity : job.required_quantity;
      const remainingToPrint = Math.max(1, targetPrintQty - job.successful_printed_quantity);
      const batches = isLanyard
        ? Math.max(1, Math.ceil(remainingToPrint / Math.max(1, job.batch_capacity || 30)))
        : 1;
      return productionService.createPrintingRun(job.id, {
        planned_batches: batches,
        planned_quantity: remainingToPrint,
        actual_printed_quantity: remainingToPrint,
        rejected_quantity: 0,
        complete_immediately: true,
        notes: "Marked printed from Order Details",
      });
    },
    onSuccess: () => {
      addToast({ title: "Marked as Printed", variant: "success" });
      invalidateAll();
    },
    onError: (err) => {
      addToast({
        title: "Could Not Mark Printed",
        description: err instanceof Error ? err.message : "Error completing printing",
        variant: "error",
      });
    },
  });

  // Step 1c: Quick-revert Printing status (Done -> Not Done)
  const updatePrintingStatusMutation = useMutation({
    mutationFn: ({
      jobId,
      printing_status,
    }: {
      jobId: string;
      printing_status: "not_started" | "in_progress" | "completed";
    }) => productionService.updatePrintingStatus(jobId, printing_status),
    onSuccess: (_data, vars) => {
      addToast({
        title:
          vars.printing_status === "not_started"
            ? "Printing Marked Not Done"
            : vars.printing_status === "in_progress"
              ? "Printing Marked In Progress"
              : "Marked as Printed",
        variant: "success",
      });
      invalidateAll();
    },
    onError: (err) => {
      addToast({
        title: "Could Not Update Printing",
        description: err instanceof Error ? err.message : "Error updating printing status",
        variant: "error",
      });
    },
  });

  // Step 2: Update Making (In Office vs By Labour + status Done / Not Done)
  const updateMakingMutation = useMutation({
    mutationFn: async ({
      jobId,
      making_location,
      making_status,
      making_labourer,
    }: {
      jobId: string;
      making_location?: MakingLocation;
      making_status?: MakingStatus;
      making_labourer?: string | null;
    }) => {
      return productionService.updateMaking(jobId, {
        making_location,
        making_status,
        ...(making_labourer !== undefined ? { making_labourer } : {}),
      });
    },
    onSuccess: (_data, vars) => {
      const msg =
        vars.making_status === "completed"
          ? "Making marked Done — ready for dispatch"
          : vars.making_status === "in_progress"
            ? "Making marked In Progress"
            : vars.making_status === "not_started"
              ? "Making marked Not Done"
              : vars.making_location === "in_office"
                ? "Assigned making: In Office"
                : "Updated making assignment";
      addToast({ title: msg, variant: "success" });
      invalidateAll();
    },
    onError: (err) => {
      addToast({
        title: "Could Not Update Making",
        description: err instanceof Error ? err.message : "Error updating making status",
        variant: "error",
      });
    },
  });

  const toggleSplitAssignmentMutation = useMutation({
    mutationFn: ({ assignmentId, status }: { assignmentId: string; status: MakingStatus }) =>
      productionService.updateMakingAssignmentStatus(assignmentId, status),
    onSuccess: (_data, vars) => {
      addToast({
        title: vars.status === "completed" ? "Marked Share Done" : "Marked Share Not Done",
        variant: "success",
      });
      invalidateAll();
    },
    onError: (err) => {
      addToast({
        title: "Could Not Update Share",
        description: err instanceof Error ? err.message : "Error updating assignment status",
        variant: "error",
      });
    },
  });

  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-9 px-2 text-center">#</TableHead>
            <TableHead className="min-w-[155px] px-2.5">Item</TableHead>
            <TableHead className="px-2 text-right">Ordered</TableHead>
            <TableHead className="px-2 text-center">1. Printing</TableHead>
            <TableHead className="px-2 text-center">2. Making</TableHead>
            <TableHead className="px-2 text-center">3. Dispatch</TableHead>
            <TableHead className="px-2 text-right">Gone / In Office</TableHead>
            <TableHead className="w-20 px-2.5 text-right">Details</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {order.items.map((item) => {
            const isCard = item.category === "id_card";
            const isLanyard = item.category === "lanyard";
            const job = item.production_job;
            const isExpanded = Boolean(expandedItemLines[item.line_number]);

            const printingStatus = job?.printing_status || "not_started";
            const isCarriedOnly =
              Boolean(job && job.required_quantity === 0) &&
              (item.allocated_from_surplus_quantity ?? 0) > 0;
            const isPrintingDone = Boolean(
              isCarriedOnly ||
                printingStatus === "completed" ||
                (job &&
                  job.required_quantity > 0 &&
                  job.successful_printed_quantity >= job.required_quantity),
            );
            const isSentForPrint =
              !isPrintingDone &&
              (printingStatus === "in_progress" || printingStatus === "partially_printed");

            const makingLoc = job?.making_location || "";
            const makingStatus = job?.making_status || "not_started";
            const isMakingDone = Boolean(
              makingStatus === "completed" ||
                job?.is_production_completed ||
                job?.is_ready_for_dispatch,
            );
            const isMakingInProgress = !isMakingDone && makingStatus === "in_progress";
            const labourerName = job?.making_labourer_name || "";

            const isDispatched =
              item.dispatched_quantity >= item.ordered_quantity && item.ordered_quantity > 0;
            const extraInOffice = item.available_surplus_quantity ?? 0;
            const dueToSend = item.remaining_quantity;
            const hasDispatchedAny = item.dispatched_quantity > 0;

            return (
              <React.Fragment key={item.id}>
                <TableRow
                  className={cn(
                    "border-b border-slate-100 transition-colors hover:bg-slate-50/70",
                    isExpanded && "border-l-4 border-l-blue-600 bg-blue-50/25",
                  )}
                >
                  {/* # */}
                  <TableCell className="w-10 px-2 text-center">
                    <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 text-xs font-bold text-slate-700">
                      {item.line_number}
                    </span>
                  </TableCell>

                  {/* Item & Specs */}
                  <TableCell className="px-3">
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-semibold text-slate-900">
                          {item.item_name}
                        </span>
                        <Badge
                          variant="neutral"
                          className={cn(
                            "h-4 px-1.5 py-0 text-[10px] font-semibold",
                            isCard
                              ? "border-indigo-200/80 bg-indigo-50 text-indigo-700"
                              : "border-purple-200/80 bg-purple-50 text-purple-700",
                          )}
                        >
                          {isCard ? (
                            <CreditCard className="mr-1 inline h-2.5 w-2.5" />
                          ) : (
                            <Ribbon className="mr-1 inline h-2.5 w-2.5" />
                          )}
                          {isCard ? "ID Card" : "Lanyard"}
                        </Badge>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                        <span className="max-w-[210px] truncate">
                          {isCard ? (
                            <>
                              {item.card_orientation_label} &bull; {item.card_printing_label}
                              {item.holder_requirement !== "not_selected" &&
                                item.holder_requirement !== "not_required" &&
                                ` • ${item.holder_requirement_label}`}
                            </>
                          ) : (
                            <>
                              {item.lanyard_size_option_detail?.name || "16 mm"}
                              {item.hook_requirement !== "not_required" &&
                                item.hook_requirement !== "not_selected" &&
                                ` • ${item.hook_requirement_label}`}
                            </>
                          )}
                        </span>
                        {(item.allocated_from_surplus_quantity ?? 0) > 0 ? (
                          <span className="rounded bg-blue-50 px-1.5 py-0.2 text-[10.5px] font-medium text-blue-700">
                            {item.allocated_from_surplus_quantity} from{" "}
                            {order.original_order_number || "prev"}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </TableCell>

                  {/* Ordered Qty */}
                  <TableCell className="px-3 text-right text-[13px] font-semibold text-slate-900 tabular-nums">
                    {item.ordered_quantity.toLocaleString("en-IN")}
                  </TableCell>

                  {/* 1. PRINTING (Quick Print / 1-click Done / Undo) */}
                  <TableCell className="px-2.5 text-center whitespace-nowrap">
                    {isCarriedOnly ? (
                      <div className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-600/20">
                        <Check className="h-3 w-3 stroke-[2.5]" />
                        <span>From Stock</span>
                      </div>
                    ) : isPrintingDone && job ? (
                      <div className="inline-flex items-center gap-1">
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-600/20">
                          <Check className="h-3 w-3 stroke-[2.5]" />
                          <span>
                            Printed ({job.successful_printed_quantity.toLocaleString("en-IN")})
                          </span>
                        </span>
                        {!isMakingDone && !hasDispatchedAny && !isCancelled ? (
                          <button
                            type="button"
                            onClick={() =>
                              updatePrintingStatusMutation.mutate({
                                jobId: job.id,
                                printing_status: "not_started",
                              })
                            }
                            disabled={updatePrintingStatusMutation.isPending}
                            title="Mark Printing Not Done"
                            data-testid={`printing-undo-btn-${item.line_number}`}
                            className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 transition-colors hover:border-amber-300 hover:bg-amber-50 hover:text-amber-700 disabled:opacity-40"
                          >
                            <RotateCcw className="h-3 w-3" />
                          </button>
                        ) : null}
                      </div>
                    ) : isSentForPrint && job ? (
                      <div className="inline-flex flex-col items-center gap-1">
                        <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700">
                          <span className="h-1.5 w-1.5 rounded-full bg-blue-600" />
                          {job.successful_printed_quantity > 0
                            ? `${job.successful_printed_quantity}/${job.required_quantity} Printed`
                            : "In Printing"}
                        </span>
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => markPrintedMutation.mutate({ job, isLanyard })}
                            disabled={markPrintedMutation.isPending || isCancelled}
                            data-testid={`mark-printed-btn-${item.line_number}`}
                            className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
                          >
                            <Check className="h-3 w-3" />
                            <span>Mark Done</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              updatePrintingStatusMutation.mutate({
                                jobId: job.id,
                                printing_status: "not_started",
                              })
                            }
                            disabled={updatePrintingStatusMutation.isPending || isCancelled}
                            title="Reset to Not Started"
                            className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-400 hover:text-slate-700"
                          >
                            <RotateCcw className="h-2.5 w-2.5" />
                          </button>
                        </div>
                      </div>
                    ) : job ? (
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => sendToPrintMutation.mutate({ job, isLanyard })}
                          disabled={sendToPrintMutation.isPending || isCancelled}
                          data-testid={`send-to-print-btn-${item.line_number}`}
                          className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-white px-2.5 py-0.5 text-[11px] font-medium text-slate-700 transition-colors hover:border-blue-600 hover:bg-blue-50 hover:text-blue-800 disabled:opacity-50"
                        >
                          <Printer className="h-3 w-3" />
                          <span>Print</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => markPrintedMutation.mutate({ job, isLanyard })}
                          disabled={markPrintedMutation.isPending || isCancelled}
                          data-testid={`mark-printed-btn-${item.line_number}`}
                          title="Mark Printing Done directly"
                          className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800 transition-colors hover:bg-emerald-100 disabled:opacity-50"
                        >
                          <Check className="h-3 w-3" />
                          <span>Done</span>
                        </button>
                      </div>
                    ) : (
                      <span className="text-xs text-slate-300">—</span>
                    )}
                  </TableCell>

                  {/* 2. MAKING (Office vs Specific Labourer or Split 2, 3+ workers + Done / Undo) */}
                  <TableCell className="px-2.5 text-center whitespace-nowrap">
                    {job ? (
                      (job.making_assignments?.length ?? 0) > 1 ? (
                        <div className="inline-flex flex-col items-center gap-1">
                          <div className="space-y-1">
                            {job.making_assignments!.map((asg) => {
                              const asgDone = asg.status === "completed";
                              return (
                                <div
                                  key={asg.id}
                                  className="flex items-center justify-between gap-1.5 rounded-md border border-slate-200 bg-slate-50/70 px-2 py-0.5 text-[11px]"
                                >
                                  {asg.location === "by_labour" && asg.labourer ? (
                                    <Link
                                      to={`/labour/${asg.labourer}`}
                                      className="inline-flex items-center gap-1 font-semibold text-amber-900 hover:underline"
                                    >
                                      <HardHat className="h-2.5 w-2.5 text-amber-600" />
                                      <span className="max-w-[90px] truncate">
                                        {asg.labourer_name}
                                      </span>
                                    </Link>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 font-semibold text-blue-800">
                                      <Building2 className="h-2.5 w-2.5 text-blue-600" />
                                      <span>Office</span>
                                    </span>
                                  )}
                                  <span className="font-mono text-[10.5px] text-slate-600">
                                    {asg.quantity.toLocaleString("en-IN")}
                                  </span>
                                  {asgDone ? (
                                    <span className="inline-flex items-center gap-0.5">
                                      <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-50 px-1.5 py-0.2 text-[10px] font-semibold text-emerald-700">
                                        <Check className="h-2.5 w-2.5" />
                                        Done
                                      </span>
                                      {!hasDispatchedAny && !isCancelled ? (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            toggleSplitAssignmentMutation.mutate({
                                              assignmentId: asg.id,
                                              status: "in_progress",
                                            })
                                          }
                                          disabled={toggleSplitAssignmentMutation.isPending}
                                          title="Mark share Not Done"
                                          className="inline-flex h-4 w-4 items-center justify-center rounded-full text-slate-400 hover:bg-amber-50 hover:text-amber-700"
                                        >
                                          <RotateCcw className="h-2.5 w-2.5" />
                                        </button>
                                      ) : null}
                                    </span>
                                  ) : isPrintingDone ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        toggleSplitAssignmentMutation.mutate({
                                          assignmentId: asg.id,
                                          status: "completed",
                                        })
                                      }
                                      disabled={
                                        toggleSplitAssignmentMutation.isPending || isCancelled
                                      }
                                      className="inline-flex items-center gap-0.5 rounded-full border border-emerald-300 bg-emerald-50 px-1.5 py-0.2 text-[10px] font-semibold text-emerald-800 hover:bg-emerald-100"
                                    >
                                      <Check className="h-2.5 w-2.5" />
                                      Done
                                    </button>
                                  ) : (
                                    <span className="text-[10px] text-slate-400">Print first</span>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                          {!hasDispatchedAny && !isCancelled ? (
                            <button
                              type="button"
                              onClick={() =>
                                setMakingModalState({
                                  open: true,
                                  item,
                                  initialMode: "by_labour",
                                })
                              }
                              className="inline-flex items-center gap-1 text-[10.5px] font-medium text-blue-700 hover:underline"
                            >
                              <Edit3 className="h-2.5 w-2.5" />
                              Edit Split
                            </button>
                          ) : null}
                        </div>
                      ) : (
                      <div className="inline-flex flex-col items-center gap-1.5">
                        {/* Assignee / Place Selector */}
                        {!makingLoc ? (
                          <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                            <button
                              type="button"
                              onClick={() =>
                                updateMakingMutation.mutate({
                                  jobId: job.id,
                                  making_location: "in_office",
                                  making_labourer: null,
                                })
                              }
                              disabled={updateMakingMutation.isPending || isCancelled}
                              data-testid={`making-office-btn-${item.line_number}`}
                              className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-slate-700 transition-colors hover:bg-white hover:text-blue-700 hover:shadow-xs disabled:opacity-50"
                            >
                              <Building2 className="h-3 w-3 text-blue-600" />
                              <span>Office</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setMakingModalState({
                                  open: true,
                                  item,
                                  initialMode: "by_labour",
                                })
                              }
                              disabled={updateMakingMutation.isPending || isCancelled}
                              data-testid={`making-labour-btn-${item.line_number}`}
                              className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-slate-700 transition-colors hover:bg-white hover:text-amber-700 hover:shadow-xs disabled:opacity-50"
                            >
                              <HardHat className="h-3 w-3 text-amber-600" />
                              <span>Labour</span>
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1">
                            {makingLoc === "by_labour" ? (
                              job.making_labourer ? (
                                <Link
                                  to={`/labour/${job.making_labourer}`}
                                  className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
                                >
                                  <HardHat className="h-3 w-3 text-amber-600" />
                                  <span className="max-w-[115px] truncate">{labourerName}</span>
                                </Link>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setMakingModalState({
                                      open: true,
                                      item,
                                      initialMode: "by_labour",
                                    })
                                  }
                                  disabled={isCancelled}
                                  className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 hover:bg-amber-100"
                                >
                                  <HardHat className="h-3 w-3" />
                                  <span>Pick Labourer</span>
                                </button>
                              )
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold text-blue-800">
                                <Building2 className="h-3 w-3 text-blue-600" />
                                <span>Office</span>
                              </span>
                            )}

                            {!hasDispatchedAny && !isCancelled ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setMakingModalState({
                                    open: true,
                                    item,
                                    initialMode: makingLoc as MakingLocation,
                                  })
                                }
                                title="Change Office / Labourer"
                                data-testid={`making-change-btn-${item.line_number}`}
                                className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 transition-colors hover:border-blue-300 hover:text-blue-700"
                              >
                                <Edit3 className="h-2.5 w-2.5" />
                              </button>
                            ) : null}
                          </div>
                        )}

                        {/* Done / Not Done Status Control */}
                        {isMakingDone ? (
                          <div className="inline-flex items-center gap-1">
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-600/20">
                              <Check className="h-3 w-3 stroke-[2.5]" />
                              <span>Done</span>
                            </span>
                            {!hasDispatchedAny && !isCancelled ? (
                              <button
                                type="button"
                                onClick={() =>
                                  updateMakingMutation.mutate({
                                    jobId: job.id,
                                    making_location: (makingLoc || "in_office") as MakingLocation,
                                    making_status: "in_progress",
                                  })
                                }
                                disabled={updateMakingMutation.isPending}
                                title="Mark Making Not Done"
                                data-testid={`making-undo-btn-${item.line_number}`}
                                className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 transition-colors hover:border-amber-300 hover:bg-amber-50 hover:text-amber-700 disabled:opacity-40"
                              >
                                <RotateCcw className="h-2.5 w-2.5" />
                              </button>
                            ) : null}
                          </div>
                        ) : !isPrintingDone ? (
                          <span className="text-[11px] text-slate-400">
                            {makingLoc ? "Finish print first" : "Pick Office / Labour"}
                          </span>
                        ) : isMakingInProgress ? (
                          <div className="inline-flex items-center gap-1">
                            <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700">
                              <span className="h-1.5 w-1.5 rounded-full bg-blue-600" />
                              Building
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                updateMakingMutation.mutate({
                                  jobId: job.id,
                                  making_location: (makingLoc || "in_office") as MakingLocation,
                                  making_status: "completed",
                                })
                              }
                              disabled={updateMakingMutation.isPending || isCancelled}
                              data-testid={`making-done-btn-${item.line_number}`}
                              className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
                            >
                              <Check className="h-3 w-3" />
                              <span>Done</span>
                            </button>
                          </div>
                        ) : makingLoc ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                updateMakingMutation.mutate({
                                  jobId: job.id,
                                  making_location: makingLoc as MakingLocation,
                                  making_status: "in_progress",
                                })
                              }
                              disabled={updateMakingMutation.isPending || isCancelled}
                              data-testid={`making-start-btn-${item.line_number}`}
                              className="rounded-full border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:border-blue-500 hover:text-blue-700 disabled:opacity-50"
                            >
                              Start
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                updateMakingMutation.mutate({
                                  jobId: job.id,
                                  making_location: makingLoc as MakingLocation,
                                  making_status: "completed",
                                })
                              }
                              disabled={updateMakingMutation.isPending || isCancelled}
                              data-testid={`making-done-btn-${item.line_number}`}
                              className="inline-flex items-center gap-0.5 rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
                            >
                              <Check className="h-3 w-3" />
                              <span>Done</span>
                            </button>
                          </div>
                        ) : null}
                      </div>
                      )
                    ) : (
                      <span className="text-xs text-slate-300">—</span>
                    )}
                  </TableCell>

                  {/* 3. DISPATCH (Clear Ready / Partial / Dispatched + Editable) */}
                  <TableCell className="px-2.5 text-center whitespace-nowrap">
                    {!isMakingDone ? (
                      <span className="text-xs text-slate-400">After Making</span>
                    ) : isDispatched ? (
                      <div className="inline-flex items-center gap-1">
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-600/20">
                          <Check className="h-3 w-3 stroke-[2.5]" />
                          <span>Dispatched</span>
                        </span>
                        {!isCancelled ? (
                          <button
                            type="button"
                            onClick={() => onOpenDispatchModal(item)}
                            title="Edit Dispatched Quantity"
                            data-testid={`dispatch-edit-btn-${item.line_number}`}
                            className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 hover:border-blue-300 hover:text-blue-700"
                          >
                            <Edit3 className="h-3 w-3" />
                          </button>
                        ) : null}
                      </div>
                    ) : (
                      <div className="inline-flex flex-col items-center gap-1">
                        <span
                          className={cn(
                            "text-[11px] font-medium tabular-nums",
                            hasDispatchedAny ? "text-amber-700" : "text-slate-600",
                          )}
                        >
                          {hasDispatchedAny
                            ? `Partial (${item.dispatched_quantity.toLocaleString("en-IN")}/${item.ordered_quantity.toLocaleString("en-IN")})`
                            : "Ready to Dispatch"}
                        </span>
                        <button
                          type="button"
                          onClick={() => onOpenDispatchModal(item)}
                          disabled={isCancelled}
                          data-testid={`dispatch-item-btn-${item.line_number}`}
                          className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-blue-700 ring-1 ring-inset ring-blue-600/20 transition hover:bg-blue-100 disabled:opacity-50"
                        >
                          <Truck className="h-3 w-3 text-blue-600" />
                          <span>Dispatch</span>
                        </button>
                      </div>
                    )}
                  </TableCell>

                  {/* Gone / Remaining in Office */}
                  <TableCell className="px-2 text-right whitespace-nowrap">
                    <div className="space-y-0.5 text-xs tabular-nums">
                      <p
                        className={cn(
                          "font-semibold",
                          item.dispatched_quantity > 0 ? "text-emerald-700" : "text-slate-600",
                        )}
                      >
                        {item.dispatched_quantity.toLocaleString("en-IN")} gone
                      </p>
                      {dueToSend > 0 && extraInOffice > 0 ? (
                        <p className="text-[11px] text-amber-700">
                          {dueToSend.toLocaleString("en-IN")} due (+
                          {extraInOffice.toLocaleString("en-IN")} extra)
                        </p>
                      ) : extraInOffice > 0 ? (
                        <p className="text-[11px] font-medium text-blue-700">
                          {extraInOffice.toLocaleString("en-IN")} in office
                        </p>
                      ) : dueToSend > 0 ? (
                        <p className="text-[11px] text-slate-500">
                          {dueToSend.toLocaleString("en-IN")}{" "}
                          {isMakingDone ? "in office" : "pending"}
                        </p>
                      ) : (
                        <p className="text-[11px] text-slate-400">0 in office</p>
                      )}
                    </div>
                  </TableCell>

                  {/* Details */}
                  <TableCell className="w-20 px-2.5 text-right">
                    {job ? (
                      <Button
                        size="sm"
                        variant={isExpanded ? "secondary" : "outline"}
                        onClick={() => onToggleItemExpansion(item.line_number)}
                        data-testid={`open-production-job-${item.line_number}`}
                        className={cn(
                          "h-7 gap-1 rounded-[6px] px-2.5 text-xs font-medium transition-all",
                          isExpanded && "border-blue-300 bg-blue-50 font-semibold text-blue-800",
                        )}
                      >
                        <Printer className="h-3 w-3" />
                        <span>{isExpanded ? "Close" : "Details"}</span>
                        <ChevronDown
                          className={cn(
                            "h-3 w-3 transition-transform",
                            isExpanded && "rotate-180",
                          )}
                        />
                      </Button>
                    ) : null}
                  </TableCell>
                </TableRow>

                {isExpanded && job ? (
                  <TableRow className="border-b border-slate-200 bg-slate-50/50">
                    <TableCell colSpan={8} className="p-3.5 pt-2">
                      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm animate-in fade-in-0 duration-200">
                        <div className="mb-3 flex items-center justify-between border-b border-slate-100 pb-2">
                          <span className="text-xs font-bold uppercase tracking-wider text-slate-800">
                            {item.item_name} &bull; Order Step Details
                          </span>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => onToggleItemExpansion(item.line_number)}
                            className="h-6 px-2 text-xs text-slate-500 hover:text-slate-800"
                          >
                            Close Details
                          </Button>
                        </div>
                        <OrderItemProductionPanel
                          jobId={job.id}
                          showAssembly={false}
                          showHistory={true}
                        />
                      </div>
                    </TableCell>
                  </TableRow>
                ) : null}
              </React.Fragment>
            );
          })}
        </TableBody>
      </Table>

      <MakingAssignmentDialog
        open={makingModalState.open}
        onOpenChange={(open) => setMakingModalState((prev) => ({ ...prev, open }))}
        item={makingModalState.item}
        initialMode={makingModalState.initialMode}
      />
    </>
  );
}
