import * as React from "react";
import { useSearchParams } from "react-router-dom";
import { OrderCreateForm } from "@/modules/orders/CreateOrderDrawer";

export function OrderCreatePage(): React.ReactElement {
  const [searchParams] = useSearchParams();
  const preselectedClientId = searchParams.get("clientId");
  const preselectedContinueOrderId = searchParams.get("continueOrderId");

  return (
    <div className="space-y-4">
      <OrderCreateForm
        preselectedClientId={preselectedClientId}
        preselectedContinueOrderId={preselectedContinueOrderId}
      />
    </div>
  );
}
