import * as React from "react";
import { useSearchParams } from "react-router-dom";
import { OrderCreateForm } from "@/modules/orders/OrderCreateForm";

export function OrderCreatePage(): React.ReactElement {
  const [searchParams] = useSearchParams();
  const preselectedClientId = searchParams.get("clientId");

  return (
    <div className="space-y-4">
      <OrderCreateForm preselectedClientId={preselectedClientId} />
    </div>
  );
}
