import * as React from "react";
import { Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { ORDER_CREATE_FORM_ID, OrderCreateForm } from "@/modules/orders/OrderCreateForm";

export interface CreateOrderDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  preselectedClientId?: string | null;
  preselectedContinueOrderId?: string | null;
}

export function CreateOrderDrawer({
  open,
  onOpenChange,
  preselectedClientId = null,
  preselectedContinueOrderId = null,
}: CreateOrderDrawerProps): React.ReactElement {
  const [footerState, setFooterState] = React.useState({
    cardQty: 0,
    lanyardQty: 0,
    isPending: false,
  });

  const totalUnits = footerState.cardQty + footerState.lanyardQty;

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      title="New Order"
      size="lg"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-[13px] text-slate-600 tabular-nums">
            {totalUnits > 0 ? (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {footerState.cardQty > 0 ? (
                  <span>
                    ID Card:{" "}
                    <strong className="text-slate-900">
                      {footerState.cardQty.toLocaleString("en-IN")}
                    </strong>
                  </span>
                ) : null}
                {footerState.lanyardQty > 0 ? (
                  <span>
                    Lanyard:{" "}
                    <strong className="text-slate-900">
                      {footerState.lanyardQty.toLocaleString("en-IN")}
                    </strong>
                  </span>
                ) : null}
              </div>
            ) : (
              <span className="text-slate-500">Enter quantity for ID Card, Lanyard, or both.</span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={footerState.isPending}
              data-testid="cancel-create-order-btn"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form={ORDER_CREATE_FORM_ID}
              disabled={footerState.isPending}
              data-testid="submit-create-order-btn"
            >
              <Save className="h-4 w-4" />
              {footerState.isPending ? "Saving..." : "Save Order"}
            </Button>
          </div>
        </div>
      }
    >
      {open ? (
        <OrderCreateForm
          preselectedClientId={preselectedClientId}
          preselectedContinueOrderId={preselectedContinueOrderId}
          renderInDrawer
          onFooterStateChange={setFooterState}
          onSuccess={() => {
            onOpenChange(false);
          }}
        />
      ) : null}
    </Drawer>
  );
}
