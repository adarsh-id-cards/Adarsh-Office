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
  User,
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

function formatRequirementValue(
  requirement: string | undefined,
  requirementLabel: string | undefined,
  optionName: string | undefined,
): string {
  if (requirement === "required") {
    return optionName || requirementLabel || "Required";
  }
  if (requirement === "not_required") return "Not Required";
  if (requirement === "attach_later") return "Attach Later";
  if (requirement === "not_selected") return "Not Selected";
  return optionName || requirementLabel || "—";
}

function SpecRow({
  label,
  value,
  highlight = false,
}: {
  label: string;
  value: React.ReactNode;
  highlight?: boolean;
}): React.ReactElement {
  return (
    <div className="rounded-[5px] border border-slate-200/80 bg-white px-2.5 py-1.5">
      <dt className="text-[10.5px] font-medium uppercase tracking-wide text-slate-500">
        {label}
      </dt>
      <dd
        className={cn(
          "mt-0.5 text-xs font-semibold break-words",
          highlight ? "text-blue-700" : "text-slate-900",
        )}
      >
        {value}
      </dd>
    </div>
  );
}

function OrderItemSpecsCard({ item }: { item: OrderItemRecord }): React.ReactElement {
  const isIdCard = item.category === "id_card";
  const cardTypeName =
    item.card_type_option_detail?.name || item.card_type_custom_name || "Not specified";
  const holderText = formatRequirementValue(
    item.holder_requirement,
    item.holder_requirement_label,
    item.holder_option_detail?.name,
  );
  const hookText = formatRequirementValue(
    item.hook_requirement,
    item.hook_requirement_label,
    item.hook_option_detail?.name,
  );
  const attachmentText =
    item.attachment_party && item.attachment_party !== "not_applicable"
      ? item.attachment_party_label
      : null;

  const job = item.production_job;
  const splitAssignments = (job?.making_assignments || []).filter(
    (a) => a.location === "by_labour" && Boolean(a.labourer_name),
  );
  const fittingLabel = job
    ? job.making_location === "by_labour"
      ? splitAssignments.length > 0
        ? `By Labour (${splitAssignments
            .map((a) => `${a.labourer_name} - ${a.quantity.toLocaleString("en-IN")} pcs`)
            .join(", ")})`
        : job.making_labourer_name
          ? `By Labour (${job.making_labourer_name})`
          : "By Labour (Pending assignment)"
      : job.making_location === "in_office"
        ? "In Office"
        : job.making_location_label || "Not started"
    : null;

  const extraSpecEntries = Object.entries(item.extra_specifications || {}).filter(
    ([, val]) => val !== null && val !== undefined && String(val).trim() !== "",
  );

  return (
    <div
      data-testid={`order-detail-item-${item.category}`}
      className={cn(
        "rounded-[6px] border p-3 space-y-2.5",
        isIdCard
          ? "border-sky-200/90 bg-sky-50/40"
          : "border-violet-200/90 bg-violet-50/40",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={cn(
              "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] border",
              isIdCard
                ? "border-sky-200 bg-white text-sky-600"
                : "border-violet-200 bg-white text-violet-600",
            )}
          >
            {isIdCard ? <CreditCard className="h-3.5 w-3.5" /> : <Tag className="h-3.5 w-3.5" />}
          </span>
          <div className="min-w-0">
            <h4 className="text-[13px] font-semibold text-slate-900 break-words">
              {item.item_name}
            </h4>
            <p className="text-[11px] text-slate-500">
              {item.category_label} &middot; {item.status_label}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold tabular-nums">
          <span className="rounded-[4px] border border-slate-200 bg-white px-2 py-0.5 text-slate-800">
            Ordered: {item.ordered_quantity.toLocaleString("en-IN")}
          </span>
          {(item.allocated_from_surplus_quantity ?? 0) > 0 ? (
            <span className="rounded-[4px] border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-indigo-800">
              From Surplus: {item.allocated_from_surplus_quantity!.toLocaleString("en-IN")}
            </span>
          ) : null}
          <span className="rounded-[4px] border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-emerald-800">
            Dispatched: {item.dispatched_quantity.toLocaleString("en-IN")}
          </span>
          {(item.nil_quantity ?? 0) > 0 ? (
            <span className="rounded-[4px] border border-slate-200 bg-slate-100 px-2 py-0.5 text-slate-600">
              Nil: {item.nil_quantity!.toLocaleString("en-IN")}
            </span>
          ) : null}
          <span className="rounded-[4px] border border-amber-200 bg-amber-50 px-2 py-0.5 text-amber-800">
            Remaining: {item.remaining_quantity.toLocaleString("en-IN")}
          </span>
        </div>
      </div>

      {/* What is needed / specifications added in this item */}
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {isIdCard ? (
          <>
            <SpecRow
              label="Card Type"
              value={cardTypeName}
              highlight={Boolean(item.card_type_option_detail || item.card_type_custom_name)}
            />
            <SpecRow
              label="Orientation"
              value={item.card_orientation_label || "Not specified"}
            />
            <SpecRow
              label="Printing Side"
              value={item.card_printing_label || "Not specified"}
            />
            <SpecRow label="Holder" value={holderText} />
            {attachmentText ? <SpecRow label="Attachment By" value={attachmentText} /> : null}
          </>
        ) : (
          <>
            <SpecRow
              label="Lanyard Size"
              value={item.lanyard_size_option_detail?.name || "Not specified"}
              highlight={Boolean(item.lanyard_size_option_detail)}
            />
            <SpecRow label="Hook" value={hookText} />
            <SpecRow label="Holder" value={holderText} />
            {attachmentText ? <SpecRow label="Attachment By" value={attachmentText} /> : null}
            {fittingLabel ? <SpecRow label="Fitting" value={fittingLabel} /> : null}
          </>
        )}
      </dl>

      {item.accessories_detail && item.accessories_detail.length > 0 ? (
        <div className="rounded-[5px] border border-slate-200/80 bg-white px-2.5 py-2">
          <p className="text-[10.5px] font-medium uppercase tracking-wide text-slate-500">
            Additional Accessories Needed
          </p>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {item.accessories_detail.map((acc) => (
              <span
                key={acc.id}
                className="rounded-[4px] border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-800"
              >
                {acc.name}
              </span>
            ))}
          </div>
        </div>
      ) : null}

      {item.lanyard_design_requirements || item.lanyard_printing_specs ? (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {item.lanyard_design_requirements ? (
            <div className="rounded-[5px] border border-slate-200/80 bg-white px-2.5 py-1.5">
              <p className="text-[10.5px] font-medium uppercase tracking-wide text-slate-500">
                Lanyard Design Requirements
              </p>
              <p className="mt-0.5 text-xs text-slate-800 whitespace-pre-wrap break-words">
                {item.lanyard_design_requirements}
              </p>
            </div>
          ) : null}
          {item.lanyard_printing_specs ? (
            <div className="rounded-[5px] border border-slate-200/80 bg-white px-2.5 py-1.5">
              <p className="text-[10.5px] font-medium uppercase tracking-wide text-slate-500">
                Lanyard Printing Specs
              </p>
              <p className="mt-0.5 text-xs text-slate-800 whitespace-pre-wrap break-words">
                {item.lanyard_printing_specs}
              </p>
            </div>
          ) : null}
        </div>
      ) : null}

      {extraSpecEntries.length > 0 ? (
        <div className="rounded-[5px] border border-slate-200/80 bg-white px-2.5 py-2">
          <p className="text-[10.5px] font-medium uppercase tracking-wide text-slate-500">
            Extra Specifications
          </p>
          <dl className="mt-1 grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
            {extraSpecEntries.map(([k, v]) => (
              <div key={k} className="flex items-baseline justify-between gap-2">
                <dt className="text-slate-500 capitalize">{k.replace(/_/g, " ")}</dt>
                <dd className="font-semibold text-slate-800 break-words">{String(v)}</dd>
              </div>
            ))}
          </dl>
        </div>
      ) : null}

      {item.notes ? (
        <div className="rounded-[5px] border border-amber-200/70 bg-amber-50/60 px-2.5 py-1.5 text-xs text-amber-950">
          <span className="font-semibold">Item Note: </span>
          <span className="whitespace-pre-wrap break-words">{item.notes}</span>
        </div>
      ) : null}

      {job ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-200/70 pt-2 text-[11px] text-slate-600">
          <span>
            Designing:{" "}
            <strong className="text-slate-800">{job.design_status_label || job.design_status}</strong>
          </span>
          <span>
            Printing:{" "}
            <strong className="text-slate-800">{job.printing_status_label || job.printing_status}</strong>
          </span>
          <span>
            {isIdCard ? "Finishing" : "Fitting"}:{" "}
            <strong className="text-slate-800">{job.making_status_label || job.making_status}</strong>
          </span>
          <span>
            Dispatch Ready:{" "}
            <strong className={job.is_ready_for_dispatch ? "text-emerald-700" : "text-slate-700"}>
              {job.is_ready_for_dispatch ? "Yes" : "No"}
            </strong>
          </span>
        </div>
      ) : null}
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
      title={order ? `Order Details — ${order.order_number}` : `Order Details${orderNumber ? ` — ${orderNumber}` : ""}`}
      description={order ? `${order.client_name} · ${order.order_type_label}` : undefined}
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
            <p className="text-xs text-red-700">Unable to load order specifications.</p>
            <Button type="button" size="sm" variant="outline" onClick={() => void refetch()}>
              Retry
            </Button>
          </div>
        ) : (
          <>
            {/* Order Summary Strip */}
            <div className="rounded-[6px] border border-slate-200 bg-slate-50/75 p-3 space-y-2.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-0.5">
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
                  </div>
                  <p className="text-xs text-slate-600">
                    Client:{" "}
                    <Link
                      to={`/clients/${order.client}`}
                      onClick={() => onOpenChange(false)}
                      className="font-semibold text-blue-600 hover:underline"
                    >
                      {order.client_name}
                    </Link>
                  </p>
                </div>

                <div className="text-right text-[11px] text-slate-500 space-y-0.5">
                  <div className="inline-flex items-center gap-1 font-medium text-slate-700">
                    <Calendar className="h-3 w-3 text-slate-400" />
                    Order Date: {formatShortDate(order.order_date)}
                  </div>
                  {order.expected_completion_date ? (
                    <div>Due: {formatShortDate(order.expected_completion_date)}</div>
                  ) : null}
                  {order.created_by_username ? (
                    <div className="inline-flex items-center gap-1">
                      <User className="h-3 w-3 text-slate-400" />
                      {order.created_by_username} &middot; {formatDateTimeIST(order.created_at)}
                    </div>
                  ) : null}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 border-t border-slate-200/80 pt-2 text-center text-xs tabular-nums">
                <div className="rounded-[4px] bg-white px-2 py-1.5 border border-slate-200/70">
                  <div className="text-[10px] font-medium uppercase text-slate-500">
                    Total Ordered
                  </div>
                  <div className="font-bold text-slate-900">
                    {order.total_ordered_quantity.toLocaleString("en-IN")} pcs
                  </div>
                </div>
                <div className="rounded-[4px] bg-white px-2 py-1.5 border border-slate-200/70">
                  <div className="text-[10px] font-medium uppercase text-slate-500">
                    Dispatched
                  </div>
                  <div className="font-bold text-emerald-700">
                    {order.total_dispatched_quantity.toLocaleString("en-IN")} pcs
                  </div>
                </div>
                <div className="rounded-[4px] bg-white px-2 py-1.5 border border-slate-200/70">
                  <div className="text-[10px] font-medium uppercase text-slate-500">
                    Remaining
                  </div>
                  <div className="font-bold text-amber-700">
                    {order.total_remaining_quantity.toLocaleString("en-IN")} pcs
                  </div>
                </div>
              </div>

              {order.notes?.trim() ? (
                <div className="flex items-start gap-2 rounded-[5px] border border-amber-200 bg-amber-50/80 px-2.5 py-2 text-xs text-amber-950">
                  <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                  <div className="min-w-0">
                    <span className="font-semibold">Remarks: </span>
                    <span className="whitespace-pre-wrap break-words">{order.notes}</span>
                  </div>
                </div>
              ) : null}
            </div>

            {/* Items & Needed Specifications */}
            <div className="space-y-2.5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Items &amp; Specifications ({order.items.length})
              </h3>
              {order.items.map((item) => (
                <OrderItemSpecsCard key={item.id} item={item} />
              ))}
            </div>

            {/* Order Stage & Activity Timeline Log */}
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
                        summary: `Created order ${order.order_number} for '${order.client_name}'.`,
                        item_name: "",
                        created_at: order.created_at,
                      },
                      ...(order.status_history || []).map((entry) => ({
                        id: entry.id,
                        action: "ORDER_STATUS_CHANGED",
                        stage_label: entry.new_status_label,
                        module: "orders",
                        actor_username: entry.changed_by_username || "system",
                        summary:
                          entry.reason ||
                          `${entry.previous_status_label ? `From ${entry.previous_status_label} -> ` : ""}${entry.new_status_label}`,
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
                <div className="space-y-2.5 border-t border-slate-200 pt-3" data-testid="order-activity-timeline">
                  <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500">
                    <History className="h-3.5 w-3.5" />
                    Order Stage &amp; Activity Log ({timeline.length})
                  </h3>
                  <ol className="relative ml-2 space-y-2.5 border-l-2 border-slate-200 pl-4">
                    {timeline.map((entry) => (
                      <li key={entry.id} className="relative">
                        <span
                          aria-hidden="true"
                          className={cn(
                            "absolute -left-[1.3125rem] top-1.5 h-2.5 w-2.5 rounded-full ring-4",
                            getDotClass(entry.action),
                          )}
                        />
                        <div className="rounded-[5px] border border-slate-200/80 bg-slate-50/70 px-2.5 py-2 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge variant={getBadgeVariant(entry.action)}>
                                {entry.stage_label}
                              </Badge>
                              {entry.item_name ? (
                                <span className="text-[11px] font-semibold text-slate-700">
                                  {entry.item_name}
                                </span>
                              ) : null}
                            </div>
                            <span className="text-[11px] font-medium text-slate-500 tabular-nums">
                              {formatDateTimeIST(entry.created_at)}
                            </span>
                          </div>
                          <p className="mt-1 text-slate-700 break-words">{entry.summary}</p>
                          <p className="mt-0.5 text-[10.5px] text-slate-500">
                            By <strong className="font-semibold text-slate-700">{entry.actor_username || "system"}</strong>
                          </p>
                        </div>
                      </li>
                    ))}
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
