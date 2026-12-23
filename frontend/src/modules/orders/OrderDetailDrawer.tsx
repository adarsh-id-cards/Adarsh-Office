import * as React from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  AlertCircle,
  Calendar,
  CreditCard,
  FileText,
  History,
  Tag,
} from "lucide-react";
import { orderService } from "@/services/orderService";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { Spinner } from "@/components/ui/spinner";
import { cn, formatDateTimeIST, formatShortDate } from "@/lib/utils";
import type { OrderItemRecord } from "@/types/orders";

interface OrderDetailDrawerProps {
  orderId: string | null;
  orderNumber?: string;
  onOpenChange: (open: boolean) => void;
}

function getChosenOption(
  requirement: string | undefined,
  optionName: string | undefined,
): string | null {
  if (requirement === "not_required" || requirement === "not_selected") return null;
  if (requirement === "attach_later") return "Attach Later";
  if (optionName) return optionName;
  if (requirement === "required") return "Yes";
  return null;
}

function getSimpleItemStatus(item: OrderItemRecord): {
  text: string;
  tone: "neutral" | "info" | "warning" | "success";
} {
  const ordered = item.ordered_quantity;
  const dispatched = item.dispatched_quantity;
  const nilQty = item.nil_quantity ?? 0;
  const left = Math.max(0, ordered - dispatched - nilQty);
  const job = item.production_job;

  if (ordered > 0 && left === 0) {
    if (nilQty > 0 && dispatched > 0) {
      return {
        text: `Completed (${dispatched.toLocaleString("en-IN")} sent, ${nilQty.toLocaleString("en-IN")} nil)`,
        tone: "success",
      };
    }
    if (nilQty > 0) {
      return { text: `Closed (${nilQty.toLocaleString("en-IN")} nil)`, tone: "success" };
    }
    return { text: `All ${ordered.toLocaleString("en-IN")} pcs sent`, tone: "success" };
  }

  if (dispatched > 0) {
    return {
      text: `${dispatched.toLocaleString("en-IN")} sent · ${left.toLocaleString("en-IN")} left in office`,
      tone: "warning",
    };
  }

  if (job?.is_ready_for_dispatch) {
    return {
      text: `Ready in office · ${left.toLocaleString("en-IN")} pcs left to send`,
      tone: "success",
    };
  }

  if (job?.printing_status === "completed") {
    const splitWorkers = (job.making_assignments || [])
      .filter((a) => a.location === "by_labour" && a.labourer_name)
      .map((a) => a.labourer_name);
    if (job.making_location === "in_office") {
      return { text: "At fitting (In Office)", tone: "info" };
    }
    if (splitWorkers.length > 0) {
      return { text: `At fitting with ${splitWorkers.join(", ")}`, tone: "info" };
    }
    if (job.making_labourer_name) {
      return { text: `At fitting with ${job.making_labourer_name}`, tone: "info" };
    }
    if (job.making_location === "by_labour") {
      return { text: "Needs fitting assignment (By Labour)", tone: "warning" };
    }
    return { text: "Printed · waiting for fitting", tone: "info" };
  }

  if (job?.printing_status === "in_progress" || job?.printing_status === "partially_printed") {
    return { text: "Printing right now", tone: "info" };
  }

  return { text: "Waiting to start", tone: "neutral" };
}

