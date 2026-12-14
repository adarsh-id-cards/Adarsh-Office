import * as React from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  RefreshCw,
} from "lucide-react";
import { orderService } from "@/services/orderService";
import { ApiClientError } from "@/services/apiClient";
import { useUiShellStore } from "@/hooks/useToastStore";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Drawer } from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { FormField } from "@/components/forms/FormField";
import { formatShortDate, getOrderStageBadgeVariant } from "@/lib/utils";
import { OrderItemWorkflowTable } from "@/modules/orders/OrderItemWorkflowTable";
import type { OrderItemRecord } from "@/types/orders";

export function OrderDetailPage(): React.ReactElement {
  const { orderId } = useParams<{ orderId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const addToast = useUiShellStore((state) => state.addToast);

  const initialItem = searchParams.get("item") || "";

  // Set of item line numbers that have their inline production panel expanded
  const [expandedItemLines, setExpandedItemLines] = React.useState<Record<number, boolean>>(() => {
    const lineNum = initialItem ? parseInt(initialItem, 10) : NaN;
    if (!isNaN(lineNum)) {
      return { [lineNum]: true };
    }
    return {};
  });

  // Dispatch dialog state
  const [editingItem, setEditingItem] = React.useState<OrderItemRecord | null>(null);
  const [editDispatchedQtyText, setEditDispatchedQtyText] = React.useState("0");
  const [itemQtyError, setItemQtyError] = React.useState<string | null>(null);

  const {
    data: order,
    isLoading,
    isError,
  } = useQuery({
    queryKey: ["orders", "detail", orderId],
    queryFn: () => orderService.getOrder(orderId!),
    enabled: Boolean(orderId),
  });

  const handledDispatchItemRef = React.useRef<string | null>(null);
  const handledProductionItemRef = React.useRef<string | null>(null);

  // Handle URL sync (one-shot per URL param change so refetches never re-open a closed drawer)
  React.useEffect(() => {
    const tabParam = searchParams.get("tab");
    const itemParam = searchParams.get("item");
    if (!itemParam && tabParam !== "production") {
      handledProductionItemRef.current = null;
      return;
    }
    if (order?.items?.length) {
      if (itemParam) {
        const matching = order.items.find(
          (i) => i.id === itemParam || String(i.line_number) === itemParam,
        );
        if (matching) {
          if (
            tabParam === "dispatch" &&
            handledDispatchItemRef.current !== itemParam &&
            order.status !== "cancelled" &&
            order.status !== "draft"
          ) {
            handledDispatchItemRef.current = itemParam;
            setEditingItem(matching);
            setEditDispatchedQtyText(String(matching.dispatched_quantity));
          } else if (
            tabParam !== "dispatch" &&
            handledProductionItemRef.current !== itemParam
          ) {
            handledProductionItemRef.current = itemParam;
            setExpandedItemLines({ [matching.line_number]: true });
          }
        }
      } else if (tabParam === "production" && handledProductionItemRef.current !== "__first__") {
        const firstLine = order.items[0]?.line_number;
        if (firstLine !== undefined) {
          handledProductionItemRef.current = "__first__";
          setExpandedItemLines((prev) =>
            Object.keys(prev).length === 0 ? { [firstLine]: true } : prev,
          );
        }
      }
    }
  }, [searchParams, order?.items, order?.status]);

  const toggleItemExpansion = (lineNumber: number) => {
    const isCurrentlyExpanded = Boolean(expandedItemLines[lineNumber]);
    const willBeOpen = !isCurrentlyExpanded;

    const item = order?.items?.find((i) => i.line_number === lineNumber);
    const itemKey = item ? item.id : String(lineNumber);

    const next = new URLSearchParams(searchParams);
    if (willBeOpen) {
      next.set("tab", "production");
      handledProductionItemRef.current = itemKey;
      if (item) next.set("item", item.id);
    } else {
      // Keep handledProductionItemRef set to current itemParam so background refetches
      // occurring before React Router deletes ?item=... cannot re-open the drawer;
      // useEffect resets it to null once URL params clear.
      const currentParam = searchParams.get("item");
      handledProductionItemRef.current = currentParam || itemKey;
      next.delete("tab");
      next.delete("item");
    }
    setSearchParams(next, { replace: true });

    setExpandedItemLines(willBeOpen ? { [lineNumber]: true } : {});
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

  const updateItemQtyMutation = useMutation({
    mutationFn: (dispatchedQty: number) =>
      orderService.updateOrderItemQuantities(editingItem!.id, {
        dispatched_quantity: dispatchedQty,
      }),
    onSuccess: (updatedItem) => {
      refreshOrderQueries();
      addToast({
        title: "Dispatched Quantity Updated",
        description: `Recorded ${updatedItem.dispatched_quantity} units dispatched for ${updatedItem.item_name}.`,
        variant: "success",
      });
      setEditingItem(null);
      setItemQtyError(null);
    },
    onError: (err) => {
      setItemQtyError(
        err instanceof ApiClientError ? err.message : "Could not update dispatched quantity.",
      );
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

  const handleStageAdvance = () => {
    if (!canAdvanceStage || order.items.length === 0) return;
    if (order.stage_key === "ready_to_dispatch" || order.stage_key === "partial_dispatch") {
      const dispatchItem =
        order.items.find((it) => it.remaining_quantity > 0 && it.production_job?.is_ready_for_dispatch) ||
        order.items[0]!;
      setEditingItem(dispatchItem);
      setEditDispatchedQtyText(String(dispatchItem.dispatched_quantity));
      setItemQtyError(null);
      return;
    }
    const nextItem =
      order.items.find((it) => !it.production_job?.is_production_completed) || order.items[0]!;
    toggleItemExpansion(nextItem.line_number);
  };

  return (
    <div className="space-y-4">
      {/* 1. STRUCTURED ORDER HEADER CARD */}
      <Card>
        <CardContent className="p-4 sm:px-5 sm:py-4">
          <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
            <div className="space-y-1.5">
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
                    title="Open current active step"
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

            <div className="grid grid-cols-4 gap-2 sm:gap-3 lg:shrink-0">
              <div className="rounded-[4px] border border-slate-200 bg-slate-50/70 px-3 py-1.5 text-left">
                <p className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">
                  Items
                </p>
                <p className="mt-0.5 font-mono text-sm font-bold text-slate-900 tabular-nums">
                  {order.items.length}
                </p>
              </div>
              <div className="rounded-[4px] border border-slate-200 bg-slate-50/70 px-3 py-1.5 text-left">
                <p className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">
                  Total Qty
                </p>
                <p className="mt-0.5 font-mono text-sm font-bold text-slate-900 tabular-nums">
                  {order.total_ordered_quantity.toLocaleString("en-IN")}
                </p>
              </div>
              <div className="rounded-[4px] border border-slate-200 bg-slate-50/70 px-3 py-1.5 text-left">
                <p className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">
                  Shipped
                </p>
                <p className="mt-0.5 font-mono text-sm font-bold text-emerald-700 tabular-nums">
                  {order.total_dispatched_quantity.toLocaleString("en-IN")}
                </p>
              </div>
              <div className="rounded-[4px] border border-slate-200 bg-slate-50/70 px-3 py-1.5 text-left">
                <p className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">
                  Pending
                </p>
                <p className="mt-0.5 font-mono text-sm font-bold text-slate-900 tabular-nums">
                  {order.total_remaining_quantity.toLocaleString("en-IN")}
                </p>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Continuation or Cancellation Banners */}
      {order.original_order && order.original_order_number ? (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-blue-200 bg-blue-50/70 px-3.5 py-2 text-xs text-slate-800"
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
        <div className="rounded-[6px] border border-red-300 bg-red-50 px-3.5 py-2 text-xs text-red-900">
          <strong>Order Cancelled:</strong> {order.cancel_reason || "Not specified"}
        </div>
      ) : null}

      {/* 2. ORDER ITEMS WORKFLOW TABLE */}
      <OrderItemWorkflowTable
        order={order}
        expandedItemLines={expandedItemLines}
        onToggleItemExpansion={toggleItemExpansion}
        onOpenDispatchModal={(item) => {
          setEditingItem(item);
          setEditDispatchedQtyText(String(item.dispatched_quantity));
          setItemQtyError(null);
        }}
        isCancelled={isCancelled}
      />

      {/* 3. DISPATCH DRAWER */}
      <Drawer
        open={Boolean(editingItem)}
        onOpenChange={(open) => {
          if (!open) setEditingItem(null);
        }}
        title={`Update Dispatched Quantity — ${editingItem?.item_name || ""}`}
        size="sm"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setItemQtyError(null);
            const trimmed = editDispatchedQtyText.trim();
            if (!trimmed) {
              setItemQtyError("Enter a dispatched quantity (0 or greater).");
              return;
            }
            const parsed = Number.parseInt(trimmed, 10);
            if (!Number.isFinite(parsed) || parsed < 0) {
              setItemQtyError("Quantity must be 0 or greater.");
              return;
            }
            if (editingItem && parsed > editingItem.ordered_quantity) {
              setItemQtyError(
                `Dispatched quantity cannot exceed ordered quantity (${editingItem.ordered_quantity}).`,
              );
              return;
            }
            updateItemQtyMutation.mutate(parsed);
          }}
          className="space-y-4"
        >
          <p className="text-xs text-slate-600">
            Total Ordered:{" "}
            <strong className="font-mono">
              {editingItem?.ordered_quantity.toLocaleString("en-IN")} pcs
            </strong>
          </p>

          <FormField
            id="modal-dispatched-qty"
            label="Dispatched Quantity"
            required
            error={itemQtyError || undefined}
          >
            <Input
              id="modal-dispatched-qty"
              type="number"
              min={0}
              max={editingItem?.ordered_quantity || 100000}
              value={editDispatchedQtyText}
              onChange={(e) => {
                setItemQtyError(null);
                setEditDispatchedQtyText(e.target.value);
              }}
            />
          </FormField>

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-3.5">
            <Button
              type="button"
              variant="outline"
              onClick={() => setEditingItem(null)}
              disabled={updateItemQtyMutation.isPending}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={updateItemQtyMutation.isPending}>
              Save Dispatched Quantity
            </Button>
          </div>
        </form>
      </Drawer>
    </div>
  );
}
