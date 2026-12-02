import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  ChevronDown,
  CreditCard,
  Printer,
  Ribbon,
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
import { OrderItemProductionPanel } from "@/modules/production/OrderItemProductionPanel";
import type { OrderDetailRecord, OrderItemRecord } from "@/types/orders";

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

  // Quick Action Mutation: Mark / Approve Design
  const approveDesignMutation = useMutation({
    mutationFn: async ({ jobId }: { jobId: string }) => {
      try {
        await productionService.startDesign(jobId);
      } catch {
        // Already started, proceed to approve
      }
      return productionService.approveDesign(jobId);
    },
    onSuccess: () => {
      addToast({
        title: "Design Approved",
        description: "Item design has been approved successfully.",
        variant: "success",
      });
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
      void queryClient.invalidateQueries({ queryKey: ["production"] });
    },
    onError: (err) => {
      addToast({
        title: "Could Not Approve Design",
        description: err instanceof Error ? err.message : "Error updating design status",
        variant: "error",
      });
    },
  });

  // Quick Action Mutation: Complete Lanyard Assembly
  const completeAssemblyMutation = useMutation({
    mutationFn: async ({ jobId, quantity }: { jobId: string; quantity: number }) => {
      return productionService.completeAssembly(jobId, {
        completed_assembly_quantity: quantity,
      });
    },
    onSuccess: () => {
      addToast({
        title: "Assembly Completed",
        description: "Lanyard assembly marked as complete.",
        variant: "success",
      });
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
      void queryClient.invalidateQueries({ queryKey: ["production"] });
    },
    onError: (err) => {
      addToast({
        title: "Could Not Complete Assembly",
        description: err instanceof Error ? err.message : "Error updating assembly status",
        variant: "error",
      });
    },
  });

  // Quick Action Mutation: Complete ID Card Production
  // Records any remaining unprinted units automatically if not yet printed, then marks ready for packing/dispatch.
  const completeIdCardMutation = useMutation({
    mutationFn: async ({ job }: { job: NonNullable<OrderItemRecord["production_job"]> }) => {
      const remainingToPrint = Math.max(0, job.required_quantity - job.successful_printed_quantity);
      if (remainingToPrint > 0) {
        await productionService.createPrintingRun(job.id, {
          planned_quantity: remainingToPrint,
          actual_printed_quantity: remainingToPrint,
          rejected_quantity: 0,
          complete_immediately: true,
        });
      }
      return productionService.completeIdCardProduction(job.id, {
        ready_for_packing_quantity: job.required_quantity,
      });
    },
    onSuccess: () => {
      addToast({
        title: "Production Completed",
        description: "ID Card production completed and ready for packing/dispatch.",
        variant: "success",
      });
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
      void queryClient.invalidateQueries({ queryKey: ["production"] });
    },
    onError: (err) => {
      addToast({
        title: "Could Not Complete Production",
        description: err instanceof Error ? err.message : "Error completing card production",
        variant: "error",
      });
    },
  });

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="w-10 px-3 text-center">#</TableHead>
          <TableHead className="min-w-[190px] px-3">Item &amp; Specifications</TableHead>
          <TableHead className="px-3 text-right">Ordered</TableHead>
          <TableHead className="px-3 text-right">Ready</TableHead>
          <TableHead className="px-3 text-right">Shipped</TableHead>
          <TableHead className="px-2.5 text-center">1. Design</TableHead>
          <TableHead className="px-2.5 text-center">2. Printing</TableHead>
          <TableHead className="px-2.5 text-center">3. Assembly</TableHead>
          <TableHead className="px-2.5 text-center">4. Dispatch</TableHead>
          <TableHead className="px-3 text-right">Details</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
            {order.items.map((item) => {
              const isCard = item.category === "id_card";
              const isLanyard = item.category === "lanyard";
              const job = item.production_job;
              const isExpanded = Boolean(expandedItemLines[item.line_number]);

              // Stage completion statuses
              const isDesignDone = job
                ? job.design_status === "approved" || job.design_status === "completed"
                : false;
              const isPrintingDone = job ? job.printing_status === "completed" : false;
              const isAssemblyDone = isLanyard
                ? job?.assembly_status === "completed"
                : true; // Not applicable for ID Cards
              const isReadyForDispatch = Boolean(
                job?.is_ready_for_dispatch || job?.is_production_completed,
              );
              const isDispatched =
                item.dispatched_quantity >= item.ordered_quantity && item.ordered_quantity > 0;

              // Compute stages complete count for mini-progress indicator
              const totalStages = isLanyard ? 4 : 3;
              let stagesDone = 0;
              if (isDesignDone) stagesDone++;
              if (isPrintingDone) stagesDone++;
              if (isLanyard && isAssemblyDone) stagesDone++;
              if (isDispatched) stagesDone++;

              return (
                <React.Fragment key={item.id}>
                  <TableRow
                    className={cn(
                      "transition-colors hover:bg-slate-50/70 border-b border-slate-100",
                      isExpanded && "bg-blue-50/25 border-l-4 border-l-blue-600",
                    )}
                  >
                    {/* Line # */}
                    <TableCell className="w-10 px-2 text-center">
                      <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 text-xs font-bold text-slate-700">
                        {item.line_number}
                      </span>
                    </TableCell>

                    {/* Item Name, Badge & Specs */}
                    <TableCell className="px-2.5">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-slate-900 text-sm">
                            {item.item_name}
                          </span>
                          <Badge
                            variant="neutral"
                            className={cn(
                              "text-[10px] px-1.5 py-0 h-4 font-semibold",
                              isCard
                                ? "bg-indigo-50 text-indigo-700 border-indigo-200/80"
                                : "bg-purple-50 text-purple-700 border-purple-200/80",
                            )}
                          >
                            {isCard ? (
                              <CreditCard className="mr-1 h-2.5 w-2.5 inline" />
                            ) : (
                              <Ribbon className="mr-1 h-2.5 w-2.5 inline" />
                            )}
                            {isCard ? "ID Card" : "Lanyard"}
                          </Badge>
                        </div>

                        <div className="flex items-center gap-2 text-xs text-slate-500">
                          <span className="truncate max-w-[220px]">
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
                          <span className="text-slate-300">&bull;</span>
                          <span className="text-[11px] font-medium text-slate-600">
                            {stagesDone}/{totalStages} done
                          </span>
                        </div>
                      </div>
                    </TableCell>

                    {/* Ordered Qty */}
                    <TableCell className="w-16 px-2 text-right tabular-nums font-semibold text-slate-900 text-[13px]">
                      {item.ordered_quantity.toLocaleString("en-IN")}
                    </TableCell>

                    {/* Produced Qty */}
                    <TableCell className="w-16 px-2 text-right tabular-nums font-bold text-blue-700 text-[13px]">
                      {item.prepared_quantity.toLocaleString("en-IN")}
                    </TableCell>

                    {/* Dispatched Qty */}
                    <TableCell className="w-16 px-2 text-right tabular-nums font-bold text-emerald-700 text-[13px]">
                      {item.dispatched_quantity.toLocaleString("en-IN")}
                    </TableCell>

                    {/* 1. Design Column */}
                    <TableCell className="px-2.5 text-center whitespace-nowrap">
                      {isDesignDone ? (
                        <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50/90 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-600/20 select-none whitespace-nowrap">
                          <Check className="h-3 w-3 stroke-[2.5]" />
                          <span>Approved</span>
                        </div>
                      ) : job ? (
                        <button
                          type="button"
                          onClick={() => approveDesignMutation.mutate({ jobId: job.id })}
                          disabled={approveDesignMutation.isPending || isCancelled}
                          className="group inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-2.5 py-0.5 text-xs font-medium text-slate-700 transition-colors hover:border-blue-600 hover:bg-blue-50/80 hover:text-blue-800 active:scale-95 disabled:opacity-50 whitespace-nowrap"
                          title="Click checkbox to mark Design as Approved"
                        >
                          <span className="flex h-3.5 w-3.5 items-center justify-center rounded-full border border-slate-400 bg-white transition group-hover:border-blue-600 group-hover:bg-blue-100">
                            <Check className="h-2 w-2 stroke-[2] opacity-0 group-hover:opacity-100 text-blue-700 transition-opacity" />
                          </span>
                          <span>{job.design_status === "in_progress" ? "Approve" : "Mark Done"}</span>
                        </button>
                      ) : (
                        <span className="text-xs text-slate-300 select-none">—</span>
                      )}
                    </TableCell>

                    {/* 2. Printing Column */}
                    <TableCell className="px-2.5 text-center whitespace-nowrap">
                      {isPrintingDone ? (
                        <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50/90 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-600/20 select-none whitespace-nowrap">
                          <Check className="h-3 w-3 stroke-[2.5]" />
                          <span>Printed</span>
                        </div>
                      ) : !isDesignDone ? (
                        <span className="text-xs text-slate-300 select-none">—</span>
                      ) : isCard && isReadyForDispatch ? (
                        <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50/90 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-600/20 select-none whitespace-nowrap">
                          <Check className="h-3 w-3 stroke-[2.5]" />
                          <span>Ready</span>
                        </div>
                      ) : isCard && job ? (
                        <button
                          type="button"
                          onClick={() => completeIdCardMutation.mutate({ job })}
                          disabled={completeIdCardMutation.isPending || isCancelled}
                          className="group inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-2.5 py-0.5 text-xs font-medium text-slate-700 transition-colors hover:border-blue-600 hover:bg-blue-50/80 hover:text-blue-800 active:scale-95 disabled:opacity-50 whitespace-nowrap"
                          title="Click to complete remaining printing and mark ready for dispatch"
                        >
                          <span className="flex h-3.5 w-3.5 items-center justify-center rounded-full border border-slate-400 bg-white transition group-hover:border-blue-600 group-hover:bg-blue-100">
                            <Check className="h-2 w-2 stroke-[2] opacity-0 group-hover:opacity-100 text-blue-700 transition-opacity" />
                          </span>
                          <span>
                            {job.successful_printed_quantity > 0
                              ? `Print (${job.successful_printed_quantity}/${job.required_quantity})`
                              : "Mark Printed"}
                          </span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onToggleItemExpansion(item.line_number)}
                          className="inline-flex items-center gap-1 rounded-full bg-blue-50/90 px-2.5 py-0.5 text-xs font-medium text-blue-700 ring-1 ring-inset ring-blue-600/20 hover:bg-blue-100 transition whitespace-nowrap"
                        >
                          <Printer className="h-3 w-3" />
                          <span>
                            {job && job.successful_printed_quantity > 0
                              ? `Runs (${job.successful_printed_quantity}/${job.required_quantity})`
                              : "Print Runs"}
                          </span>
                        </button>
                      )}
                    </TableCell>

                    {/* 3. Assembly Column */}
                    <TableCell className="px-2.5 text-center whitespace-nowrap">
                      {!isLanyard ? (
                        <span className="text-xs text-slate-400 select-none">N/A</span>
                      ) : isAssemblyDone ? (
                        <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50/90 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-600/20 select-none whitespace-nowrap">
                          <Check className="h-3 w-3 stroke-[2.5]" />
                          <span>Assembled</span>
                        </div>
                      ) : !isPrintingDone ? (
                        <span className="text-xs text-slate-300 select-none">—</span>
                      ) : job ? (
                        <button
                          type="button"
                          onClick={() =>
                            completeAssemblyMutation.mutate({
                              jobId: job.id,
                              quantity: item.ordered_quantity,
                            })
                          }
                          disabled={completeAssemblyMutation.isPending || isCancelled}
                          className="group inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-2.5 py-0.5 text-xs font-medium text-slate-700 transition-colors hover:border-emerald-600 hover:bg-emerald-50/80 hover:text-emerald-800 active:scale-95 disabled:opacity-50 whitespace-nowrap"
                          title="Click checkbox to mark Assembly as Complete"
                        >
                          <span className="flex h-3.5 w-3.5 items-center justify-center rounded-full border border-slate-400 bg-white transition group-hover:border-emerald-600 group-hover:bg-emerald-100">
                            <Check className="h-2 w-2 stroke-[2] opacity-0 group-hover:opacity-100 text-emerald-700 transition-opacity" />
                          </span>
                          <span>Mark Done</span>
                        </button>
                      ) : (
                        <span className="text-xs text-slate-300 select-none">—</span>
                      )}
                    </TableCell>

                    {/* 4. Dispatch Column */}
                    <TableCell className="px-2.5 text-center whitespace-nowrap">
                      {isDispatched ? (
                        <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50/90 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-600/20 select-none whitespace-nowrap">
                          <Check className="h-3 w-3 stroke-[2.5]" />
                          <span>Dispatched</span>
                        </div>
                      ) : isReadyForDispatch ? (
                        <button
                          type="button"
                          onClick={() => onOpenDispatchModal(item)}
                          disabled={isCancelled}
                          className="inline-flex items-center gap-1 rounded-full bg-blue-50/90 px-2.5 py-0.5 text-xs font-medium text-blue-700 ring-1 ring-inset ring-blue-600/20 transition hover:bg-blue-100 active:scale-95 disabled:opacity-50 whitespace-nowrap"
                        >
                          <Truck className="h-3 w-3 text-blue-600" />
                          <span>{item.dispatched_quantity > 0 ? `Ship (${item.dispatched_quantity})` : "Dispatch"}</span>
                        </button>
                      ) : isCard && isPrintingDone && job ? (
                        <button
                          type="button"
                          onClick={() => completeIdCardMutation.mutate({ job })}
                          disabled={completeIdCardMutation.isPending || isCancelled}
                          className="inline-flex items-center gap-1 rounded-full bg-amber-50/90 px-2.5 py-0.5 text-xs font-medium text-amber-800 ring-1 ring-inset ring-amber-600/20 transition hover:bg-amber-100 active:scale-95 disabled:opacity-50 whitespace-nowrap"
                          title="Mark ID Card batch ready for packing and dispatch"
                        >
                          <Check className="h-3 w-3" />
                          <span>Mark Ready</span>
                        </button>
                      ) : (
                        <span className="text-xs text-slate-300 select-none">—</span>
                      )}
                    </TableCell>

                    {/* Details Column with test ID preservation */}
                    <TableCell className="w-20 px-2 text-center">
                      {job ? (
                        <Button
                          size="sm"
                          variant={isExpanded ? "secondary" : "outline"}
                          onClick={() => onToggleItemExpansion(item.line_number)}
                          data-testid={`open-production-job-${item.line_number}`}
                          className={cn(
                            "h-7 px-2.5 text-xs font-medium gap-1 rounded-[6px] transition-all",
                            isExpanded && "bg-blue-50 text-blue-800 border-blue-300 font-semibold",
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

                  {/* Expandable Detailed Production Workspace (Batch Calculator & Runs) */}
                  {isExpanded && job ? (
                    <TableRow className="bg-slate-50/50 border-b border-slate-200">
                      <TableCell colSpan={10} className="p-3.5 pt-2">
                        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm animate-in fade-in-0 duration-200">
                          <div className="mb-3 flex items-center justify-between border-b border-slate-100 pb-2">
                            <span className="text-xs font-bold uppercase tracking-wider text-slate-800">
                              {item.item_name} &bull; Detailed Production Tools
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
                            showAssembly={isLanyard}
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