function simplifyTimelineText(summary: string, orderNumber: string): string {
  let clean = (summary || "").trim();
  if (!clean) return "";

  if (orderNumber) {
    clean = clean
      .replace(new RegExp(`\\s*\\(${orderNumber}\\)`, "gi"), "")
      .replace(new RegExp(`\\s+on order ${orderNumber}`, "gi"), "")
      .replace(new RegExp(`order ${orderNumber}\\s*`, "gi"), "");
  }

  clean = clean
    .replace(/^Created\s+for\s+'([^']+)'\s+with\s+(\d+)\s+item\(s\)\.?$/i, "Order created ($2 items)")
    .replace(/^Started\s+1\.\s+Printing\s+on\s+'([^']+)'\s*—\s*(.+)\.?$/i, "$1 printing started ($2)")
    .replace(/^Moved\s+'([^']+)'\s+to\s+2\.\s+At Fitting\.?$/i, "$1 moved to fitting")
    .replace(/^Assigned\s+'([^']+)'\s+2\.\s+At Fitting:\s*(.+)\.?$/i, "$1 fitting: $2")
    .replace(/^Marked\s+'([^']+)'\s+Ready to Dispatch\s*\(([^)]+)\)\.?$/i, "$1 ready in office ($2)")
    .replace(/^Marked\s+'([^']+)'\s+Ready to Dispatch\.?$/i, "$1 ready to send")
    .replace(/^Updated remarks\.?$/i, "Remarks updated")
    .replace(/^Dispatched\s+([\d,]+)\s+pcs\s+of\s+'([^']+)'\s*—\s*([^.]+)\.?$/i, "Sent $1 pcs of $2 ($3)")
    .replace(/^Undid dispatch on\s+'([^']+)':\s*restored\s+([\d,]+)\s+dispatched\s+and\s+([\d,]+)\s+nil\s+pcs\s+back to office\.?$/i, "Undo dispatch — returned $2 pcs back to office")
    .replace(/\s+/g, " ")
    .replace(/\.$/, "")
    .trim();

  return clean;
}

function SpecChip({ label, value }: { label: string; value: string }): React.ReactElement {
  return (
    <span className="inline-flex items-center gap-1 rounded-[4px] border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800">
      <span className="text-slate-500">{label}:</span>
      <span className="font-semibold text-slate-900">{value}</span>
    </span>
  );
}

