import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PackageCheck, RotateCcw } from "lucide-react";
import { orderService } from "@/services/orderService";
import { ApiClientError } from "@/services/apiClient";
import { useUiShellStore } from "@/hooks/useToastStore";
import { ConfirmDeleteDialog } from "@/components/shared/ConfirmDeleteDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";

interface OrderDispatchDrawerProps {
  orderId: string | null;
  orderNumber?: string;
  onOpenChange: (open: boolean) => void;
}

export function OrderDispatchDrawer({
  orderId,
  orderNumber,
  onOpenChange,
}: OrderDispatchDrawerProps): React.ReactElement {
  const queryClient = useQueryClient();
  const addToast = useUiShellStore((state) => state.addToast);

  const [sendQtyByItemId, setSendQtyByItemId] = React.useState<Record<string, string>>({});
  const [confirmNilItemId, setConfirmNilItemId] = React.useState<string | null>(null);
  const [undoDispatchItem, setUndoDispatchItem] = React.useState<{
    id: string;
    item_name: string;
    ordered_quantity: number;
    dispatched_quantity: number;
    nil_quantity: number;
  } | null>(null);
  const [undoDispatchError, setUndoDispatchError] = React.useState<string | null>(null);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const { data: order, isLoading } = useQuery({
    queryKey: ["orders", "detail", orderId],
    queryFn: () => orderService.getOrder(orderId!),
    enabled: Boolean(orderId),
  });

  React.useEffect(() => {
    if (!order) return;
    const initial: Record<string, string> = {};
    for (const item of order.items) {
      const canDispatch =
        item.remaining_quantity > 0 && Boolean(item.production_job?.is_ready_for_dispatch);
      initial[item.id] = canDispatch ? String(item.remaining_quantity) : "0";
    }
    setSendQtyByItemId(initial);
    setConfirmNilItemId(null);
    setErrorMsg(null);
  }, [order?.id, order]);

  const readyItems = React.useMemo(
    () =>
      (order?.items || []).filter(
        (it) => it.remaining_quantity > 0 && Boolean(it.production_job?.is_ready_for_dispatch),
      ),
    [order?.items],
  );

  const dispatchMutation = useMutation({
    mutationFn: async (updates: Array<{ itemId: string; newDispatched: number; sentNow: number }>) => {
      for (const u of updates) {
        await orderService.updateOrderItemQuantities(u.itemId, {
          dispatched_quantity: u.newDispatched,
        });
      }
      return updates.reduce((s, u) => s + u.sentNow, 0);
    },
    onSuccess: (totalSentNow) => {
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
      void queryClient.invalidateQueries({ queryKey: ["clients"] });
      void queryClient.invalidateQueries({ queryKey: ["production"] });
      void queryClient.invalidateQueries({ queryKey: ["labourers"] });
      void queryClient.invalidateQueries({ queryKey: ["labour"] });
      const remainingTotal = Math.max(
        0,
        readyItems.reduce((s, it) => s + it.remaining_quantity, 0) - totalSentNow,
      );
      addToast({
        title: `Dispatched ${totalSentNow.toLocaleString("en-IN")} pcs`,
        description:
          remainingTotal === 0
            ? `${order?.order_number || orderNumber} has been dispatched in full.`
            : `${remainingTotal.toLocaleString("en-IN")} pcs remaining in office.`,
        variant: "success",
      });
      onOpenChange(false);
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiClientError ? err.message : "Could not record dispatch.");
    },
  });

  const makeNilMutation = useMutation({
    mutationFn: async (item: { id: string; item_name: string; remaining_quantity: number }) => {
      const updated = await orderService.updateOrderItemQuantities(item.id, {
        make_remaining_nil: true,
      });
      return { updated, clearedQty: item.remaining_quantity, itemName: item.item_name };
    },
    onSuccess: ({ clearedQty, itemName }) => {
      setConfirmNilItemId(null);
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
      void queryClient.invalidateQueries({ queryKey: ["clients"] });
      void queryClient.invalidateQueries({ queryKey: ["production"] });
      void queryClient.invalidateQueries({ queryKey: ["labourers"] });
      void queryClient.invalidateQueries({ queryKey: ["labour"] });
      addToast({
        title: `Made ${clearedQty.toLocaleString("en-IN")} pcs Nil`,
        description: `${itemName} on ${order?.order_number || orderNumber} removed from office remaining stock.`,
        variant: "success",
      });
      if (readyItems.length <= 1) {
        onOpenChange(false);
      }
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiClientError ? err.message : "Could not make remaining stock nil.");
    },
  });

  const undoDispatchMutation = useMutation({
    mutationFn: async (item: { id: string; item_name: string; ordered_quantity: number }) => {
      await orderService.updateOrderItemQuantities(item.id, { undo_dispatch: true });
      return item;
    },
    onSuccess: (item) => {
      setUndoDispatchItem(null);
      setUndoDispatchError(null);
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
      void queryClient.invalidateQueries({ queryKey: ["clients"] });
      void queryClient.invalidateQueries({ queryKey: ["production"] });
      void queryClient.invalidateQueries({ queryKey: ["labourers"] });
      void queryClient.invalidateQueries({ queryKey: ["labour"] });
      addToast({
        title: "Dispatch Undone",
        description: `${item.item_name} restored to Dispatch Ready (${item.ordered_quantity.toLocaleString("en-IN")} pcs in office).`,
        variant: "success",
      });
    },
    onError: (err) => {
      setUndoDispatchError(
        err instanceof ApiClientError ? err.message : "Could not undo dispatch.",
      );
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!order || readyItems.length === 0) return;

    const updates: Array<{ itemId: string; newDispatched: number; sentNow: number }> = [];
    for (const item of readyItems) {
      const raw = (sendQtyByItemId[item.id] ?? "").trim();
      const parsed = raw === "" ? 0 : Number.parseInt(raw, 10);
      if (!Number.isFinite(parsed) || parsed < 0) {
        setErrorMsg(`Enter a valid quantity (0 or more) for ${item.item_name}.`);
        return;
      }
      if (parsed > item.remaining_quantity) {
        setErrorMsg(
          `Cannot dispatch ${parsed} pcs for ${item.item_name} — only ${item.remaining_quantity} pcs in office.`,
        );
        return;
      }
      if (parsed > 0) {
        updates.push({
          itemId: item.id,
          newDispatched: item.dispatched_quantity + parsed,
          sentNow: parsed,
        });
      }
    }

    if (updates.length === 0) {
      setErrorMsg("Enter a quantity greater than 0 to dispatch.");
      return;
    }

    dispatchMutation.mutate(updates);
  };

  const handleSendAll = () => {
    setErrorMsg(null);
    if (!order || readyItems.length === 0) return;
    const updates = readyItems.map((item) => ({
      itemId: item.id,
      newDispatched: item.ordered_quantity,
      sentNow: item.remaining_quantity,
    }));
    dispatchMutation.mutate(updates);
  };

  const totalRemainingInOffice = readyItems.reduce((s, it) => s + it.remaining_quantity, 0);
  const totalSendingNow = readyItems.reduce((s, it) => {
    const parsed = Number.parseInt((sendQtyByItemId[it.id] ?? "0").trim() || "0", 10);
    return s + (Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, it.remaining_quantity) : 0);
  }, 0);
  const totalAfterInOffice = Math.max(0, totalRemainingInOffice - totalSendingNow);

  return (
    <Drawer
      open={Boolean(orderId)}
      onOpenChange={onOpenChange}
      title={`Dispatch ${order?.order_number || orderNumber || "Order"}`}
      description={
        order
          ? `Client: ${order.client_name}${order.audience_type_label ? ` · For: ${order.audience_type_label}` : ""}`
          : undefined
      }
      size="sm"
    >
      {isLoading ? (
        <div className="py-12 text-center">
          <Spinner label="Loading dispatch details..." />
        </div>
      ) : !order ? (
        <p className="text-xs text-red-600">Unable to load order items.</p>
      ) : readyItems.length === 0 ? (
        <div className="space-y-3">
          <div className="rounded-[6px] border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
            No items on this order are currently waiting to dispatch.
          </div>
          {order.items
            .filter((it) => it.dispatched_quantity > 0 || (it.nil_quantity ?? 0) > 0)
            .map((it) => (
              <div
                key={it.id}
                className="flex items-center justify-between gap-2 rounded-[6px] border border-slate-200 bg-white px-3 py-2.5 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900">{it.item_name}</p>
                  <p className="text-[11px] text-slate-500 tabular-nums">
                    Dispatched: {it.dispatched_quantity.toLocaleString("en-IN")}
                    {(it.nil_quantity ?? 0) > 0
                      ? ` · Nil: ${(it.nil_quantity ?? 0).toLocaleString("en-IN")}`
                      : ""}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setUndoDispatchError(null);
                    setUndoDispatchItem({
                      id: it.id,
                      item_name: it.item_name,
                      ordered_quantity: it.ordered_quantity,
                      dispatched_quantity: it.dispatched_quantity,
                      nil_quantity: it.nil_quantity ?? 0,
                    });
                  }}
                  data-testid={`dispatch-drawer-undo-btn-${it.id}`}
                  className="h-7 gap-1 border-amber-300 bg-amber-50 px-2 text-[11px] font-semibold text-amber-800 hover:bg-amber-100"
                >
                  <RotateCcw className="h-3 w-3" />
                  Undo Dispatch
                </Button>
              </div>
            ))}
          <div className="flex justify-end">
            <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
              Close
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          {errorMsg ? (
            <div
              className="rounded-[4px] border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
              role="alert"
            >
              {errorMsg}
            </div>
          ) : null}

          <div className="space-y-3">
            {order.items.map((item) => {
              const isReady =
                item.remaining_quantity > 0 && Boolean(item.production_job?.is_ready_for_dispatch);
              const valStr = sendQtyByItemId[item.id] ?? "0";
              const parsed = Number.parseInt(valStr.trim() || "0", 10);
              const sendNow =
                Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, item.remaining_quantity) : 0;
              const afterLeft = Math.max(0, item.remaining_quantity - sendNow);

              return (
                <div
                  key={item.id}
                  className="space-y-2.5 rounded-[6px] border border-slate-200 bg-slate-50/60 p-3.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-[13px] font-semibold text-slate-900">{item.item_name}</p>
                      <p className="text-[11px] text-slate-500 tabular-nums">
                        Ordered: {item.ordered_quantity.toLocaleString("en-IN")} &middot; Already Gone:{" "}
                        {item.dispatched_quantity.toLocaleString("en-IN")}
                        {(item.nil_quantity ?? 0) > 0
                          ? ` · Nil: ${(item.nil_quantity ?? 0).toLocaleString("en-IN")}`
                          : ""}
                      </p>
                    </div>
                    {isReady ? (
                      <span className="inline-flex items-center rounded-[4px] bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-inset ring-amber-600/20 tabular-nums">
                        {item.remaining_quantity.toLocaleString("en-IN")} in office
                      </span>
                    ) : item.remaining_quantity === 0 ? (
                      <Badge variant="success">Dispatched</Badge>
                    ) : (
                      <Badge variant="neutral">In Production</Badge>
                    )}
                  </div>

                  {isReady ? (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor={`dispatch-send-${item.id}`}
                          className="font-medium text-slate-700"
                        >
                          Quantity to Dispatch
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            setErrorMsg(null);
                            setSendQtyByItemId((prev) => ({
                              ...prev,
                              [item.id]: String(item.remaining_quantity),
                            }));
                          }}
                          className="text-[11px] font-semibold text-blue-600 hover:underline"
                        >
                          Send All ({item.remaining_quantity.toLocaleString("en-IN")})
                        </button>
                      </div>
                      <Input
                        id={`dispatch-send-${item.id}`}
                        type="number"
                        min={0}
                        max={item.remaining_quantity}
                        value={valStr}
                        onChange={(e) => {
                          setErrorMsg(null);
                          setSendQtyByItemId((prev) => ({ ...prev, [item.id]: e.target.value }));
                        }}
                      />
                      <p className="text-[11px] text-slate-500 tabular-nums">
                        Remaining in office after dispatch:{" "}
                        <strong className="text-slate-800">
                          {afterLeft.toLocaleString("en-IN")} pcs
                        </strong>
                      </p>

                      {item.dispatched_quantity > 0 || (item.nil_quantity ?? 0) > 0 ? (
                        <div className="flex justify-end pt-1">
                          <button
                            type="button"
                            disabled={
                              makeNilMutation.isPending ||
                              dispatchMutation.isPending ||
                              undoDispatchMutation.isPending
                            }
                            onClick={() => {
                              setUndoDispatchError(null);
                              setUndoDispatchItem({
                                id: item.id,
                                item_name: item.item_name,
                                ordered_quantity: item.ordered_quantity,
                                dispatched_quantity: item.dispatched_quantity,
                                nil_quantity: item.nil_quantity ?? 0,
                              });
                            }}
                            data-testid={`dispatch-drawer-undo-btn-${item.id}`}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 hover:text-amber-800 hover:underline disabled:opacity-50"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Undo Previous Dispatch ({item.dispatched_quantity.toLocaleString("en-IN")} pcs)
                          </button>
                        </div>
                      ) : null}

                      {item.dispatched_quantity > 0 && item.remaining_quantity > 0 ? (
                        <div className="mt-2 rounded-[4px] border border-slate-200/90 bg-white px-2.5 py-2 transition-all duration-150">
                          {confirmNilItemId === item.id ? (
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-[11px] font-medium text-rose-700">
                                Clear {item.remaining_quantity.toLocaleString("en-IN")} remaining pcs as Nil?
                              </span>
                              <div className="flex items-center gap-1.5">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="h-7 px-2 text-[11px]"
                                  disabled={makeNilMutation.isPending || dispatchMutation.isPending}
                                  onClick={() => setConfirmNilItemId(null)}
                                >
                                  Keep
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="destructive"
                                  className="h-7 px-2.5 text-[11px]"
                                  disabled={makeNilMutation.isPending || dispatchMutation.isPending}
                                  onClick={() => makeNilMutation.mutate(item)}
                                  data-testid={`dispatch-confirm-nil-btn-${item.id}`}
                                >
                                  {makeNilMutation.isPending ? "Clearing..." : "Confirm Nil"}
                                </Button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-[11px] text-slate-500">
                                Remaining {item.remaining_quantity.toLocaleString("en-IN")} pcs not needed?
                              </span>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-7 border-rose-200 px-2.5 text-[11px] font-semibold text-rose-700 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-800"
                                disabled={makeNilMutation.isPending || dispatchMutation.isPending}
                                onClick={() => {
                                  setErrorMsg(null);
                                  setConfirmNilItemId(item.id);
                                }}
                                data-testid={`dispatch-make-nil-btn-${item.id}`}
                              >
                                Make It Nil
                              </Button>
                            </div>
                          )}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>

          <div className="flex items-center justify-between rounded-[6px] border border-slate-200 bg-white px-3 py-2 text-xs tabular-nums">
            <span className="text-slate-600">
              Sending: <strong className="text-slate-900">{totalSendingNow.toLocaleString("en-IN")}</strong>
            </span>
            <span className="text-slate-600">
              Left in Office:{" "}
              <strong className="text-amber-700">{totalAfterInOffice.toLocaleString("en-IN")}</strong>
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleSendAll}
              disabled={dispatchMutation.isPending || makeNilMutation.isPending}
              data-testid="dispatch-drawer-send-all-btn"
            >
              Send All ({totalRemainingInOffice.toLocaleString("en-IN")})
            </Button>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onOpenChange(false)}
                disabled={dispatchMutation.isPending || makeNilMutation.isPending}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={dispatchMutation.isPending || makeNilMutation.isPending}
                data-testid="dispatch-drawer-submit-btn"
              >
                <PackageCheck className="h-3.5 w-3.5" />
                {dispatchMutation.isPending ? "Saving..." : "Dispatched"}
              </Button>
            </div>
          </div>
        </form>
      )}

      <ConfirmDeleteDialog
        open={Boolean(undoDispatchItem)}
        onOpenChange={(open) => {
          if (!open && !undoDispatchMutation.isPending) {
            setUndoDispatchItem(null);
            setUndoDispatchError(null);
          }
        }}
        title="Undo Dispatch & Restore to Office"
        description="Reset dispatched and nil quantities back to 0 so all ordered pieces return to Dispatch Ready in office?"
        targetName={
          undoDispatchItem && order
            ? `${order.order_number} — ${undoDispatchItem.item_name} (${order.client_name})`
            : undoDispatchItem?.item_name
        }
        details={
          undoDispatchItem
            ? [
                {
                  label: "Currently Dispatched",
                  value: `${undoDispatchItem.dispatched_quantity.toLocaleString("en-IN")} pcs`,
                },
                ...(undoDispatchItem.nil_quantity > 0
                  ? [
                      {
                        label: "Currently Nil",
                        value: `${undoDispatchItem.nil_quantity.toLocaleString("en-IN")} pcs`,
                      },
                    ]
                  : []),
                {
                  label: "Restored In Office",
                  value: `${undoDispatchItem.ordered_quantity.toLocaleString("en-IN")} pcs`,
                },
              ]
            : undefined
        }
        warningNote="Restoring dispatch puts all ordered pieces back as Dispatch Ready in office and moves completed orders back to Active Orders."
        requirePin
        icon="undo"
        actionTone="warning"
        confirmLabel="Undo Dispatch"
        pendingLabel="Reverting..."
        isPending={undoDispatchMutation.isPending}
        errorMessage={undoDispatchError}
        onConfirm={() => {
          if (undoDispatchItem) {
            setUndoDispatchError(null);
            undoDispatchMutation.mutate(undoDispatchItem);
          }
        }}
        testId="dispatch-undo-confirm-dialog"
      />
    </Drawer>
  );
}
