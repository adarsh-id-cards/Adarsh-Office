import * as React from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  ChevronDown,
  HardHat,
  History,
  Plus,
  Trash2,
  Users,
} from "lucide-react";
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
import { cn } from "@/lib/utils";
import type { OrderItemRecord } from "@/types/orders";

interface SendToLabourDrawerProps {
  orderId: string | null;
  orderNumber?: string;
  onOpenChange: (open: boolean) => void;
}

interface SplitRowDraft {
  localId: string;
  labourerId: string;
  quantityText: string;
}

interface ExpectedMaterialTemplate {
  key: string;
  name: string;
  matchPrefix: string;
  altMatchNames?: string[];
  unit: string;
}

function formatShortDateTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(dt);
}

function buildExpectedFittingTemplates(
  lanyardItem: OrderItemRecord,
  idCardItem: OrderItemRecord | null,
): ExpectedMaterialTemplate[] {
  const sizeName = lanyardItem.lanyard_size_option_detail?.name?.trim() || "";
  const hookName = lanyardItem.hook_option_detail?.name?.trim() || "";
  const holderName =
    lanyardItem.holder_option_detail?.name?.trim() ||
    (idCardItem?.holder_requirement !== "not_required"
      ? idCardItem?.holder_option_detail?.name?.trim() || ""
      : "");

  const templates: ExpectedMaterialTemplate[] = [
    {
      key: "printed_lanyards",
      name: sizeName ? `Printed Lanyards (${sizeName})` : "Printed Lanyards",
      matchPrefix: "printed lanyards",
      unit: "pcs",
    },
    {
      key: "jointer",
      name: sizeName ? `Jointer (${sizeName})` : "Jointer",
      matchPrefix: "jointer",
      unit: "pcs",
    },
  ];

  if (lanyardItem.hook_requirement !== "not_required") {
    templates.push({
      key: "hook",
      name: hookName ? `Hook (${hookName})` : "Hook",
      matchPrefix: "hook",
      altMatchNames: hookName ? [hookName.toLowerCase()] : [],
      unit: "pcs",
    });
  }

  if (
    holderName ||
    lanyardItem.holder_requirement === "required" ||
    idCardItem?.holder_requirement === "required"
  ) {
    templates.push({
      key: "holder",
      name: holderName ? `Holder (${holderName})` : "Holder",
      matchPrefix: "holder",
      altMatchNames: holderName ? [holderName.toLowerCase()] : [],
      unit: "pcs",
    });
  }

  return templates;
}

interface LabourerDropdownCardProps {
  labourerId: string;
  labourerName: string;
  assignedQty: number;
  jobId: string;
  templates: ExpectedMaterialTemplate[];
  isExpanded: boolean;
  onToggleExpand: () => void;
  onError: (msg: string | null) => void;
  onInvalidate: () => void;
}

