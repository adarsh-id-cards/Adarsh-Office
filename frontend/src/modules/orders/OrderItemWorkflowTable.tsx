import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronDown, CreditCard, Printer, Ribbon, Truck } from "lucide-react";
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

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ["orders"] });
    void queryClient.invalidateQueries({ queryKey: ["production"] });
    void queryClient.invalidateQueries({ queryKey: ["clients"] });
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

  // Step 1b: Mark remaining printing output as Printed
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

  // Step 2: Update Making (In Office vs By Labour, and status Not Started / In Progress / Done)
  const updateMakingMutation = useMutation({
    mutationFn: async ({
      jobId,
      making_location,
      making_status,
    }: {
      jobId: string;
      making_location?: MakingLocation;
      making_status?: MakingStatus;
    }) => {
      return productionService.updateMaking(jobId, {
        making_location,
        making_status,
      });
    },
    onSuccess: (_data, vars) => {
      const msg =
        vars.making_status === "completed"
          ? "Making marked Done — ready for dispatch"
          : vars.making_status === "in_progress"
            ? "Making marked In Progress"
            : vars.making_location === "in_office"
              ? "Assigned making: In Office"
              : "Assigned making: By Labour";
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

  return (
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
              (job && job.required_quantity > 0 && job.successful_printed_quantity >= job.required_quantity),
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

          const isDispatched =
            item.dispatched_quantity >= item.ordered_quantity && item.ordered_quantity > 0;
          const extraInOffice = item.available_surplus_quantity ?? 0;
          const dueToSend = item.remaining_quantity;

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
                          {item.allocated_from_surplus_quantity} from {order.original_order_number || "prev"}
                        </span>
                      ) : null}
                    </div>
                  </div>
                </TableCell>

                {/* Ordered Qty */}
                <TableCell className="px-3 text-right text-[13px] font-semibold text-slate-900 tabular-nums">
                  {item.ordered_quantity.toLocaleString("en-IN")}
                </TableCell>

                {/* 1. Printing (Not Sent -> In Printing -> Printed) */}
                <TableCell className="px-2.5 text-center whitespace-nowrap">
                  {isCarriedOnly ? (
                    <div className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-600/20">
                      <Check className="h-3 w-3 stroke-[2.5]" />
                      <span>From Stock</span>
                    </div>
                  ) : isPrintingDone && job ? (
                    <div className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-600/20">
                      <Check className="h-3 w-3 stroke-[2.5]" />
                      <span>Printed ({job.successful_printed_quantity.toLocaleString("en-IN")})</span>
                    </div>
                  ) : isSentForPrint && job ? (
                    <div className="inline-flex flex-col items-center gap-1">
                      <span className="text-[11px] font-medium text-blue-700">
                        {job.successful_printed_quantity > 0
                          ? `In Print (${job.successful_printed_quantity}/${job.required_quantity})`
                          : "Sent to Print"}
                      </span>
                      <button
                        type="button"
                        onClick={() => markPrintedMutation.mutate({ job, isLanyard })}
                        disabled={markPrintedMutation.isPending || isCancelled}
                        data-testid={`mark-printed-btn-${item.line_number}`}
                        className="inline-flex items-center gap-1 rounded-full border border-blue-300 bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold text-blue-800 hover:bg-blue-100 disabled:opacity-50"
                      >
                        <Check className="h-3 w-3" />
                        <span>Mark Printed</span>
                      </button>
                    </div>
                  ) : job ? (
                    <button
                      type="button"
                      onClick={() => sendToPrintMutation.mutate({ job, isLanyard })}
                      disabled={sendToPrintMutation.isPending || isCancelled}
                      data-testid={`send-to-print-btn-${item.line_number}`}
                      className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-white px-2.5 py-0.5 text-xs font-medium text-slate-700 transition-colors hover:border-blue-600 hover:bg-blue-50 hover:text-blue-800 disabled:opacity-50"
                    >
                      <Printer className="h-3 w-3" />
                      <span>Send to Print</span>
                    </button>
                  ) : (
                    <span className="text-xs text-slate-300">—</span>
                  )}
                </TableCell>

                {/* 2. Making (In Office vs By Labour + status) */}
                <TableCell className="px-2.5 text-center whitespace-nowrap">
                  {job ? (
                    <div className="inline-flex flex-col items-center gap-1.5">
                      {/* Mode toggle: In Office | By Labour */}
                      {!isMakingDone ? (
                        <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5">
                          <button
                            type="button"
                            onClick={() =>
                              updateMakingMutation.mutate({
                                jobId: job.id,
                                making_location: "in_office",
                              })
                            }
                            disabled={updateMakingMutation.isPending || isCancelled}
                            data-testid={`making-office-btn-${item.line_number}`}
                            className={cn(
                              "rounded px-2 py-0.5 text-[10.5px] font-medium transition-colors",
                              makingLoc === "in_office"
                                ? "bg-blue-600 text-white shadow-xs"
                                : "text-slate-600 hover:text-slate-900",
                            )}
                          >
                            Office
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              updateMakingMutation.mutate({
                                jobId: job.id,
                                making_location: "by_labour",
                              })
                            }
                            disabled={updateMakingMutation.isPending || isCancelled}
                            data-testid={`making-labour-btn-${item.line_number}`}
                            className={cn(
                              "rounded px-2 py-0.5 text-[10.5px] font-medium transition-colors",
                              makingLoc === "by_labour"
                                ? "bg-blue-600 text-white shadow-xs"
                                : "text-slate-600 hover:text-slate-900",
                            )}
                          >
                            Labour
                          </button>
                        </div>
                      ) : null}

                      {/* Making Status */}
                      {isMakingDone ? (
                        <div className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-600/20">
                          <Check className="h-3 w-3 stroke-[2.5]" />
                          <span>
                            {makingLoc === "by_labour" ? "Labour" : "Office"} &middot; Done
                          </span>
                        </div>
                      ) : !isPrintingDone ? (
                        <span className="text-[11px] text-slate-400">After print</span>
                      ) : isMakingInProgress ? (
                        <div className="inline-flex items-center gap-1.5">
                          <span className="text-[11px] font-medium text-blue-700">Making</span>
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
                      ) : !makingLoc ? (
                        <span className="text-[11px] font-medium text-amber-700">
                          Pick Office / Labour
                        </span>
                      ) : (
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
                      )}
                    </div>
                  ) : (
                    <span className="text-xs text-slate-300">—</span>
                  )}
                </TableCell>

                {/* 3. Completed & Dispatch */}
                <TableCell className="px-2.5 text-center whitespace-nowrap">
                  {!isMakingDone ? (
                    <span className="text-xs text-slate-400">Not Completed</span>
                  ) : isDispatched ? (
                    <div className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-600/20">
                      <Check className="h-3 w-3 stroke-[2.5]" />
                      <span>Dispatched</span>
                    </div>
                  ) : (
                    <div className="inline-flex flex-col items-center gap-1">
                      <span className="text-[11px] font-medium text-emerald-700">Completed</span>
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
                        {dueToSend.toLocaleString("en-IN")} due (+{extraInOffice.toLocaleString("en-IN")} extra)
                      </p>
                    ) : extraInOffice > 0 ? (
                      <p className="text-[11px] font-medium text-blue-700">
                        {extraInOffice.toLocaleString("en-IN")} in office
                      </p>
                    ) : dueToSend > 0 ? (
                      <p className="text-[11px] text-slate-500">
                        {dueToSend.toLocaleString("en-IN")} {isMakingDone ? "in office" : "pending"}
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
  );
}