function OrderItemSummaryCard({ item }: { item: OrderItemRecord }): React.ReactElement {
  const isIdCard = item.category === "id_card";
  const job = item.production_job;
  const statusInfo = getSimpleItemStatus(item);

  const specs: Array<{ label: string; value: string }> = [];
  if (isIdCard) {
    const cardType = item.card_type_option_detail?.name || item.card_type_custom_name;
    if (cardType) specs.push({ label: "Card", value: cardType });
    if (item.card_orientation_label) {
      specs.push({ label: "Shape", value: item.card_orientation_label });
    }
    if (item.card_printing_label) {
      specs.push({ label: "Print", value: item.card_printing_label });
    }
    const holder = getChosenOption(item.holder_requirement, item.holder_option_detail?.name);
    if (holder) specs.push({ label: "Holder", value: holder });
  } else {
    if (item.lanyard_size_option_detail?.name) {
      specs.push({ label: "Size", value: item.lanyard_size_option_detail.name });
    }
    const hook = getChosenOption(item.hook_requirement, item.hook_option_detail?.name);
    if (hook) specs.push({ label: "Hook", value: hook });
    const holder = getChosenOption(item.holder_requirement, item.holder_option_detail?.name);
    if (holder) specs.push({ label: "Holder", value: holder });
    if (item.attachment_party && item.attachment_party !== "not_applicable") {
      const partyShort = item.attachment_party_label
        .replace(/^Attachment Completed by\s+/i, "")
        .trim();
      specs.push({ label: "Attached By", value: partyShort });
    }
    const splitAssignments = (job?.making_assignments || []).filter(
      (a) => a.location === "by_labour" && Boolean(a.labourer_name),
    );
    if (job?.making_location === "in_office") {
      specs.push({ label: "Fitting", value: "In Office" });
    } else if (splitAssignments.length > 0) {
      specs.push({
        label: "Fitting",
        value: splitAssignments
          .map((a) => `${a.labourer_name} (${a.quantity.toLocaleString("en-IN")})`)
          .join(", "),
      });
    } else if (job?.making_labourer_name) {
      specs.push({ label: "Fitting", value: job.making_labourer_name });
    } else if (job?.making_location === "by_labour") {
      specs.push({ label: "Fitting", value: "By Labour" });
    }
  }

  const extraEntries = Object.entries(item.extra_specifications || {}).filter(
    ([, val]) => val !== null && val !== undefined && String(val).trim() !== "",
  );

  const statusToneClass =
    statusInfo.tone === "success"
      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
      : statusInfo.tone === "warning"
        ? "border-amber-200 bg-amber-50 text-amber-900"
        : statusInfo.tone === "info"
          ? "border-blue-200 bg-blue-50 text-blue-800"
          : "border-slate-200 bg-white text-slate-700";

  return (
    <div
      data-testid={`order-detail-item-${item.category}`}
      className={cn(
        "rounded-[6px] border p-3 space-y-2.5",
        isIdCard
          ? "border-sky-200 bg-sky-50/75"
          : "border-purple-200 bg-purple-50/75",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={cn(
              "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] border bg-white",
              isIdCard ? "border-sky-200 text-sky-700" : "border-purple-200 text-purple-700",
            )}
          >
            {isIdCard ? <CreditCard className="h-3.5 w-3.5" /> : <Tag className="h-3.5 w-3.5" />}
          </span>
          <h4 className="text-[13px] font-semibold text-slate-900 break-words">
            {item.item_name}
          </h4>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold tabular-nums">
          <span className="rounded-[4px] border border-slate-200 bg-white px-2 py-0.5 text-slate-800">
            Total {item.ordered_quantity.toLocaleString("en-IN")}
          </span>
          <span className="rounded-[4px] border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-emerald-800">
            Sent {item.dispatched_quantity.toLocaleString("en-IN")}
          </span>
          {(item.nil_quantity ?? 0) > 0 ? (
            <span className="rounded-[4px] border border-slate-200 bg-slate-100 px-2 py-0.5 text-slate-700">
              Nil {item.nil_quantity!.toLocaleString("en-IN")}
            </span>
          ) : null}
          <span className="rounded-[4px] border border-amber-200 bg-amber-50 px-2 py-0.5 text-amber-800">
            Left {item.remaining_quantity.toLocaleString("en-IN")}
          </span>
        </div>
      </div>

      {/* Simple Spec Chips */}
      <div className="flex flex-wrap items-center gap-1.5">
        {specs.length > 0 ? (
          specs.map((spec) => (
            <SpecChip key={`${spec.label}-${spec.value}`} label={spec.label} value={spec.value} />
          ))
        ) : (
          <span className="text-xs text-slate-600">Standard order — no extra options set.</span>
        )}
        {(item.accessories_detail || []).map((acc) => (
          <SpecChip key={acc.id} label="Extra" value={acc.name} />
        ))}
        {extraEntries.map(([k, v]) => (
          <SpecChip key={k} label={k.replace(/_/g, " ")} value={String(v)} />
        ))}
      </div>

      {item.lanyard_design_requirements || item.lanyard_printing_specs || item.notes ? (
        <div className="space-y-1 text-xs text-slate-700">
          {item.lanyard_design_requirements ? (
            <p className="rounded-[4px] border border-slate-200/80 bg-white px-2.5 py-1.5">
              <strong className="text-slate-900">Design:</strong> {item.lanyard_design_requirements}
            </p>
          ) : null}
          {item.lanyard_printing_specs ? (
            <p className="rounded-[4px] border border-slate-200/80 bg-white px-2.5 py-1.5">
              <strong className="text-slate-900">Print Note:</strong> {item.lanyard_printing_specs}
            </p>
          ) : null}
          {item.notes ? (
            <p className="rounded-[4px] border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-amber-950">
              <strong>Note:</strong> {item.notes}
            </p>
          ) : null}
        </div>
      ) : null}

      <div className={cn("rounded-[4px] border px-2.5 py-1.5 text-xs font-medium", statusToneClass)}>
        Status: {statusInfo.text}
      </div>
    </div>
  );
}

export function OrderDetailDrawer({
  orderId,
  orderNumber,
  onOpenChange,
}: OrderDetailDrawerProps): React.ReactElement {
  const {
    data: order,
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["orders", "detail", orderId],
    queryFn: () => orderService.getOrder(orderId!),
    enabled: Boolean(orderId),
  });

  return (
    <Drawer
      open={Boolean(orderId)}
      onOpenChange={onOpenChange}
      title={order ? `Order ${order.order_number}` : `Order ${orderNumber || "Details"}`}
      description={order ? order.client_name : undefined}
      size="lg"
      footer={
        <div className="flex items-center justify-end">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
            data-testid="order-detail-close-btn"
          >
            Close
          </Button>
        </div>
      }
    >
      <div className="space-y-4" data-testid="order-detail-drawer">
        {isLoading ? (
          <div className="py-12 text-center">
            <Spinner label="Loading order details..." />
          </div>
        ) : isError || !order ? (
          <div className="rounded-[6px] border border-red-200 bg-red-50 p-4 text-center space-y-2">
            <AlertCircle className="mx-auto h-5 w-5 text-red-600" />
            <p className="text-xs text-red-700">Unable to load order details.</p>
            <Button type="button" size="sm" variant="outline" onClick={() => void refetch()}>
              Retry
            </Button>
          </div>
        ) : (
          <>
            {/* Simple Order Overview */}
            <div className="rounded-[6px] border border-slate-200 bg-slate-50/80 p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-bold text-slate-900 tabular-nums">
                    {order.order_number}
                  </span>
                  <Badge variant="default">
                    {order.stage_label || order.status_label}
                  </Badge>
                  {order.audience_type_label ? (
                    <Badge variant="neutral">{order.audience_type_label}</Badge>
                  ) : null}
                  <Link
                    to={`/clients/${order.client}`}
                    onClick={() => onOpenChange(false)}
                    className="text-xs font-semibold text-blue-600 hover:underline"
                  >
                    {order.client_name}
                  </Link>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="h-3 w-3 text-slate-400" />
                    {formatShortDate(order.order_date)}
                  </span>
                  {order.expected_completion_date ? (
                    <span>&middot; Due {formatShortDate(order.expected_completion_date)}</span>
                  ) : null}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center text-xs tabular-nums">
                <div className="rounded-[4px] border border-slate-200/80 bg-white px-2 py-1.5">
                  <div className="text-[10.5px] text-slate-500">Ordered</div>
                  <div className="font-bold text-slate-900">
                    {order.total_ordered_quantity.toLocaleString("en-IN")} pcs
                  </div>
                </div>
                <div className="rounded-[4px] border border-slate-200/80 bg-white px-2 py-1.5">
                  <div className="text-[10.5px] text-slate-500">Sent</div>
                  <div className="font-bold text-emerald-700">
                    {order.total_dispatched_quantity.toLocaleString("en-IN")} pcs
                  </div>
                </div>
                <div className="rounded-[4px] border border-slate-200/80 bg-white px-2 py-1.5">
                  <div className="text-[10.5px] text-slate-500">Left</div>
                  <div className="font-bold text-amber-700">
                    {order.total_remaining_quantity.toLocaleString("en-IN")} pcs
                  </div>
                </div>
              </div>

              {order.notes?.trim() ? (
                <div className="flex items-start gap-2 rounded-[5px] border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-950">
                  <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                  <span className="whitespace-pre-wrap break-words">
                    <strong>Remarks:</strong> {order.notes}
                  </span>
                </div>
              ) : null}
            </div>

            {/* What Is In This Order */}
            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-slate-700">
                Items in this order ({order.items.length})
              </h3>
              {order.items.map((item) => (
                <OrderItemSummaryCard key={item.id} item={item} />
              ))}
            </div>

            {/* Plain-Language Timeline */}
            {(() => {
              const timeline =
                order.activity_logs && order.activity_logs.length > 0
                  ? order.activity_logs
                  : [
                      {
                        id: `created-${order.id}`,
                        action: "ORDER_CREATED",
                        stage_label: "Order Created",
                        module: "orders",
                        actor_username: order.created_by_username || "system",
                        summary: `Order created (${order.items.length} items)`,
                        item_name: "",
                        created_at: order.created_at,
                      },
                      ...(order.status_history || []).map((entry) => ({
                        id: entry.id,
                        action: "ORDER_STATUS_CHANGED",
                        stage_label: entry.new_status_label,
                        module: "orders",
                        actor_username: entry.changed_by_username || "system",
                        summary: entry.reason || entry.new_status_label,
                        item_name: "",
                        created_at: entry.created_at,
                      })),
                    ];

              const getDotClass = (action: string): string => {
                if (action.includes("UNDONE") || action.includes("REVERT") || action.includes("REOPEN") || action.includes("NIL")) {
                  return "bg-amber-600 ring-amber-200";
                }
                if (action.includes("CANCEL") || action.includes("DELETE")) {
                  return "bg-red-600 ring-red-200";
                }
                if (action.includes("DISPATCHED") || action.includes("READY_TO_DISPATCH") || action.includes("RECEIVED")) {
                  return "bg-emerald-600 ring-emerald-200";
                }
                if (action.includes("CREATED")) {
                  return "bg-sky-600 ring-sky-200";
                }
                return "bg-blue-600 ring-blue-200";
              };

              const getBadgeVariant = (
                action: string,
              ): "default" | "neutral" | "success" | "warning" | "destructive" => {
                if (action.includes("UNDONE") || action.includes("REVERT") || action.includes("REOPEN") || action.includes("NIL")) {
                  return "warning";
                }
                if (action.includes("CANCEL") || action.includes("DELETE")) {
                  return "destructive";
                }
                if (action.includes("DISPATCHED") || action.includes("READY_TO_DISPATCH") || action.includes("RECEIVED")) {
                  return "success";
                }
                if (action.includes("CREATED") || action.includes("PRINTING") || action.includes("FITTING") || action.includes("ASSIGNED")) {
                  return "default";
                }
                return "neutral";
              };

              return (
                <div className="space-y-2 border-t border-slate-200 pt-3" data-testid="order-activity-timeline">
                  <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                    <History className="h-3.5 w-3.5 text-slate-500" />
                    Timeline ({timeline.length})
                  </h3>
                  <ol className="relative ml-2 space-y-2 border-l-2 border-slate-200 pl-4">
                    {timeline.map((entry) => {
                      const simpleNote = simplifyTimelineText(entry.summary, order.order_number);
                      return (
                        <li key={entry.id} className="relative">
                          <span
                            aria-hidden="true"
                            className={cn(
                              "absolute -left-[1.3125rem] top-2 h-2.5 w-2.5 rounded-full ring-4",
                              getDotClass(entry.action),
                            )}
                          />
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[5px] border border-slate-200/80 bg-slate-50/70 px-2.5 py-1.5 text-xs">
                            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                              <Badge variant={getBadgeVariant(entry.action)}>
                                {entry.stage_label}
                              </Badge>
                              {simpleNote ? (
                                <span className="text-slate-800 break-words">{simpleNote}</span>
                              ) : null}
                            </div>
                            <span className="text-[11px] text-slate-500 whitespace-nowrap tabular-nums">
                              {formatDateTimeIST(entry.created_at)} &middot;{" "}
                              <strong className="font-medium text-slate-700">
                                {entry.actor_username || "system"}
                              </strong>
                            </span>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                </div>
              );
            })()}
          </>
        )}
      </div>
    </Drawer>
  );
}
