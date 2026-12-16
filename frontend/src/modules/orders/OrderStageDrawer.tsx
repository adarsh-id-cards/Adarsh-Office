import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { CreditCard, Tag } from "lucide-react";
import { orderService } from "@/services/orderService";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { OrderItemProductionPanel } from "@/modules/production/OrderItemProductionPanel";

interface OrderStageDrawerProps {
  orderId: string | null;
  orderNumber?: string;
  onOpenChange: (open: boolean) => void;
}

export function OrderStageDrawer({
  orderId,
  orderNumber,
  onOpenChange,
}: OrderStageDrawerProps): React.ReactElement {
  const [selectedItemId, setSelectedItemId] = React.useState<string | null>(null);

  const { data: order, isLoading } = useQuery({
    queryKey: ["orders", "detail", orderId],
    queryFn: () => orderService.getOrder(orderId!),
    enabled: Boolean(orderId),
  });

  React.useEffect(() => {
    if (!order?.items?.length) return;
    setSelectedItemId((prev) => {
      if (prev && order.items.some((i) => i.id === prev)) return prev;
      return order.items[0]!.id;
    });
  }, [order?.id, order?.items]);

  const activeItem =
    order?.items.find((it) => it.id === selectedItemId) || order?.items[0] || null;

  return (
    <Drawer
      open={Boolean(orderId)}
      onOpenChange={onOpenChange}
      title={`${order?.order_number || orderNumber || "Order"} — Stages`}
      description={order ? `Client: ${order.client_name} · ${order.stage_label || order.status_label}` : undefined}
      size="xl"
      footer={
        <div className="flex justify-end">
          <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
        </div>
      }
    >
      {isLoading ? (
        <div className="py-12 text-center">
          <Spinner label="Loading order workflow..." />
        </div>
      ) : !order ? (
        <p className="text-xs text-red-600">Unable to load order.</p>
      ) : (
        <div className="space-y-4">
          {order.items.length > 1 ? (
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
              {order.items.map((item) => {
                const isSelected = activeItem?.id === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedItemId(item.id)}
                    className={cn(
                      "flex items-center gap-2 rounded-[5px] border px-3 py-1.5 text-xs transition-colors",
                      isSelected
                        ? "border-blue-500 bg-blue-50/70 font-semibold text-blue-950"
                        : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50",
                    )}
                  >
                    {item.category === "id_card" ? (
                      <CreditCard className="h-3.5 w-3.5 text-blue-600" />
                    ) : (
                      <Tag className="h-3.5 w-3.5 text-violet-600" />
                    )}
                    <span>
                      {item.line_number}. {item.item_name} (
                      {item.ordered_quantity.toLocaleString("en-IN")})
                    </span>
                    <Badge variant={item.production_job?.is_ready_for_dispatch ? "success" : "neutral"}>
                      {item.production_job?.is_ready_for_dispatch ? "Ready" : item.status_label}
                    </Badge>
                  </button>
                );
              })}
            </div>
          ) : null}

          {activeItem?.production_job ? (
            <OrderItemProductionPanel jobId={activeItem.production_job.id} />
          ) : (
            <div className="rounded-[6px] border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
              Production tracking is not initialized for this item yet.
            </div>
          )}
        </div>
      )}
    </Drawer>
  );
}