function LabourerDropdownCard({
  labourerId,
  labourerName,
  assignedQty,
  jobId,
  templates,
  isExpanded,
  onToggleExpand,
  onError,
  onInvalidate,
}: LabourerDropdownCardProps): React.ReactElement {
  const queryClient = useQueryClient();
  const addToast = useUiShellStore((state) => state.addToast);
  const [giveQtyMap, setGiveQtyMap] = React.useState<Record<string, string>>({});
  const [customName, setCustomName] = React.useState("");
  const [customQty, setCustomQty] = React.useState("");
  const [showHistory, setShowHistory] = React.useState(true);

  const { data: materialsData, isLoading } = useQuery({
    queryKey: ["labourers", labourerId, "materials"],
    queryFn: () => labourService.getLabourerMaterials(labourerId),
    enabled: Boolean(labourerId),
  });

  React.useEffect(() => {
    setGiveQtyMap({});
  }, [labourerId, assignedQty]);

  const materialMutation = useMutation({
    mutationFn: (payload: {
      material_name: string;
      unit?: string;
      quantity: number;
      transaction_type: "given" | "returned";
    }) =>
      labourService.recordLabourerMaterial(labourerId, {
        material_name: payload.material_name,
        unit: payload.unit || "pcs",
        quantity: payload.quantity,
        transaction_type: payload.transaction_type,
        production_job: jobId,
      }),
    onSuccess: (res) => {
      onError(null);
      setCustomName("");
      setCustomQty("");
      setGiveQtyMap({});
      void queryClient.invalidateQueries({ queryKey: ["labourers", labourerId, "materials"] });
      onInvalidate();
      addToast({
        title:
          res.transaction.transaction_type === "returned"
            ? "Got Back Recorded"
            : "Material Given",
        description: `${labourerName}: ${res.transaction.quantity} ${res.transaction.unit} ${res.transaction.material_name}`,
        variant: "success",
      });
    },
    onError: (err) => {
      onError(err instanceof ApiClientError ? err.message : "Could not record material entry.");
    },
  });

  const fittingRows = React.useMemo(() => {
    const balances = materialsData?.balances || [];
    const matchedKeys = new Set<string>();

    const rows = templates.map((tpl) => {
      const bal = balances.find((b) => {
        const lower = b.name.trim().toLowerCase();
        return (
          lower === tpl.name.trim().toLowerCase() ||
          lower.startsWith(tpl.matchPrefix) ||
          (tpl.altMatchNames || []).some((alt) => Boolean(alt) && lower === alt)
        );
      });
      if (bal) matchedKeys.add(bal.key);
      const withLabour = bal?.on_hand_quantity ?? 0;
      const needed = Math.max(0, assignedQty);
      const needToGiveNow = Math.max(0, needed - withLabour);
      return {
        key: bal?.key || tpl.key,
        name: bal?.name || tpl.name,
        unit: bal?.unit || tpl.unit,
        needed,
        withLabour,
        needToGiveNow,
        isSufficient: withLabour >= needed && needed > 0,
      };
    });

    for (const bal of balances) {
      if (matchedKeys.has(bal.key)) continue;
      if (bal.required_quantity <= 0 && bal.on_hand_quantity <= 0) continue;
      const needToGiveNow = Math.max(0, bal.required_quantity - bal.on_hand_quantity);
      rows.push({
        key: bal.key,
        name: bal.name,
        unit: bal.unit,
        needed: bal.required_quantity,
        withLabour: bal.on_hand_quantity,
        needToGiveNow,
        isSufficient: bal.on_hand_quantity >= bal.required_quantity,
      });
    }
    return rows;
  }, [templates, materialsData?.balances, assignedQty]);

  const anyDeficit = fittingRows.some((r) => r.needToGiveNow > 0);
  const transactions = materialsData?.transactions || [];

  return (
    <div
      className="rounded-[6px] border border-slate-200 bg-white overflow-hidden"
      data-testid={`labourer-accordion-${labourerId}`}
    >
      <button
        type="button"
        onClick={onToggleExpand}
        aria-expanded={isExpanded}
        data-testid={`labourer-accordion-toggle-${labourerId}`}
        className="flex w-full items-center justify-between gap-2 bg-slate-50/80 px-3.5 py-2.5 text-left transition-colors hover:bg-slate-100/70 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600"
      >
        <div className="flex min-w-0 items-center gap-2">
          <HardHat className="h-3.5 w-3.5 shrink-0 text-amber-600" />
          <span className="truncate text-xs font-semibold text-slate-900">{labourerName}</span>
          <Badge variant="neutral" className="tabular-nums">
            {assignedQty.toLocaleString("en-IN")} pcs
          </Badge>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {!isLoading ? (
            anyDeficit ? (
              <Badge variant="warning">Items Needed</Badge>
            ) : (
              <Badge variant="success">Sufficient</Badge>
            )
          ) : null}
          <ChevronDown
            className={cn(
              "h-4 w-4 text-slate-500 transition-transform duration-150",
              isExpanded && "rotate-180",
            )}
          />
        </div>
      </button>

      {isExpanded ? (
        <div className="space-y-3 border-t border-slate-200 p-3">
          {isLoading ? (
            <div className="py-4 text-center">
              <Spinner label={`Loading ${labourerName}'s records...`} />
            </div>
          ) : (
            <>
              {/* Fitting materials comparison table */}
              <div>
                <div className="mb-1.5 flex items-center justify-between text-[11px] text-slate-500">
                  <span className="font-semibold text-slate-700">
                    Materials Check for {assignedQty.toLocaleString("en-IN")} pcs
                  </span>
                  <span>Edit Give Now for packs / leftovers</span>
                </div>
                <div className="overflow-x-auto rounded-[5px] border border-slate-200">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="px-2.5 py-2">Item</th>
                        <th className="px-2 py-2 text-right">Needs</th>
                        <th className="px-2 py-2 text-right">Has Now</th>
                        <th className="px-2 py-2 text-center">Status</th>
                        <th className="px-2 py-2 text-right">Give Now</th>
                        <th className="px-2.5 py-2 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {fittingRows.map((row) => {
                        const rawVal = giveQtyMap[row.key] ?? String(row.needToGiveNow);
                        const parsedQty = parseInt(rawVal.trim(), 10);
                        const canGive = Number.isFinite(parsedQty) && parsedQty > 0;
                        return (
                          <tr key={row.key}>
                            <td className="px-2.5 py-2 font-medium text-slate-900">{row.name}</td>
                            <td className="px-2 py-2 text-right font-mono text-slate-700 tabular-nums">
                              {row.needed.toLocaleString("en-IN")}
                            </td>
                            <td className="px-2 py-2 text-right font-mono tabular-nums">
                              {row.withLabour > 0 ? (
                                <span className="font-semibold text-blue-700">
                                  {row.withLabour.toLocaleString("en-IN")}
                                </span>
                              ) : (
                                <span className="text-slate-400">0</span>
                              )}
                            </td>
                            <td className="px-2 py-2 text-center whitespace-nowrap">
                              {row.isSufficient ? (
                                <Badge variant="success">Sufficient</Badge>
                              ) : (
                                <Badge variant="warning">
                                  Need {row.needToGiveNow.toLocaleString("en-IN")}
                                </Badge>
                              )}
                            </td>
                            <td className="px-2 py-2 text-right">
                              <Input
                                type="number"
                                min={0}
                                value={rawVal}
                                onChange={(e) =>
                                  setGiveQtyMap((prev) => ({
                                    ...prev,
                                    [row.key]: e.target.value,
                                  }))
                                }
                                className="ml-auto h-7 w-16 text-right font-mono text-xs tabular-nums"
                                aria-label={`Give quantity for ${row.name}`}
                              />
                            </td>
                            <td className="px-2.5 py-2 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant={row.needToGiveNow > 0 ? "default" : "outline"}
                                  className="h-7 px-2 text-[11px]"
                                  disabled={materialMutation.isPending || !canGive}
                                  onClick={() =>
                                    materialMutation.mutate({
                                      material_name: row.name,
                                      unit: row.unit,
                                      quantity: parsedQty,
                                      transaction_type: "given",
                                    })
                                  }
                                >
                                  Give
                                </Button>
                                {row.withLabour > 0 ? (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="h-7 px-2 text-[11px]"
                                    disabled={materialMutation.isPending}
                                    onClick={() =>
                                      materialMutation.mutate({
                                        material_name: row.name,
                                        unit: row.unit,
                                        quantity: row.withLabour,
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
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Previously Given / Returned Ledger Table */}
              <div className="rounded-[5px] border border-slate-200 bg-slate-50/60">
                <button
                  type="button"
                  onClick={() => setShowHistory((prev) => !prev)}
                  className="flex w-full items-center justify-between px-2.5 py-1.5 text-left text-[11px] font-semibold text-slate-700 hover:bg-slate-100/70"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <History className="h-3.5 w-3.5 text-slate-500" />
                    Items Given &amp; When ({transactions.length})
                  </span>
                  <ChevronDown
                    className={cn(
                      "h-3.5 w-3.5 text-slate-400 transition-transform",
                      showHistory && "rotate-180",
                    )}
                  />
                </button>
                {showHistory ? (
                  transactions.length === 0 ? (
                    <p className="border-t border-slate-200 px-2.5 py-2 text-[11px] text-slate-500">
                      No previous items given or returned yet for {labourerName}.
                    </p>
                  ) : (
                    <div className="max-h-36 overflow-y-auto border-t border-slate-200 bg-white">
                      <table className="w-full text-left text-[11px]">
                        <thead className="border-b border-slate-100 bg-slate-50 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                          <tr>
                            <th className="px-2.5 py-1.5">When</th>
                            <th className="px-2 py-1.5">Item</th>
                            <th className="px-2 py-1.5">Type</th>
                            <th className="px-2 py-1.5 text-right">Qty</th>
                            <th className="px-2.5 py-1.5 text-right">Order</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {transactions.slice(0, 12).map((tx) => (
                            <tr key={tx.id}>
                              <td className="px-2.5 py-1.5 text-slate-500 whitespace-nowrap tabular-nums">
                                {formatShortDateTime(tx.recorded_at)}
                              </td>
                              <td className="px-2 py-1.5 font-medium text-slate-800">
                                {tx.material_name}
                              </td>
                              <td className="px-2 py-1.5">
                                <Badge
                                  variant={
                                    tx.transaction_type === "given"
                                      ? "info"
                                      : tx.transaction_type === "returned"
                                        ? "success"
                                        : "neutral"
                                  }
                                >
                                  {tx.transaction_type_label || tx.transaction_type}
                                </Badge>
                              </td>
                              <td className="px-2 py-1.5 text-right font-mono text-slate-800 tabular-nums">
                                {tx.quantity.toLocaleString("en-IN")} {tx.unit}
                              </td>
                              <td className="px-2.5 py-1.5 text-right font-mono text-slate-500">
                                {tx.order_number || "—"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )
                ) : null}
              </div>

              {/* Extra / Custom material entry */}
              <div className="grid gap-1.5 rounded-[5px] border border-slate-200 bg-slate-50/40 p-2 sm:grid-cols-[1fr_76px_auto_auto]">
                <Input
                  value={customName}
                  onChange={(e) => {
                    onError(null);
                    setCustomName(e.target.value);
                  }}
                  placeholder="Other item name..."
                  className="h-8 bg-white text-xs"
                />
                <Input
                  type="number"
                  min={1}
                  value={customQty}
                  onChange={(e) => {
                    onError(null);
                    setCustomQty(e.target.value);
                  }}
                  placeholder="Qty"
                  className="h-8 bg-white text-xs"
                />
                <Button
                  type="button"
                  size="sm"
                  className="h-8"
                  disabled={materialMutation.isPending}
                  onClick={() => {
                    const name = customName.trim();
                    const qty = parseInt(customQty.trim(), 10);
                    if (!name || !Number.isFinite(qty) || qty <= 0) {
                      onError("Enter item name and quantity.");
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
                  className="h-8"
                  disabled={materialMutation.isPending}
                  onClick={() => {
                    const name = customName.trim();
                    const qty = parseInt(customQty.trim(), 10);
                    if (!name || !Number.isFinite(qty) || qty <= 0) {
                      onError("Enter item name and quantity.");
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
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}

export function SendToLabourDrawer({
  orderId,
  orderNumber,
  onOpenChange,
}: SendToLabourDrawerProps): React.ReactElement {
  const queryClient = useQueryClient();
  const addToast = useUiShellStore((state) => state.addToast);

  const [assignMode, setAssignMode] = React.useState<"single" | "split">("single");
  const [singleLabourerId, setSingleLabourerId] = React.useState("");
  const [splitRows, setSplitRows] = React.useState<SplitRowDraft[]>([]);
  const [expandedMap, setExpandedMap] = React.useState<Record<string, boolean>>({});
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
  const idCardItem = React.useMemo(
    () => (order?.items || []).find((it) => it.category === "id_card") || null,
    [order?.items],
  );
  const lanyardJob = lanyardItem?.production_job || null;
  const orderedQty = Math.max(0, lanyardItem?.ordered_quantity || 0);
  const activeLabourers = labourersData?.results || [];

  const labourerNameById = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const l of activeLabourers) {
      map.set(l.id, l.name);
    }
    for (const asg of lanyardJob?.making_assignments || []) {
      if (asg.labourer && asg.labourer_name) {
        map.set(asg.labourer, asg.labourer_name);
      }
    }
    return map;
  }, [activeLabourers, lanyardJob?.making_assignments]);

  // Initialize Single vs Split state from saved job assignments
  React.useEffect(() => {
    if (!lanyardJob || !lanyardItem) return;
    setErrorMsg(null);
    const labourAssignments = (lanyardJob.making_assignments || []).filter(
      (a) => a.location === "by_labour" && Boolean(a.labourer),
    );
    if (labourAssignments.length > 1) {
      setAssignMode("split");
      setSplitRows(
        labourAssignments.map((a, idx) => ({
          localId: `${a.id || idx}`,
          labourerId: a.labourer || "",
          quantityText: String(a.quantity),
        })),
      );
      const firstId = labourAssignments[0]?.labourer;
      if (firstId) setExpandedMap({ [firstId]: true });
    } else {
      const existingSingle =
        lanyardJob.making_labourer || labourAssignments[0]?.labourer || "";
      setAssignMode("single");
      setSingleLabourerId(existingSingle);
      const half = Math.floor(orderedQty / 2);
      setSplitRows([
        {
          localId: "row-1",
          labourerId: existingSingle,
          quantityText: existingSingle ? String(half) : String(orderedQty),
        },
        {
          localId: "row-2",
          labourerId: "",
          quantityText: existingSingle ? String(orderedQty - half) : "0",
        },
      ]);
      if (existingSingle) setExpandedMap({ [existingSingle]: true });
    }
  }, [
    lanyardJob?.id,
    lanyardJob?.making_labourer,
    lanyardJob?.making_assignments?.length,
    lanyardItem?.id,
    orderedQty,
  ]);

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ["orders"] });
    void queryClient.invalidateQueries({ queryKey: ["production"] });
    void queryClient.invalidateQueries({ queryKey: ["clients"] });
    void queryClient.invalidateQueries({ queryKey: ["labourers"] });
    void queryClient.invalidateQueries({ queryKey: ["labour"] });
  };

  const saveSplitMutation = useMutation({
    mutationFn: (
      assignments: Array<{
        location: "by_labour";
        labourer: string;
        quantity: number;
        status: "in_progress";
      }>,
    ) => productionService.setMakingAssignments(lanyardJob!.id, assignments),
    onSuccess: (_data, vars) => {
      setErrorMsg(null);
      invalidateAll();
      addToast({
        title: vars.length > 1 ? "Split Assignment Saved" : "Sent to Labour",
        description:
          vars.length > 1
            ? `Split across ${vars.length} labourers cleanly.`
            : `Assigned ${order?.order_number || orderNumber} lanyards to labour.`,
        variant: "success",
      });
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiClientError ? err.message : "Could not save labour assignment.");
    },
  });

  const completeFittingMutation = useMutation({
    mutationFn: () =>
      productionService.updateMaking(lanyardJob!.id, {
        making_location: "by_labour",
        making_status: "completed",
      }),
    onSuccess: () => {
      setErrorMsg(null);
      invalidateAll();
      addToast({
        title: "Fitting Completed",
        description: `${order?.order_number || orderNumber} lanyards marked Ready to Dispatch.`,
        variant: "success",
      });
      onOpenChange(false);
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiClientError ? err.message : "Could not complete fitting.");
    },
  });

  const isPrintingDone = lanyardJob?.printing_status === "completed";
  const isMakingDone = Boolean(lanyardJob?.is_production_completed);
  const canAssign = Boolean(lanyardJob && isPrintingDone && !isMakingDone);

  const templates = React.useMemo(
    () => (lanyardItem ? buildExpectedFittingTemplates(lanyardItem, idCardItem) : []),
    [lanyardItem, idCardItem],
  );

  const totalSplitAssigned = splitRows.reduce((sum, r) => {
    const q = parseInt(r.quantityText.trim(), 10);
    return sum + (Number.isFinite(q) && q > 0 ? q : 0);
  }, 0);

  const splitDuplicateExists = React.useMemo(() => {
    const seen = new Set<string>();
    for (const r of splitRows) {
      if (!r.labourerId) continue;
      if (seen.has(r.labourerId)) return true;
      seen.add(r.labourerId);
    }
    return false;
  }, [splitRows]);

  // Compute active list of labourer accordion cards
  const accordionLabourers = React.useMemo(() => {
    if (assignMode === "single") {
      if (!singleLabourerId) return [];
      return [
        {
          labourerId: singleLabourerId,
          name: labourerNameById.get(singleLabourerId) || "Labourer",
          assignedQty: orderedQty,
        },
      ];
    }
    const merged = new Map<string, number>();
    for (const r of splitRows) {
      if (!r.labourerId) continue;
      const q = parseInt(r.quantityText.trim(), 10);
      merged.set(r.labourerId, (merged.get(r.labourerId) || 0) + (Number.isFinite(q) && q > 0 ? q : 0));
    }
    return Array.from(merged.entries()).map(([labourerId, assignedQty]) => ({
      labourerId,
      name: labourerNameById.get(labourerId) || "Labourer",
      assignedQty,
    }));
  }, [assignMode, singleLabourerId, splitRows, labourerNameById, orderedQty]);

  const handleSaveSingle = () => {
    if (!singleLabourerId) {
      setErrorMsg("Select a labourer first.");
      return;
    }
    saveSplitMutation.mutate([
      {
        location: "by_labour",
        labourer: singleLabourerId,
        quantity: Math.max(1, orderedQty),
        status: "in_progress",
      },
    ]);
  };

  const handleSaveSplit = () => {
    const valid = splitRows
      .filter((r) => Boolean(r.labourerId))
      .map((r) => ({
        location: "by_labour" as const,
        labourer: r.labourerId,
        quantity: parseInt(r.quantityText.trim(), 10) || 0,
        status: "in_progress" as const,
      }));
    if (valid.length === 0) {
      setErrorMsg("Select at least one labourer for fitting.");
      return;
    }
    if (splitDuplicateExists) {
      setErrorMsg("Choose a different labourer on each split row.");
      return;
    }
    if (valid.some((v) => v.quantity <= 0)) {
      setErrorMsg("Enter quantity greater than 0 for each selected labourer.");
      return;
    }
    if (totalSplitAssigned > orderedQty) {
      setErrorMsg(`Total split (${totalSplitAssigned}) cannot exceed ordered qty (${orderedQty}).`);
      return;
    }
    saveSplitMutation.mutate(valid);
  };

  const handleSplitEvenly = () => {
    if (splitRows.length === 0) return;
    const base = Math.floor(orderedQty / splitRows.length);
    let rem = orderedQty - base * splitRows.length;
    setSplitRows((prev) =>
      prev.map((row) => {
        const extra = rem > 0 ? 1 : 0;
        if (rem > 0) rem -= 1;
        return { ...row, quantityText: String(base + extra) };
      }),
    );
  };

  const hasSavedAssignment = Boolean(
    lanyardJob &&
      (lanyardJob.making_labourer ||
        (lanyardJob.making_assignments || []).some((a) => Boolean(a.labourer))),
  );

  return (
    <Drawer
      open={Boolean(orderId)}
      onOpenChange={onOpenChange}
      title={`Send To Labour — ${order?.order_number || orderNumber || "Order"}`}
      description={order ? `Client: ${order.client_name}` : undefined}
      size="lg"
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
              className="rounded-[4px] border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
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
                Total Quantity: <strong>{orderedQty.toLocaleString("en-IN")} pcs</strong>
                {lanyardItem.lanyard_size_option_detail?.name
                  ? ` · ${lanyardItem.lanyard_size_option_detail.name}`
                  : ""}
              </p>
            </div>
            <Badge variant={isMakingDone ? "success" : isPrintingDone ? "info" : "neutral"}>
              {isMakingDone
                ? "Fitting Done"
                : isPrintingDone
                  ? "At Fitting"
                  : `Printing: ${lanyardJob.printing_status_label}`}
            </Badge>
          </div>

          {/* Single vs Split Assignment Box */}
          <div className="space-y-3 rounded-[6px] border border-slate-200 bg-white p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-[5px] border border-slate-200 bg-slate-100/80 p-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setErrorMsg(null);
                    setAssignMode("single");
                  }}
                  data-testid="labour-mode-single-btn"
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-[4px] px-2.5 py-1 text-xs font-medium transition-colors",
                    assignMode === "single"
                      ? "bg-white text-slate-900 shadow-2xs"
                      : "text-slate-600 hover:text-slate-900",
                  )}
                >
                  <HardHat className="h-3.5 w-3.5" />
                  Single Labour
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setErrorMsg(null);
                    setAssignMode("split");
                  }}
                  data-testid="labour-mode-split-btn"
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-[4px] px-2.5 py-1 text-xs font-medium transition-colors",
                    assignMode === "split"
                      ? "bg-white text-slate-900 shadow-2xs"
                      : "text-slate-600 hover:text-slate-900",
                  )}
                >
                  <Users className="h-3.5 w-3.5" />
                  Split Between Labours
                </button>
              </div>

              <Link
                to="/labour"
                onClick={() => onOpenChange(false)}
                className="text-[11px] font-medium text-blue-700 hover:underline"
              >
                Labour Directory
              </Link>
            </div>

            {assignMode === "single" ? (
              <div className="flex flex-wrap items-center gap-2">
                <div className="min-w-0 flex-1">
                  <Select
                    id="send-labour-select"
                    value={singleLabourerId}
                    disabled={!canAssign || saveSplitMutation.isPending}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSingleLabourerId(val);
                      if (val) setExpandedMap({ [val]: true });
                    }}
                  >
                    <option value="">Choose labourer...</option>
                    {activeLabourers.map((l) => (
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
                  disabled={!canAssign || !singleLabourerId || saveSplitMutation.isPending}
                  onClick={handleSaveSingle}
                  data-testid="confirm-send-to-labour-btn"
                >
                  <HardHat className="h-3.5 w-3.5" />
                  Save Labourer
                </Button>
              </div>
            ) : (
              <div className="space-y-2.5" data-testid="labour-split-panel">
                <div className="space-y-2">
                  {splitRows.map((row, idx) => (
                    <div
                      key={row.localId}
                      className="grid grid-cols-[1fr_92px_auto] items-center gap-2"
                    >
                      <Select
                        value={row.labourerId}
                        disabled={!canAssign || saveSplitMutation.isPending}
                        aria-label={`Split labourer ${idx + 1}`}
                        onChange={(e) => {
                          const val = e.target.value;
                          setSplitRows((prev) =>
                            prev.map((r) =>
                              r.localId === row.localId ? { ...r, labourerId: val } : r,
                            ),
                          );
                          if (val) {
                            setExpandedMap((prev) => ({ ...prev, [val]: true }));
                          }
                        }}
                      >
                        <option value="">Choose labourer...</option>
                        {activeLabourers.map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.name}
                          </option>
                        ))}
                      </Select>
                      <Input
                        type="number"
                        min={1}
                        max={orderedQty}
                        value={row.quantityText}
                        disabled={!canAssign || saveSplitMutation.isPending}
                        aria-label={`Split quantity ${idx + 1}`}
                        onChange={(e) =>
                          setSplitRows((prev) =>
                            prev.map((r) =>
                              r.localId === row.localId
                                ? { ...r, quantityText: e.target.value }
                                : r,
                            ),
                          )
                        }
                        placeholder="Qty"
                        className="text-right font-mono text-xs tabular-nums"
                      />
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={!canAssign || splitRows.length <= 1 || saveSplitMutation.isPending}
                        onClick={() =>
                          setSplitRows((prev) => prev.filter((r) => r.localId !== row.localId))
                        }
                        aria-label="Remove labourer row"
                      >
                        <Trash2 className="h-3.5 w-3.5 text-slate-400" />
                      </Button>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2 text-xs">
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-[11px]"
                      disabled={!canAssign || saveSplitMutation.isPending}
                      onClick={() => {
                        const remaining = Math.max(0, orderedQty - totalSplitAssigned);
                        setSplitRows((prev) => [
                          ...prev,
                          {
                            localId: `row-${Date.now()}`,
                            labourerId: "",
                            quantityText: String(remaining),
                          },
                        ]);
                      }}
                    >
                      <Plus className="h-3 w-3" />
                      Add Labourer
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-[11px]"
                      disabled={!canAssign || splitRows.length < 2}
                      onClick={handleSplitEvenly}
                    >
                      Split Evenly
                    </Button>
                  </div>

                  <div className="flex items-center gap-2.5 tabular-nums">
                    <span
                      className={cn(
                        "text-[11.5px] font-medium",
                        totalSplitAssigned === orderedQty
                          ? "text-emerald-700"
                          : totalSplitAssigned > orderedQty
                            ? "text-red-600"
                            : "text-amber-700",
                      )}
                    >
                      {totalSplitAssigned.toLocaleString("en-IN")} /{" "}
                      {orderedQty.toLocaleString("en-IN")} pcs
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      disabled={!canAssign || saveSplitMutation.isPending}
                      onClick={handleSaveSplit}
                      data-testid="confirm-send-to-labour-btn"
                    >
                      Save Split
                    </Button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Per-Labourer Expandable Dropdown Cards */}
          {accordionLabourers.length > 0 ? (
            <div className="space-y-2.5" data-testid="send-labour-materials-panel">
              <div className="flex items-center justify-between px-0.5 text-xs">
                <span className="font-semibold text-slate-800">
                  Labourer Material Check &amp; History
                </span>
                <span className="text-[11px] text-slate-500">
                  Click each labourer to check given items &amp; issue materials
                </span>
              </div>

              {accordionLabourers.map((entry) => (
                <LabourerDropdownCard
                  key={entry.labourerId}
                  labourerId={entry.labourerId}
                  labourerName={entry.name}
                  assignedQty={entry.assignedQty}
                  jobId={lanyardJob.id}
                  templates={templates}
                  isExpanded={Boolean(expandedMap[entry.labourerId])}
                  onToggleExpand={() =>
                    setExpandedMap((prev) => ({
                      ...prev,
                      [entry.labourerId]: !prev[entry.labourerId],
                    }))
                  }
                  onError={setErrorMsg}
                  onInvalidate={invalidateAll}
                />
              ))}
            </div>
          ) : (
            <div className="rounded-[6px] border border-dashed border-slate-300 bg-slate-50 p-4 text-center text-xs text-slate-500">
              Select a labourer (or split quantities above) to view their previously given items, sufficiency check, and give materials.
            </div>
          )}

          {canAssign && hasSavedAssignment ? (
            <div className="flex justify-end border-t border-slate-100 pt-3">
              <Button
                type="button"
                size="sm"
                disabled={completeFittingMutation.isPending}
                onClick={() => completeFittingMutation.mutate()}
                data-testid="mark-fitting-done-btn"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Mark Fitting Done (Ready for Dispatch)
              </Button>
            </div>
          ) : null}
        </div>
      )}
    </Drawer>
  );
}
