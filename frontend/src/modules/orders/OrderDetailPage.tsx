import * as React from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  RefreshCw,
  Tag,
} from "lucide-react";
import { orderService } from "@/services/orderService";
import { ApiClientError } from "@/services/apiClient";
import { useUiShellStore } from "@/hooks/useToastStore";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { cn, formatShortDate, getOrderStageBadgeVariant } from "@/lib/utils";
import { OrderItemProductionPanel } from "@/modules/production/OrderItemProductionPanel";
import type { OrderItemRecord } from "@/types/orders";

function formatItemSpecs(item: OrderItemRecord): string {
  const parts: string[] = [];
  if (item.category === "id_card") {
    if (item.card_orientation_label) parts.push(item.card_orientation_label);
    if (item.card_printing_label) parts.push(item.card_printing_label);
    const cardType = item.card_type_custom_name || item.card_type_option_detail?.name;
    if (cardType) parts.push(cardType);
    if (item.holder_option_detail?.name) {
      parts.push(item.holder_option_detail.name);
    } else if (item.holder_requirement === "required") {
      parts.push("Holder");
    }
  } else {
    if (item.lanyard_size_option_detail?.name) parts.push(item.lanyard_size_option_detail.name);
    if (item.hook_option_detail?.name) {
      parts.push(item.hook_option_detail.name);
    } else if (item.hook_requirement === "required") {
      parts.push("Hook");
    }
  }
  return parts.join(" • ");
}

function getItemStageBadge(
  item: OrderItemRecord,
): { label: string; variant: React.ComponentProps<typeof Badge>["variant"] } {
  const job = item.production_job;
  if (!job) {
    return { label: item.status_label || "Pending", variant: "neutral" };
  }
  if (job.is_ready_for_dispatch) {
    if (item.remaining_quantity === 0) {
      return { label: "Dispatched", variant: "success" };
    }
    return { label: "Ready to Dispatch", variant: "info" };
  }
  if (job.making_status === "in_progress") {
    return { label: "At Making", variant: "info" };
  }
  if (job.printing_status === "completed") {
    return { label: "Printed", variant: "success" };
  }
  if (job.printing_status === "in_progress" || job.printing_status === "partially_printed") {
    return { label: "Printing", variant: "warning" };
  }
  return { label: "In Queue", variant: "neutral" };
}

