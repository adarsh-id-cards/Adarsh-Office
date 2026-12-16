import * as React from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, HardHat } from "lucide-react";
import { labourService } from "@/services/labourService";
import { orderService } from "@/services/orderService";
import { productionService } from "@/services/productionService";
import { ApiClientError } from "@/services/apiClient";
import { useUiShellStore } from "@/hooks/useToastStore";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";

interface SendToLabourDrawerProps {
  orderId: string | null;
  orderNumber?: string;
  onOpenChange: (open: boolean) => void;
}

export function SendToLabourDrawer({
  orderId,
  orderNumber,
  onOpenChange,
}: SendToLabourDrawerProps): React.ReactElement {
  const queryClient = useQueryClient();
  const addToast = useUiShellStore((state) => state.addToast);

  const [selectedLabourerId, setSelectedLabourerId] = React.useState("");
  const [materialName, setMaterialName] = React.useState("");
  const [materialQty, setMaterialQty] = React.useState("");
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const { data: order, isLoading: isOrderLoading } = useQuery({
    queryKey: ["orders", "detail", orderId],
    queryFn: () => orderService.getOrder(orderId!),
    enabled: Boolean(orderId),
  });

  const { data: labourersData } = useQuery({
    queryKey: ["labourers", "active-for-drawer"],
    queryFn: () => labourService.listLabourers({ is_active: true }),
    enabled: Boolean(orderId),
  });

  const lanyardItem = React.useMemo(
    () => (order?.items || []).find((it) => it.category === "lanyard") || null,
    [order?.items],
  );
  const lanyardJob = lanyardItem?.production_job || null;

  React.useEffect(() => {
    if (!lanyardJob) return;
    setSelectedLabourerId(lanyardJob.making_labourer || "");
    setErrorMsg(null);
  }, [lanyardJob?.id, lanyardJob?.making_labourer]);

  const activeLabourerId = selectedLabourerId || lanyardJob?.making_labourer || "";

  const { data: materialsData } = useQuery({
    queryKey: ["labourers", activeLabourerId, "materials"],
    queryFn: () => labourService.getLabourerMaterials(activeLabourerId),
    enabled: Boolean(orderId && activeLabourerId),
  });

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ["orders"] });
    void queryClient.invalidateQueries({ queryKey: ["production"] });
    void queryClient.invalidateQueries({ queryKey: ["clients"] });
    void queryClient.invalidateQueries({ queryKey: ["labourers"] });
    void queryClient.invalidateQueries({ queryKey: ["labour"] });
  };

  const assignLabourMutation = useMutation({
    mutationFn: (payload: { labourerId: string; complete?: boolean }) =>
      productionService.updateMaking(lanyardJob!.id, {
        making_location: "by_labour",
        making_labourer: payload.labourerId || null,
        making_status: payload.complete ? "completed" : "in_progress",
      }),
    onSuccess: (_data, vars) => {
      setErrorMsg(null);
      invalidateAll();
      addToast({
        title: vars.complete ? "Making Completed" : "Sent to Labour",
        description: vars.complete
          ? "Lanyards marked ready for dispatch."
          : `Assigned ${order?.order_number || orderNumber} lanyards to labour.`,
        variant: "success",
      });
      if (vars.complete) {
        onOpenChange(false);
      }
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiClientError ? err.message : "Could not update labour assignment.");
    },
  });

  const materialMutation = useMutation({
    mutationFn: (payload: {
      material_name: string;
      unit?: string;
      quantity: number;
      transaction_type: "given" | "returned";
    }) =>
      labourService.recordLabourerMaterial(activeLabourerId, {
        material_name: payload.material_name,
        unit: payload.unit || "pcs",
        quantity: payload.quantity,
        transaction_type: payload.transaction_type,
        production_job: lanyardJob?.id || null,
      }),
    onSuccess: (res) => {
      setErrorMsg(null);
      setMaterialName("");
      setMaterialQty("");
      void queryClient.invalidateQueries({ queryKey: ["labourers", activeLabourerId, "materials"] });
      invalidateAll();
      addToast({
        title:
          res.transaction.transaction_type === "returned"
            ? "Material Got Back Recorded"
            : "Material Given Recorded",
        description: `${res.transaction.quantity} ${res.transaction.unit} of ${res.transaction.material_name}`,
        variant: "success",
      });
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiClientError ? err.message : "Could not record material entry.");
    },
  });

  const isPrintingDone = lanyardJob?.printing_status === "completed";
  const isMakingDone = Boolean(lanyardJob?.is_production_completed);
  const canAssign = Boolean(lanyardJob && isPrintingDone && !isMakingDone);

  return (
    <Drawer
      open={Boolean(orderId)}
      onOpenChange={onOpenChange}
      title={`Send To Labour — ${order?.order_number || orderNumber || "Order"}`}
      description={order ? `Client: ${order.client_name}` : undefined}
      size="md"
    >
      {isOrderLoading ? (
        <div className="py-12 text-center">
          <Spinner label="Loading lanyard details..." />
        </div>
      ) : !order || !lanyardItem || !lanyardJob ? (
        <div className="rounded-[6px] border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
          No lanyard item found on this order.
        </div>
      ) : (
        <div className="space-y-4">
          {errorMsg ? (
            <div
              className="rounded-[4px] border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
              role="alert"
            >
              {errorMsg}
            </div>
          ) : null}

          {/* Lanyard Summary */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-slate-200 bg-slate-50/70 p-3 text-xs">
            <div>
              <p className="text-[13px] font-semibold text-slate-900">{lanyardItem.item_name}</p>
              <p className="text-slate-600 tabular-nums">
                Ordered: <strong>{lanyardItem.ordered_quantity.toLocaleString("en-IN")} pcs</strong>
                {lanyardItem.lanyard_size_option_detail?.name
                  ? ` · ${lanyardItem.lanyard_size_option_detail.name}`
                  : ""}
              </p>
            </div>
            <Badge variant={isMakingDone ? "success" : isPrintingDone ? "info" : "neutral"}>
              {isMakingDone
                ? "Making Done"
                : isPrintingDone
                  ? lanyardJob.making_labourer_name
                    ? `With ${lanyardJob.making_labourer_name}`
                    : "In Making"
                  : `Printing: ${lanyardJob.printing_status_label}`}
            </Badge>
          </div>

          {!isPrintingDone ? (
            <div className="rounded-[6px] border border-dashed border-slate-300 bg-slate-50 p-3 text-xs text-slate-600">
              Printing must be completed before sending lanyards to labour.
            </div>
          ) : null}

          {/* Assign Labourer */}
          <div className="space-y-2.5 rounded-[6px] border border-slate-200 bg-white p-3.5">
            <div className="flex items-center justify-between">
              <label htmlFor="send-labour-select" className="text-xs font-semibold text-slate-800">
                Select Labourer
              </label>
              <Link
                to="/labour"
                onClick={() => onOpenChange(false)}
                className="text-[11px] font-medium text-blue-700 hover:underline"
              >
                Labour Directory
              </Link>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="min-w-0 flex-1">
                <Select
                  id="send-labour-select"
                  value={selectedLabourerId}
                  disabled={!canAssign || assignLabourMutation.isPending}
                  onChange={(e) => setSelectedLabourerId(e.target.value)}
                >
                  <option value="">Choose labourer...</option>
                  {(labourersData?.results || []).map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                      {l.contact_number ? ` (${l.contact_number})` : ""} —{" "}
                      {l.active_jobs_count > 0 ? `${l.active_jobs_count} active` : "Free"}
                    </option>
                  ))}
                </Select>
              </div>
              <Button
                type="button"
                size="sm"
                disabled={!canAssign || !selectedLabourerId || assignLabourMutation.isPending}
                onClick={() => assignLabourMutation.mutate({ labourerId: selectedLabourerId })}
                data-testid="confirm-send-to-labour-btn"
              >
                <HardHat className="h-3.5 w-3.5" />
                Send To Labour
              </Button>
            </div>
          </div>

          {/* Materials to Give & Got Back */}
          {activeLabourerId ? (
            <div
              className="space-y-2.5 rounded-[6px] border border-amber-200 bg-amber-50/35 p-3.5"
              data-testid="send-labour-materials-panel"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-800">
                  Materials to Give & Got Back
                </span>
                <span className="text-[11px] text-slate-500">Track issued & returned items</span>
              </div>

              {materialsData?.balances?.length ? (
                <div className="overflow-x-auto rounded-[5px] border border-slate-200 bg-white">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="px-2.5 py-2">Material</th>
                        <th className="px-2 py-2 text-right">Needed</th>
                        <th className="px-2 py-2 text-right">Given</th>
                        <th className="px-2 py-2 text-right">Got Back</th>
                        <th className="px-2 py-2 text-right">With Labour</th>
                        <th className="px-2.5 py-2 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {materialsData.balances.map((bal) => (
                        <tr key={bal.key}>
                          <td className="px-2.5 py-2 font-medium text-slate-900">{bal.name}</td>
                          <td className="px-2 py-2 text-right font-mono text-slate-700 tabular-nums">
                            {bal.required_quantity.toLocaleString("en-IN")} {bal.unit}
                          </td>
                          <td className="px-2 py-2 text-right font-mono text-blue-700 tabular-nums">
                            {bal.total_given_quantity.toLocaleString("en-IN")}
                          </td>
                          <td className="px-2 py-2 text-right font-mono text-emerald-700 tabular-nums">
                            {bal.total_returned_quantity.toLocaleString("en-IN")}
                          </td>
                          <td className="px-2 py-2 text-right font-mono font-semibold text-slate-900 tabular-nums">
                            {bal.on_hand_quantity.toLocaleString("en-IN")}
                          </td>
                          <td className="px-2.5 py-2 text-right">
                            <div className="inline-flex items-center gap-1">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-7 px-2 text-[11px]"
                                disabled={materialMutation.isPending}
                                onClick={() =>
                                  materialMutation.mutate({
                                    material_name: bal.name,
                                    unit: bal.unit,
                                    quantity:
                                      bal.more_to_give_quantity > 0
                                        ? bal.more_to_give_quantity
                                        : Math.max(1, lanyardItem.ordered_quantity),
                                    transaction_type: "given",
                                  })
                                }
                              >
                                + Give
                              </Button>
                              {bal.on_hand_quantity > 0 ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="h-7 px-2 text-[11px]"
                                  disabled={materialMutation.isPending}
                                  onClick={() =>
                                    materialMutation.mutate({
                                      material_name: bal.name,
                                      unit: bal.unit,
                                      quantity: bal.on_hand_quantity,
                                      transaction_type: "returned",
                                    })
                                  }
                                >
                                  Got Back
                                </Button>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-xs text-slate-600">
                  No materials recorded yet for this labourer. Issue or record returned materials below.
                </p>
              )}

              <div className="grid gap-2 rounded-[5px] border border-slate-200 bg-white p-2.5 sm:grid-cols-[1fr_90px_auto_auto]">
                <Input
                  value={materialName}
                  onChange={(e) => {
                    setErrorMsg(null);
                    setMaterialName(e.target.value);
                  }}
                  placeholder="Material (e.g. Dog Hook, Holder)"
                />
                <Input
                  type="number"
                  min={1}
                  value={materialQty}
                  onChange={(e) => {
                    setErrorMsg(null);
                    setMaterialQty(e.target.value);
                  }}
                  placeholder="Qty"
                />
                <Button
                  type="button"
                  size="sm"
                  disabled={materialMutation.isPending}
                  onClick={() => {
                    const name = materialName.trim();
                    const qty = parseInt(materialQty.trim(), 10);
                    if (!name || !Number.isFinite(qty) || qty <= 0) {
                      setErrorMsg("Enter material name and quantity (> 0).");
                      return;
                    }
                    materialMutation.mutate({
                      material_name: name,
                      unit: "pcs",
                      quantity: qty,
                      transaction_type: "given",
                    });
                  }}
                >
                  Give
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={materialMutation.isPending}
                  onClick={() => {
                    const name = materialName.trim();
                    const qty = parseInt(materialQty.trim(), 10);
                    if (!name || !Number.isFinite(qty) || qty <= 0) {
                      setErrorMsg("Enter material name and quantity (> 0).");
                      return;
                    }
                    materialMutation.mutate({
                      material_name: name,
                      unit: "pcs",
                      quantity: qty,
                      transaction_type: "returned",
                    });
                  }}
                >
                  Got Back
                </Button>
              </div>
            </div>
          ) : null}

          {canAssign && activeLabourerId ? (
            <div className="flex justify-end border-t border-slate-100 pt-3">
              <Button
                type="button"
                size="sm"
                disabled={assignLabourMutation.isPending}
                onClick={() =>
                  assignLabourMutation.mutate({ labourerId: activeLabourerId, complete: true })
                }
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Mark Making Done (Ready for Dispatch)
              </Button>
            </div>
          ) : null}
        </div>
      )}
    </Drawer>
  );
}