export function OrderDetailPage(): React.ReactElement {
  const { orderId } = useParams<{ orderId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const addToast = useUiShellStore((state) => state.addToast);

  const [selectedItemId, setSelectedItemId] = React.useState<string | null>(null);
  const workspaceRef = React.useRef<HTMLDivElement>(null);

  const {
    data: order,
    isLoading,
    isError,
  } = useQuery({
    queryKey: ["orders", "detail", orderId],
    queryFn: () => orderService.getOrder(orderId!),
    enabled: Boolean(orderId),
  });

  React.useEffect(() => {
    if (!order?.items?.length) return;
    const itemParam = searchParams.get("item");
    if (itemParam) {
      const matching = order.items.find(
        (i) => i.id === itemParam || String(i.line_number) === itemParam,
      );
      if (matching) {
        setSelectedItemId(matching.id);
        return;
      }
    }
    setSelectedItemId((prev) => {
      if (prev && order.items.some((i) => i.id === prev)) return prev;
      return order.items[0]!.id;
    });
  }, [order?.items, searchParams]);

  const selectItem = (item: OrderItemRecord, scroll = false) => {
    setSelectedItemId(item.id);
    const next = new URLSearchParams(searchParams);
    next.set("item", item.id);
    setSearchParams(next, { replace: true });
    if (scroll) {
      workspaceRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const refreshOrderQueries = () => {
    void queryClient.invalidateQueries({ queryKey: ["orders"] });
    void queryClient.invalidateQueries({ queryKey: ["clients"] });
    void queryClient.invalidateQueries({ queryKey: ["production"] });
    void queryClient.invalidateQueries({ queryKey: ["labourers"] });
    void queryClient.invalidateQueries({ queryKey: ["labour"] });
  };

  const confirmMutation = useMutation({
    mutationFn: () => orderService.confirmOrder(orderId!, "Confirmed by office staff."),
    onSuccess: (updated) => {
      refreshOrderQueries();
      addToast({
        title: `Order ${updated.order_number} Confirmed`,
        description: "Order is now confirmed for production.",
        variant: "success",
      });
    },
    onError: (err) => {
      addToast({
        title: "Order Confirmation Failed",
        description: err instanceof ApiClientError ? err.message : "Could not confirm order.",
        variant: "error",
      });
    },
  });

  if (isLoading) {
    return (
      <div className="py-16 text-center">
        <Spinner label="Loading order workspace..." />
      </div>
    );
  }

  if (isError || !order) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Order Not Found</CardTitle>
          <CardDescription>The requested order could not be loaded.</CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="outline" size="sm" onClick={() => navigate("/orders")}>
            <ArrowLeft className="h-3.5 w-3.5" />
            Return to Orders
          </Button>
        </CardContent>
      </Card>
    );
  }

  const isCancelled = order.status === "cancelled";
  const canAdvanceStage =
    !isCancelled && order.status !== "draft" && order.stage_key !== "completed";

  const activeItem =
    order.items.find((item) => item.id === selectedItemId) || order.items[0] || null;

  const handleStageAdvance = () => {
    if (!canAdvanceStage || order.items.length === 0) return;
    if (order.stage_key === "ready_to_dispatch" || order.stage_key === "partial_dispatch") {
      const dispatchItem =
        order.items.find((it) => it.remaining_quantity > 0 && it.production_job?.is_ready_for_dispatch) ||
        order.items[0]!;
      selectItem(dispatchItem, true);
      return;
    }
    const nextItem =
      order.items.find((it) => !it.production_job?.is_production_completed) || order.items[0]!;
    selectItem(nextItem, true);
  };

  return (
    <Card className="flex min-h-[calc(100vh-7.5rem)] flex-col overflow-hidden">
      {/* 1. ORDER HEADER BAR (inside the unified box) */}
      <div className="border-b border-slate-200 bg-white px-4 py-3.5 sm:px-5">
        <div className="flex flex-col justify-between gap-3 lg:flex-row lg:items-center">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <Link
                to="/orders"
                className="inline-flex items-center gap-1 rounded-[4px] border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Orders
              </Link>

              <h1 className="text-xl font-bold tracking-[-0.02em] text-slate-900 tabular-nums sm:text-2xl">
                {order.order_number}
              </h1>

              {canAdvanceStage ? (
                <button
                  type="button"
                  onClick={handleStageAdvance}
                  title="Focus current active item"
                  className="inline-flex items-center rounded-[4px] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600"
                >
                  <Badge
                    dot
                    variant={getOrderStageBadgeVariant(order.stage_key, order.status)}
                    className="cursor-pointer pr-1.5 hover:brightness-95"
                  >
                    <span>{order.stage_label || order.status_label}</span>
                    <ArrowRight className="h-3 w-3 opacity-70" />
                  </Badge>
                </button>
              ) : (
                <Badge dot variant={getOrderStageBadgeVariant(order.stage_key, order.status)}>
                  {order.stage_label || order.status_label}
                </Badge>
              )}

              {order.status === "draft" ? (
                <Button
                  size="sm"
                  onClick={() => confirmMutation.mutate()}
                  disabled={confirmMutation.isPending}
                  data-testid="confirm-order-btn"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Confirm Order
                </Button>
              ) : null}
            </div>

            <p className="text-[13px] text-slate-500">
              Client:{" "}
              <Link
                to={`/clients/${order.client}`}
                className="font-semibold text-slate-800 hover:text-blue-600 hover:underline"
              >
                {order.client_name}
              </Link>
              {" · "}
              Order Date:{" "}
              <span className="font-medium text-slate-700">{formatShortDate(order.order_date)}</span>
              {order.expected_completion_date ? (
                <>
                  {" · "}
                  Due:{" "}
                  <span className="font-medium text-slate-700">
                    {formatShortDate(order.expected_completion_date)}
                  </span>
                </>
              ) : null}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs lg:shrink-0">
            <div className="rounded-[4px] border border-slate-200 bg-slate-50/70 px-3 py-1.5">
              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">
                Items
              </span>
              <p className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                {order.items.length}
              </p>
            </div>
            <div className="rounded-[4px] border border-slate-200 bg-slate-50/70 px-3 py-1.5">
              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">
                Total Qty
              </span>
              <p className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                {order.total_ordered_quantity.toLocaleString("en-IN")}
              </p>
            </div>
            <div className="rounded-[4px] border border-slate-200 bg-slate-50/70 px-3 py-1.5">
              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">
                Shipped
              </span>
              <p className="font-mono text-sm font-bold text-emerald-700 tabular-nums">
                {order.total_dispatched_quantity.toLocaleString("en-IN")}
              </p>
            </div>
            <div className="rounded-[4px] border border-slate-200 bg-slate-50/70 px-3 py-1.5">
              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">
                Pending
              </span>
              <p className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                {order.total_remaining_quantity.toLocaleString("en-IN")}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Continuation / Cancellation Notices */}
      {order.original_order && order.original_order_number ? (
        <div
          className="flex flex-wrap items-center justify-between gap-3 border-b border-blue-200 bg-blue-50/70 px-4 py-2 text-xs text-slate-800 sm:px-5"
          data-testid="linked-original-banner"
        >
          <div className="flex items-center gap-2">
            <RefreshCw className="h-3.5 w-3.5 text-blue-600" />
            <span>
              Continuation of{" "}
              <Link
                to={`/orders/${order.original_order}`}
                className="font-semibold text-blue-700 underline tabular-nums"
              >
                {order.original_order_number}
              </Link>
              . Tracked as a standalone new order while reusing carried-over remaining stock.
            </span>
          </div>
          <Link
            to={`/orders/${order.original_order}`}
            className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline"
          >
            View Previous Order
            <ExternalLink className="h-3 w-3" />
          </Link>
        </div>
      ) : null}

      {isCancelled ? (
        <div className="border-b border-red-300 bg-red-50 px-4 py-2 text-xs text-red-900 sm:px-5">
          <strong>Order Cancelled:</strong> {order.cancel_reason || "Not specified"}
        </div>
      ) : null}

      {/* 2. INTEGRATED ITEM TABS / SPECS STRIP */}
      {order.items.length > 1 ? (
        <div
          className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50/70 px-4 py-2 sm:px-5"
          data-testid="order-item-switcher"
        >
          {order.items.map((item) => {
            const isSelected = activeItem?.id === item.id;
            const stage = getItemStageBadge(item);
            const specs = formatItemSpecs(item);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectItem(item)}
                data-testid={`order-item-tab-${item.line_number}`}
                className={cn(
                  "flex items-center gap-2.5 rounded-[5px] border px-3 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600",
                  isSelected
                    ? "border-blue-500 bg-white text-slate-900 shadow-xs ring-1 ring-blue-500/20"
                    : "border-slate-200 bg-white/60 text-slate-600 hover:border-slate-300 hover:bg-white",
                )}
              >
                {item.category === "id_card" ? (
                  <CreditCard className="h-3.5 w-3.5 shrink-0 text-blue-600" />
                ) : (
                  <Tag className="h-3.5 w-3.5 shrink-0 text-violet-600" />
                )}
                <div className="flex items-center gap-1.5 text-xs">
                  <span className="font-semibold text-slate-900">
                    {item.line_number}. {item.item_name}
                  </span>
                  <span className="font-mono font-semibold text-slate-700 tabular-nums">
                    ({item.ordered_quantity.toLocaleString("en-IN")})
                  </span>
                  {specs ? <span className="hidden text-slate-500 sm:inline">· {specs}</span> : null}
                </div>
                <Badge dot variant={stage.variant} className="shrink-0">
                  {stage.label}
                </Badge>
              </button>
            );
          })}
        </div>
      ) : activeItem ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/70 px-4 py-2 text-xs sm:px-5">
          <div className="flex items-center gap-2">
            {activeItem.category === "id_card" ? (
              <CreditCard className="h-3.5 w-3.5 text-blue-600" />
            ) : (
              <Tag className="h-3.5 w-3.5 text-violet-600" />
            )}
            <span className="font-semibold text-slate-900">{activeItem.item_name}</span>
            <span className="font-mono font-semibold text-slate-700 tabular-nums">
              ({activeItem.ordered_quantity.toLocaleString("en-IN")} pcs)
            </span>
            {formatItemSpecs(activeItem) ? (
              <span className="text-slate-500">· {formatItemSpecs(activeItem)}</span>
            ) : null}
          </div>
          <Badge dot variant={getItemStageBadge(activeItem).variant}>
            {getItemStageBadge(activeItem).label}
          </Badge>
        </div>
      ) : null}

      {/* 3. FULL-HEIGHT INLINE WORKSPACE (Workflow + Assign + Status Management) */}
      {activeItem ? (
        <div
          ref={workspaceRef}
          className="flex flex-1 flex-col"
          data-testid="order-item-workspace"
        >
          {activeItem.production_job ? (
            <OrderItemProductionPanel
              jobId={activeItem.production_job.id}
              variant="workspace"
            />
          ) : (
            <div className="flex flex-1 items-center justify-center p-8 text-center text-xs text-slate-500">
              {order.status === "draft"
                ? "Confirm this order above to start Printing, Making, and Dispatch tracking."
                : "Production tracking is not initialized for this item yet."}
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-1 items-center justify-center p-8 text-center text-xs text-slate-500">
          No items found on this order.
        </div>
      )}
    </Card>
  );
}
