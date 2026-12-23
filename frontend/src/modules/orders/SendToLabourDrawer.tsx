import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  CheckCircle2,
  HardHat,
  History,
  Plus,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { catalogService } from "@/services/catalogService";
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
import { ConfirmDeleteDialog } from "@/components/shared/ConfirmDeleteDialog";
import { cn } from "@/lib/utils";
import type { LabourMaterialTransactionRecord } from "@/types/labour";
import type { OrderItemRecord } from "@/types/orders";
import type { MakingStatus } from "@/types/production";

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

/** Fitting-only materials (never Lanyards themselves — only Jointer, Hook, Holder). */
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
      key: "jointer",
      name: sizeName ? `Jointer (${sizeName})` : "Jointer",
      matchPrefix: "jointer",
      unit: "pcs",
    },
  ];

  if (lanyardItem.hook_requirement !== "not_required") {
    templates.push({
      key: "hook",
      name: hookName || "Hook",
      matchPrefix: "hook",
      altMatchNames: hookName ? [hookName.toLowerCase(), `hook (${hookName.toLowerCase()})`] : [],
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
      name: holderName || "Holder",
      matchPrefix: "holder",
      altMatchNames: holderName
        ? [holderName.toLowerCase(), `holder (${holderName.toLowerCase()})`]
        : [],
      unit: "pcs",
    });
  }

  return templates;
}

interface LabourerWorkspacePanelProps {
  labourerId: string;
  labourerName: string;
  assignedQty: number;
  workerStatus: MakingStatus;
  showWorkerStatusBadge: boolean;
  jobId: string;
  templates: ExpectedMaterialTemplate[];
  onError: (msg: string | null) => void;
  onInvalidate: () => void;
}

type DrawerCategoryTab = "all" | "order" | "jointer" | "hook" | "holder" | "other";

function normalizeMaterialKey(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").toLowerCase();
}

function LabourerWorkspacePanel({
  labourerId,
  labourerName,
  assignedQty,
  workerStatus,
  showWorkerStatusBadge,
  jobId,
  templates,
  onError,
  onInvalidate,
}: LabourerWorkspacePanelProps): React.ReactElement {
  const queryClient = useQueryClient();
  const addToast = useUiShellStore((state) => state.addToast);
  const [mode, setMode] = React.useState<"given" | "returned">("given");
  const [categoryTab, setCategoryTab] = React.useState<DrawerCategoryTab>("all");
  const [giveQtyMap, setGiveQtyMap] = React.useState<Record<string, string>>({});
  const [showOtherInput, setShowOtherInput] = React.useState(false);
  const [customName, setCustomName] = React.useState("");
  const [customQty, setCustomQty] = React.useState("");
  const [deletingTx, setDeletingTx] = React.useState<LabourMaterialTransactionRecord | null>(null);
  const [deleteTxError, setDeleteTxError] = React.useState<string | null>(null);

  const deleteTxMutation = useMutation({
    mutationFn: (txId: string) => labourService.deleteLabourerMaterial(labourerId, txId),
    onSuccess: () => {
      setDeletingTx(null);
      setDeleteTxError(null);
      void queryClient.invalidateQueries({ queryKey: ["labourers", labourerId, "materials"] });
      onInvalidate();
      addToast({ title: "Material Entry Deleted", variant: "success" });
    },
    onError: (err) => {
      setDeleteTxError(
        err instanceof ApiClientError ? err.message : "Could not delete material entry.",
      );
    },
  });

  const { data: catalog } = useQuery({
    queryKey: ["catalog", "overview"],
    queryFn: () => catalogService.getCatalogOverview(),
  });

  const { data: materialsData, isLoading } = useQuery({
    queryKey: ["labourers", labourerId, "materials"],
    queryFn: () => labourService.getLabourerMaterials(labourerId),
    enabled: Boolean(labourerId),
  });

  React.useEffect(() => {
    setMode("given");
    setCategoryTab("all");
    setGiveQtyMap({});
    setShowOtherInput(false);
    setCustomName("");
    setCustomQty("");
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
    onSuccess: (res, vars) => {
      onError(null);
      setCustomName("");
      setCustomQty("");
      setShowOtherInput(false);
      const norm = normalizeMaterialKey(vars.material_name);
      setGiveQtyMap((prev) => {
        const next = { ...prev };
        delete next[norm];
        return next;
      });
      void queryClient.invalidateQueries({ queryKey: ["labourers", labourerId, "materials"] });
      onInvalidate();
      addToast({
        title:
          res.transaction.transaction_type === "returned"
            ? "Return Recorded"
            : "Fitting Item Given",
        description: `${labourerName}: ${res.transaction.quantity} ${res.transaction.unit} ${res.transaction.material_name}`,
        variant: "success",
      });
    },
    onError: (err) => {
      onError(err instanceof ApiClientError ? err.message : "Could not record material entry.");
    },
  });

  const fittingRows = React.useMemo(() => {
    const balances = (materialsData?.balances || []).filter(
      (b) => !normalizeMaterialKey(b.name).startsWith("printed lanyards"),
    );
    const seenNorms = new Set<string>();

    type RowShape = {
      key: string;
      normName: string;
      name: string;
      unit: string;
      group: "jointer" | "hook" | "holder" | "other";
      isOrderItem: boolean;
      needed: number;
      withLabour: number;
      needToGiveNow: number;
    };

    const rows: RowShape[] = [];

    // 1. Order-specific required fitting items pinned first
    for (const tpl of templates) {
      const targetLower = normalizeMaterialKey(tpl.name);
      const bal =
        balances.find((b) => {
          const lower = normalizeMaterialKey(b.name);
          return (
            lower === targetLower ||
            (tpl.altMatchNames || []).some((alt) => Boolean(alt) && lower === alt)
          );
        }) ||
        (!targetLower.includes("(")
          ? balances.find((b) => normalizeMaterialKey(b.name).startsWith(tpl.matchPrefix))
          : undefined);
      const resolvedName = bal?.name || tpl.name;
      const norm = normalizeMaterialKey(resolvedName);
      if (seenNorms.has(norm)) continue;
      seenNorms.add(norm);
      const withLabour = bal?.on_hand_quantity ?? 0;
      const needed = Math.max(0, assignedQty);
      const needToGiveNow = Math.max(0, needed - withLabour);
      const group: RowShape["group"] =
        tpl.matchPrefix === "jointer"
          ? "jointer"
          : tpl.matchPrefix === "hook"
            ? "hook"
            : tpl.matchPrefix === "holder"
              ? "holder"
              : "other";
      rows.push({
        key: bal?.key || tpl.key,
        normName: norm,
        name: resolvedName,
        unit: bal?.unit || tpl.unit,
        group,
        isOrderItem: true,
        needed,
        withLabour,
        needToGiveNow,
      });
    }

    const addCatalogOrBalance = (
      name: string,
      unit: string,
      group: RowShape["group"],
    ) => {
      const norm = normalizeMaterialKey(name);
      if (!norm || norm.startsWith("printed lanyards") || seenNorms.has(norm)) return;
      seenNorms.add(norm);
      const bal = balances.find((b) => normalizeMaterialKey(b.name) === norm);
      const withLabour = bal?.on_hand_quantity ?? 0;
      const needed = bal?.required_quantity ?? 0;
      const needToGiveNow = bal?.more_to_give_quantity ?? Math.max(0, needed - withLabour);
      rows.push({
        key: bal?.key || `${group}:${norm}`,
        normName: norm,
        name: bal?.name || name,
        unit: bal?.unit || unit || "pcs",
        group,
        isOrderItem: false,
        needed,
        withLabour,
        needToGiveNow,
      });
    };

    // 2. All active catalog fitting options so any item can be given cleanly in 1 click
    if (catalog) {
      for (const sz of catalog.lanyard_sizes) {
        addCatalogOrBalance(`Jointer (${sz.name})`, "pcs", "jointer");
      }
      for (const hk of catalog.hooks) {
        addCatalogOrBalance(hk.name, "pcs", "hook");
      }
      for (const hd of catalog.holders) {
        addCatalogOrBalance(hd.name, "pcs", "holder");
      }
      for (const acc of catalog.accessories) {
        addCatalogOrBalance(acc.name, "pcs", "other");
      }
    }

    // 3. Any remaining held/needed items from labourer balances
    for (const bal of balances) {
      if (bal.required_quantity <= 0 && bal.on_hand_quantity <= 0) continue;
      const norm = normalizeMaterialKey(bal.name);
      const inferred: RowShape["group"] = norm.startsWith("jointer")
        ? "jointer"
        : norm.includes("hook")
          ? "hook"
          : norm.includes("holder")
            ? "holder"
            : "other";
      addCatalogOrBalance(bal.name, bal.unit, inferred);
    }

    return rows;
  }, [templates, catalog, materialsData?.balances, assignedQty]);

  const visibleRows = React.useMemo(() => {
    if (categoryTab === "all") return fittingRows;
    if (categoryTab === "order") return fittingRows.filter((r) => r.isOrderItem);
    return fittingRows.filter((r) => r.group === categoryTab);
  }, [fittingRows, categoryTab]);

  const transactions = (materialsData?.transactions || []).filter(
    (tx) =>
      tx.transaction_type !== "used" &&
      !normalizeMaterialKey(tx.material_name).startsWith("printed lanyards"),
  );

  if (isLoading) {
    return (
      <div className="py-8 text-center">
        <Spinner label={`Loading ${labourerName}'s records...`} />
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {/* Fitting Items Section */}
      <div className="flex max-h-[54%] min-h-[190px] shrink-0 flex-col overflow-hidden rounded-[6px] border border-slate-200 bg-white">
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/80 px-3 py-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-0.5 text-xs font-semibold text-slate-800">Fitting Items</span>
            {showWorkerStatusBadge ? (
              <Badge variant={workerStatus === "completed" ? "success" : "default"}>
                {workerStatus === "completed" ? `${labourerName} · Received` : `${labourerName} · Pending`}
              </Badge>
            ) : null}
            {(
              [
                { key: "all", label: "All" },
                { key: "order", label: "Order" },
                { key: "jointer", label: "Jointers" },
                { key: "hook", label: "Hooks" },
                { key: "holder", label: "Holders" },
                { key: "other", label: "Other" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setCategoryTab(tab.key)}
                className={cn(
                  "rounded-[4px] px-2 py-0.5 text-[11px] font-medium transition-colors",
                  categoryTab === tab.key
                    ? "bg-slate-900 text-white"
                    : "bg-white text-slate-600 ring-1 ring-inset ring-slate-200 hover:bg-slate-100",
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <div className="inline-flex rounded-[4px] border border-slate-200 bg-slate-100 p-0.5">
              <button
                type="button"
                onClick={() => {
                  setMode("given");
                  onError(null);
                }}
                className={cn(
                  "rounded-[3px] px-2 py-0.5 text-[11px] font-semibold transition-colors",
                  mode === "given"
                    ? "bg-blue-600 text-white shadow-2xs"
                    : "text-slate-600 hover:text-slate-900",
                )}
              >
                Give
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode("returned");
                  onError(null);
                }}
                className={cn(
                  "rounded-[3px] px-2 py-0.5 text-[11px] font-semibold transition-colors",
                  mode === "returned"
                    ? "bg-slate-800 text-white shadow-2xs"
                    : "text-slate-600 hover:text-slate-900",
                )}
              >
                Return
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                onError(null);
                setShowOtherInput((prev) => !prev);
              }}
              data-testid="toggle-other-fitting-item-btn"
              className="inline-flex items-center gap-1 rounded-[4px] border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-50"
            >
              <Plus className="h-3 w-3" />
              {showOtherInput ? "Hide Other" : "Add Other"}
            </button>
          </div>
        </div>

        {showOtherInput ? (
          <div
            className="grid shrink-0 gap-2 border-b border-slate-200 bg-blue-50/40 p-2.5 sm:grid-cols-[1fr_6rem_auto_auto]"
            data-testid="other-fitting-item-row"
          >
            <Input
              value={customName}
              onChange={(e) => {
                onError(null);
                setCustomName(e.target.value);
              }}
              placeholder="Other fitting item name..."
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
              className="h-8 w-full bg-white text-right font-mono text-xs tabular-nums"
            />
            <Button
              type="button"
              size="sm"
              className="h-8 px-3"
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
                  transaction_type: mode,
                });
              }}
            >
              {mode === "returned" ? "Return" : "Give"}
            </Button>
            <button
              type="button"
              onClick={() => setShowOtherInput(false)}
              className="rounded-[4px] p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
              aria-label="Close other item input"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : null}

        <div className="min-h-0 flex-1 overflow-y-auto">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-3 py-2">Fitting Item</th>
                <th className="px-2 py-2 text-right">Needs</th>
                <th className="px-2 py-2 text-right">Has Now</th>
                <th className="px-2 py-2 text-center">Status</th>
                <th className="px-2 py-2 text-right">
                  {mode === "returned" ? "Return Qty" : "Give Now"}
                </th>
                <th className="px-3 py-2 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleRows.map((row) => {
                const defaultVal =
                  mode === "given"
                    ? row.needToGiveNow > 0
                      ? String(row.needToGiveNow)
                      : ""
                    : row.withLabour > 0
                      ? String(row.withLabour)
                      : "";
                const rawVal = giveQtyMap[row.normName] ?? defaultVal;
                const parsedQty = Number(rawVal.trim());
                const canSubmit = Number.isFinite(parsedQty) && parsedQty > 0;
                return (
                  <tr
                    key={row.key}
                    className={cn("hover:bg-slate-50/40", row.isOrderItem && "bg-blue-50/20")}
                  >
                    <td className="px-3 py-1.5 font-medium text-slate-900">
                      <span className="inline-flex items-center gap-1.5">
                        <span>{row.name}</span>
                        {row.isOrderItem ? (
                          <span className="rounded-[3px] bg-blue-100/80 px-1.5 py-0.5 text-[9.5px] font-semibold uppercase text-blue-800">
                            Order
                          </span>
                        ) : null}
                      </span>
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono text-slate-600 tabular-nums">
                      {row.needed > 0 ? row.needed.toLocaleString("en-IN") : "—"}
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono tabular-nums">
                      {row.withLabour > 0 ? (
                        <span className="font-semibold text-blue-700">
                          {row.withLabour.toLocaleString("en-IN")}
                        </span>
                      ) : (
                        <span className="text-slate-400">0</span>
                      )}
                    </td>
                    <td className="px-2 py-1.5 text-center whitespace-nowrap">
                      {row.needToGiveNow > 0 ? (
                        <Badge variant="warning">
                          Need {row.needToGiveNow.toLocaleString("en-IN")}
                        </Badge>
                      ) : row.withLabour > 0 ? (
                        <Badge variant="success">
                          {row.needed > 0 ? "Sufficient" : "In Stock"}
                        </Badge>
                      ) : (
                        <span className="text-[11px] text-slate-400">—</span>
                      )}
                    </td>
                    <td className="px-2 py-1.5 text-right">
                      <Input
                        type="number"
                        min={0}
                        placeholder="0"
                        value={rawVal}
                        onChange={(e) =>
                          setGiveQtyMap((prev) => ({
                            ...prev,
                            [row.normName]: e.target.value,
                          }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && canSubmit && !materialMutation.isPending) {
                            e.preventDefault();
                            materialMutation.mutate({
                              material_name: row.name,
                              unit: row.unit,
                              quantity: parsedQty,
                              transaction_type: mode,
                            });
                          }
                        }}
                        className="ml-auto h-7 w-20 text-right font-mono text-xs tabular-nums"
                        aria-label={`${mode === "returned" ? "Return" : "Give"} quantity for ${row.name}`}
                      />
                    </td>
                    <td className="px-3 py-1.5 text-right whitespace-nowrap">
                      <Button
                        type="button"
                        size="sm"
                        variant={
                          mode === "returned"
                            ? "outline"
                            : row.needToGiveNow > 0 || canSubmit
                              ? "default"
                              : "outline"
                        }
                        className="h-7 px-2.5 text-[11.5px]"
                        disabled={materialMutation.isPending || !canSubmit}
                        onClick={() =>
                          materialMutation.mutate({
                            material_name: row.name,
                            unit: row.unit,
                            quantity: parsedQty,
                            transaction_type: mode,
                          })
                        }
                      >
                        {mode === "returned" ? "Return" : "Give"}
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Remaining Height: Scrollable Past History Table */}
      <div
        className="flex min-h-[160px] flex-1 flex-col overflow-hidden rounded-[6px] border border-slate-200 bg-white"
        data-testid="labourer-past-history-section"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-slate-200 bg-slate-50/80 px-3 py-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
            <History className="h-3.5 w-3.5 text-slate-500" />
            Past History ({transactions.length})
          </span>
          <span className="text-[11px] font-medium text-slate-500">{labourerName}</span>
        </div>

        {transactions.length === 0 ? (
          <div className="flex flex-1 items-center justify-center p-5 text-xs text-slate-500">
            No fitting items recorded yet for {labourerName}.
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="w-[122px] px-3 py-2">When</th>
                  <th className="px-2.5 py-2">Item</th>
                  <th className="w-[74px] px-2 py-2">Type</th>
                  <th className="w-[84px] px-2 py-2 text-right">Qty</th>
                  <th className="w-[84px] px-2.5 py-2 text-right">Order</th>
                  <th className="w-9 px-2 py-2 text-center">
                    <span className="sr-only">Delete</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {transactions.map((tx) => (
                  <tr key={tx.id} className="hover:bg-slate-50/50">
                    <td className="px-3 py-1.5 text-[11.5px] text-slate-500 whitespace-nowrap tabular-nums">
                      {formatShortDateTime(tx.recorded_at)}
                    </td>
                    <td className="px-2.5 py-1.5 font-medium text-slate-900">{tx.material_name}</td>
                    <td className="px-2 py-1.5 whitespace-nowrap">
                      <Badge variant={tx.transaction_type === "given" ? "default" : "neutral"}>
                        {tx.transaction_type === "given" ? "Given" : "Returned"}
                      </Badge>
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono font-medium text-slate-800 whitespace-nowrap tabular-nums">
                      {tx.transaction_type === "given" ? "+" : "−"}
                      {tx.quantity.toLocaleString("en-IN")} {tx.unit}
                    </td>
                    <td className="px-2.5 py-1.5 text-right font-mono text-[11.5px] text-slate-500 whitespace-nowrap">
                      {tx.order_number || "General"}
                    </td>
                    <td className="px-2 py-1.5 text-center">
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteTxError(null);
                          setDeletingTx(tx);
                        }}
                        title="Delete entry"
                        aria-label={`Delete ${tx.material_name} entry`}
                        className="inline-flex h-6 w-6 items-center justify-center rounded-[4px] text-slate-400 hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmDeleteDialog
        open={Boolean(deletingTx)}
        onOpenChange={(open) => {
          if (!open) {
            setDeletingTx(null);
            setDeleteTxError(null);
          }
        }}
        title="Delete Material Entry"
        description="Are you sure you want to delete this fitting item handover record?"
        details={
          deletingTx
            ? [
                { label: "Labourer", value: labourerName },
                { label: "Item", value: deletingTx.material_name },
                {
                  label: "Quantity",
                  value: `${deletingTx.quantity.toLocaleString("en-IN")} ${deletingTx.unit}`,
                },
                { label: "Order", value: deletingTx.order_number || "General Stock" },
              ]
            : undefined
        }
        confirmLabel="Delete Entry"
        pendingLabel="Deleting..."
        isPending={deleteTxMutation.isPending}
        errorMessage={deleteTxError}
        onConfirm={() => {
          if (deletingTx) {
            setDeleteTxError(null);
            deleteTxMutation.mutate(deletingTx.id);
          }
        }}
        testId="drawer-delete-material-confirm-dialog"
      />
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

  const [step, setStep] = React.useState<"assign" | "materials">("assign");
  const [assignMode, setAssignMode] = React.useState<"single" | "split">("single");
  const [singleLabourerId, setSingleLabourerId] = React.useState("");
  const [splitRows, setSplitRows] = React.useState<SplitRowDraft[]>([]);
  const [activeTabId, setActiveTabId] = React.useState("");
  const [showNewLabourForm, setShowNewLabourForm] = React.useState(false);
  const [newLabourName, setNewLabourName] = React.useState("");
  const [newLabourPhone, setNewLabourPhone] = React.useState("");
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [pendingWorkerUndo, setPendingWorkerUndo] = React.useState<{
    assignmentId: string | null;
    labourerId: string;
    labourerName: string;
  } | null>(null);
  const initializedKeyRef = React.useRef<string>("");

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

  // Initialize Step & Single/Split once per drawer open for a job (avoid overwriting user navigation on background refetches)
  React.useEffect(() => {
    if (!orderId) {
      initializedKeyRef.current = "";
      return;
    }
    if (!lanyardJob || !lanyardItem) return;
    const initKey = `${orderId}:${lanyardJob.id}`;
    if (initializedKeyRef.current === initKey) return;
    initializedKeyRef.current = initKey;

    setErrorMsg(null);
    setShowNewLabourForm(false);
    const labourAssignments = (lanyardJob.making_assignments || []).filter(
      (a) => a.location === "by_labour" && Boolean(a.labourer),
    );
    if (labourAssignments.length > 1) {
      setAssignMode("split");
      setSingleLabourerId(labourAssignments[0]?.labourer || "");
      setSplitRows(
        labourAssignments.map((a, idx) => ({
          localId: `${a.id || idx}`,
          labourerId: a.labourer || "",
          quantityText: String(a.quantity),
        })),
      );
      setStep("materials");
      setActiveTabId(labourAssignments[0]?.labourer || "");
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
          quantityText: String(half),
        },
        {
          localId: "row-2",
          labourerId: "",
          quantityText: String(orderedQty - half),
        },
      ]);
      if (existingSingle) {
        setStep("materials");
        setActiveTabId(existingSingle);
      } else {
        setStep("assign");
        setActiveTabId("");
      }
    }
  }, [orderId, lanyardJob, lanyardItem, orderedQty]);

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ["orders"] });
    void queryClient.invalidateQueries({ queryKey: ["production"] });
    void queryClient.invalidateQueries({ queryKey: ["clients"] });
    void queryClient.invalidateQueries({ queryKey: ["labourers"] });
    void queryClient.invalidateQueries({ queryKey: ["labour"] });
  };

  const createLabourerMutation = useMutation({
    mutationFn: () =>
      labourService.createLabourer({
        name: newLabourName.trim(),
        contact_number: newLabourPhone.trim(),
        is_active: true,
      }),
    onSuccess: (created) => {
      setErrorMsg(null);
      setShowNewLabourForm(false);
      setNewLabourName("");
      setNewLabourPhone("");
      if (assignMode === "single") {
        setSingleLabourerId(created.id);
      } else {
        setSplitRows((prev) => {
          const emptyIdx = prev.findIndex((r) => !r.labourerId);
          if (emptyIdx >= 0) {
            return prev.map((r, i) => (i === emptyIdx ? { ...r, labourerId: created.id } : r));
          }
          return [
            ...prev,
            { localId: `row-${Date.now()}`, labourerId: created.id, quantityText: "0" },
          ];
        });
      }
      invalidateAll();
      addToast({
        title: "Labourer Added",
        description: `${created.name} created and selected.`,
        variant: "success",
      });
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiClientError ? err.message : "Could not add labourer.");
    },
  });

  const saveSplitMutation = useMutation({
    mutationFn: (
      assignments: Array<{
        location: "by_labour";
        labourer: string;
        quantity: number;
      }>,
    ) => productionService.setMakingAssignments(lanyardJob!.id, assignments),
    onSuccess: (_data, vars) => {
      setErrorMsg(null);
      const firstLab = vars[0]?.labourer || "";
      setActiveTabId(firstLab);
      setStep("materials");
      invalidateAll();
      addToast({
        title: vars.length > 1 ? "Split Assignment Saved" : "Labourer Assigned",
        description:
          vars.length > 1
            ? `Split across ${vars.length} labourers.`
            : "Now check and give fitting items.",
        variant: "success",
      });
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiClientError ? err.message : "Could not save labour assignment.");
    },
  });

  const savedAssignmentByLabourer = React.useMemo(() => {
    const map = new Map<string, { id: string; quantity: number; status: MakingStatus }>();
    for (const a of lanyardJob?.making_assignments || []) {
      if (a.location === "by_labour" && a.labourer) {
        map.set(a.labourer, {
          id: a.id,
          quantity: a.quantity,
          status: (a.status as MakingStatus) || "in_progress",
        });
      }
    }
    return map;
  }, [lanyardJob?.making_assignments]);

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

  const tabLabourers = React.useMemo(() => {
    if (assignMode === "single") {
      if (!singleLabourerId) return [];
      const saved = savedAssignmentByLabourer.get(singleLabourerId);
      return [
        {
          labourerId: singleLabourerId,
          name: labourerNameById.get(singleLabourerId) || "Labourer",
          assignedQty: saved?.quantity || orderedQty,
          assignmentId: saved?.id || null,
          status: (saved?.status || "in_progress") as MakingStatus,
        },
      ];
    }
    const merged = new Map<string, number>();
    for (const r of splitRows) {
      if (!r.labourerId) continue;
      const q = parseInt(r.quantityText.trim(), 10);
      merged.set(
        r.labourerId,
        (merged.get(r.labourerId) || 0) + (Number.isFinite(q) && q > 0 ? q : 0),
      );
    }
    return Array.from(merged.entries()).map(([labourerId, assignedQty]) => {
      const saved = savedAssignmentByLabourer.get(labourerId);
      return {
        labourerId,
        name: labourerNameById.get(labourerId) || "Labourer",
        assignedQty: saved?.quantity || assignedQty,
        assignmentId: saved?.id || null,
        status: (saved?.status || "in_progress") as MakingStatus,
      };
    });
  }, [assignMode, singleLabourerId, splitRows, labourerNameById, orderedQty, savedAssignmentByLabourer]);

  const selectedTab =
    tabLabourers.find((t) => t.labourerId === activeTabId) || tabLabourers[0] || null;
  const isSplitMulti = tabLabourers.length > 1;
  const completedWorkerCount = tabLabourers.filter((t) => t.status === "completed").length;

  const workerStatusMutation = useMutation({
    mutationFn: async (vars: {
      assignmentId: string | null;
      labourerId: string;
      labourerName: string;
      targetStatus: MakingStatus;
    }) => {
      if (vars.assignmentId) {
        return productionService.updateMakingAssignmentStatus(
          vars.assignmentId,
          vars.targetStatus,
        );
      }
      return productionService.updateMaking(lanyardJob!.id, {
        making_location: "by_labour",
        making_status: vars.targetStatus,
      });
    },
    onSuccess: (updatedJob, vars) => {
      setErrorMsg(null);
      invalidateAll();
      if (vars.targetStatus === "completed") {
        if (updatedJob.is_production_completed) {
          addToast({
            title: "Fitting Received",
            description: `${order?.order_number || orderNumber} lanyards marked Ready to Dispatch.`,
            variant: "success",
          });
          onOpenChange(false);
          return;
        }
        const nextPending = tabLabourers.find(
          (t) => t.labourerId !== vars.labourerId && t.status !== "completed",
        );
        if (nextPending) {
          setActiveTabId(nextPending.labourerId);
        }
        addToast({
          title: `${vars.labourerName} Marked Received`,
          description: nextPending
            ? `${nextPending.name} still pending before Ready to Dispatch.`
            : "Worker receipt saved.",
          variant: "success",
        });
      } else {
        setPendingWorkerUndo(null);
        addToast({
          title: `${vars.labourerName} Reopened`,
          description: "Marked in fitting again.",
          variant: "default",
        });
      }
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiClientError ? err.message : "Could not update fitting status.");
    },
  });

  const isPrintingDone = lanyardJob?.printing_status === "completed";
  const isMakingDone = Boolean(lanyardJob?.is_production_completed);
  const canAssign = Boolean(lanyardJob && isPrintingDone && !isMakingDone);
  const canEditWorkers = Boolean(
    lanyardJob && isPrintingDone && (lanyardItem?.dispatched_quantity ?? 0) === 0,
  );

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
      }));
    if (valid.length === 0) {
      setErrorMsg("Select at least one labourer.");
      return;
    }
    if (splitDuplicateExists) {
      setErrorMsg("Choose a different labourer on each split row.");
      return;
    }
    if (valid.some((v) => v.quantity <= 0)) {
      setErrorMsg("Enter share quantity greater than 0.");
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

  const sizeSub = lanyardItem?.lanyard_size_option_detail?.name
    ? ` · ${lanyardItem.lanyard_size_option_detail.name}`
    : "";

  const drawerFooter = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="text-xs text-slate-500">
        {isSplitMulti && hasSavedAssignment && step === "materials" ? (
          <span>
            Received:{" "}
            <strong className="font-semibold text-slate-800">
              {completedWorkerCount}/{tabLabourers.length}
            </strong>{" "}
            workers
          </span>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onOpenChange(false)}
          data-testid="drawer-cancel-btn"
        >
          Cancel
        </Button>
        {canEditWorkers && hasSavedAssignment && step === "materials" && selectedTab ? (
          isSplitMulti ? (
            selectedTab.status === "completed" ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={workerStatusMutation.isPending}
                onClick={() =>
                  setPendingWorkerUndo({
                    assignmentId: selectedTab.assignmentId,
                    labourerId: selectedTab.labourerId,
                    labourerName: selectedTab.name,
                  })
                }
                data-testid={`undo-worker-done-btn-${selectedTab.labourerId}`}
              >
                Undo {selectedTab.name}
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                disabled={workerStatusMutation.isPending}
                onClick={() =>
                  workerStatusMutation.mutate({
                    assignmentId: selectedTab.assignmentId,
                    labourerId: selectedTab.labourerId,
                    labourerName: selectedTab.name,
                    targetStatus: "completed",
                  })
                }
                data-testid={`mark-worker-done-btn-${selectedTab.labourerId}`}
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Mark {selectedTab.name} Received
              </Button>
            )
          ) : canAssign ? (
            <Button
              type="button"
              size="sm"
              disabled={workerStatusMutation.isPending}
              onClick={() =>
                workerStatusMutation.mutate({
                  assignmentId: selectedTab.assignmentId,
                  labourerId: selectedTab.labourerId,
                  labourerName: selectedTab.name,
                  targetStatus: "completed",
                })
              }
              data-testid="mark-fitting-done-btn"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              Mark Received (Ready for Dispatch)
            </Button>
          ) : isMakingDone ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={workerStatusMutation.isPending}
              onClick={() =>
                setPendingWorkerUndo({
                  assignmentId: selectedTab.assignmentId,
                  labourerId: selectedTab.labourerId,
                  labourerName: selectedTab.name,
                })
              }
              data-testid="undo-fitting-done-btn"
            >
              Undo Received
            </Button>
          ) : null
        ) : null}
      </div>
    </div>
  );

  return (
    <Drawer
      open={Boolean(orderId)}
      onOpenChange={onOpenChange}
      title={`Send To Labour — ${order?.order_number || orderNumber || "Order"}`}
      description={order ? `${order.client_name}${sizeSub}` : undefined}
      size="lg"
      footer={drawerFooter}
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
        <div className="flex h-full min-h-0 flex-col gap-3">
          {errorMsg ? (
            <div
              className="shrink-0 rounded-[4px] border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
              role="alert"
            >
              {errorMsg}
            </div>
          ) : null}

          {step === "assign" ? (
            /* STEP 1: Decide Single vs Split Labour + Quick New Labourer */
            <div
              className="space-y-3 rounded-[6px] border border-slate-200 bg-white p-3.5"
              data-testid="labour-step-assign"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800">
                  Step 1: Assign Fitting Labour
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setErrorMsg(null);
                      setShowNewLabourForm((prev) => !prev);
                    }}
                    data-testid="quick-new-labourer-btn"
                    className="inline-flex items-center gap-1 rounded-[4px] border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-50"
                  >
                    <UserPlus className="h-3 w-3" />
                    New Labourer
                  </button>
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
                </div>
              </div>

              {showNewLabourForm ? (
                <div
                  className="grid gap-2 rounded-[5px] border border-blue-200 bg-blue-50/50 p-2.5 sm:grid-cols-[1fr_130px_auto_auto]"
                  data-testid="quick-new-labourer-form"
                >
                  <Input
                    value={newLabourName}
                    onChange={(e) => setNewLabourName(e.target.value)}
                    placeholder="Labourer name *"
                    className="h-8 bg-white text-xs"
                  />
                  <Input
                    value={newLabourPhone}
                    onChange={(e) => setNewLabourPhone(e.target.value)}
                    placeholder="Phone (optional)"
                    className="h-8 bg-white text-xs"
                  />
                  <Button
                    type="button"
                    size="sm"
                    className="h-8"
                    disabled={createLabourerMutation.isPending || !newLabourName.trim()}
                    onClick={() => createLabourerMutation.mutate()}
                    data-testid="save-quick-labourer-btn"
                  >
                    {createLabourerMutation.isPending ? "Saving..." : "Add"}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8"
                    onClick={() => setShowNewLabourForm(false)}
                  >
                    Cancel
                  </Button>
                </div>
              ) : null}

              {assignMode === "single" ? (
                <div className="flex flex-wrap items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <Select
                      id="send-labour-select"
                      value={singleLabourerId}
                      disabled={!canAssign || saveSplitMutation.isPending}
                      onChange={(e) => setSingleLabourerId(e.target.value)}
                    >
                      <option value="">Choose labourer...</option>
                      {activeLabourers.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.name}
                          {l.contact_number ? ` (${l.contact_number})` : ""}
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
                    Next: Give Fitting Items
                  </Button>
                </div>
              ) : (
                <div className="space-y-2.5" data-testid="labour-split-panel">
                  <div className="space-y-2">
                    {splitRows.map((row, idx) => (
                      <div
                        key={row.localId}
                        className="grid grid-cols-[1fr_84px_auto] items-center gap-2"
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
                          placeholder="Share"
                          className="text-right font-mono text-xs tabular-nums"
                        />
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={
                            !canAssign || splitRows.length <= 1 || saveSplitMutation.isPending
                          }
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
                    <div className="flex items-center gap-1.5">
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
                        Add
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

                    <div className="flex items-center gap-2">
                      {hasSavedAssignment ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => setStep("materials")}
                        >
                          Cancel
                        </Button>
                      ) : null}
                      <Button
                        type="button"
                        size="sm"
                        disabled={!canAssign || saveSplitMutation.isPending}
                        onClick={handleSaveSplit}
                        data-testid="confirm-send-to-labour-btn"
                      >
                        Next: Give Fitting Items
                      </Button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* STEP 2: Top Labourer Tabs (when split > 1) + Fitting Items + Scrollable Past History */
            <div
              className="flex min-h-0 flex-1 flex-col gap-3"
              data-testid="send-labour-materials-panel"
            >
              <div className="flex shrink-0 items-center justify-between gap-2 rounded-[5px] border border-slate-200 bg-slate-50/75 px-3 py-1.5 text-xs">
                <div className="flex min-w-0 items-center gap-2 text-slate-700">
                  <span className="truncate">
                    <span className="font-medium text-slate-500">
                      {tabLabourers.length > 1 ? "Split Labours:" : "Labour:"}
                    </span>{" "}
                    <span className="font-semibold text-slate-900">
                      {tabLabourers.map((l) => l.name).join(", ")}
                    </span>
                  </span>
                  {isMakingDone ? (
                    <Badge variant="success" className="shrink-0">
                      Received Back
                    </Badge>
                  ) : (
                    <Badge variant="warning" className="shrink-0">
                      Out for Fitting
                    </Badge>
                  )}
                </div>
                {canAssign ? (
                  <button
                    type="button"
                    onClick={() => {
                      setErrorMsg(null);
                      setStep("assign");
                    }}
                    data-testid="change-labour-assignment-btn"
                    className="inline-flex shrink-0 items-center gap-1 rounded-[4px] border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                  >
                    <ArrowLeft className="h-3 w-3" />
                    Change
                  </button>
                ) : null}
              </div>

              {tabLabourers.length > 1 ? (
                <div
                  role="tablist"
                  aria-label="Select assigned labourer"
                  className="flex shrink-0 flex-wrap gap-1.5 rounded-[5px] border border-slate-200 bg-slate-100/70 p-1"
                  data-testid="labourer-switcher-tabs"
                >
                  {tabLabourers.map((t) => {
                    const isActive = selectedTab?.labourerId === t.labourerId;
                    const isDone = t.status === "completed";
                    return (
                      <button
                        key={t.labourerId}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        data-testid={`labourer-tab-${t.labourerId}`}
                        onClick={() => setActiveTabId(t.labourerId)}
                        className={cn(
                          "inline-flex flex-1 items-center justify-center gap-1.5 rounded-[4px] px-3 py-1.5 text-xs font-medium transition-colors",
                          isActive
                            ? "bg-white text-slate-900 shadow-2xs ring-1 ring-slate-200"
                            : "text-slate-600 hover:bg-white/60 hover:text-slate-900",
                        )}
                      >
                        {isDone ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                        ) : (
                          <HardHat
                            className={cn(
                              "h-3.5 w-3.5",
                              isActive ? "text-amber-600" : "text-slate-400",
                            )}
                          />
                        )}
                        <span>{t.name}</span>
                        {isDone ? (
                          <span className="rounded-[3px] bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                            Received
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              ) : null}

              {selectedTab ? (
                <LabourerWorkspacePanel
                  key={selectedTab.labourerId}
                  labourerId={selectedTab.labourerId}
                  labourerName={selectedTab.name}
                  assignedQty={selectedTab.assignedQty}
                  workerStatus={selectedTab.status}
                  showWorkerStatusBadge={isSplitMulti}
                  jobId={lanyardJob.id}
                  templates={templates}
                  onError={setErrorMsg}
                  onInvalidate={invalidateAll}
                />
              ) : null}
            </div>
          )}
        </div>
      )}

      <ConfirmDeleteDialog
        open={Boolean(pendingWorkerUndo)}
        onOpenChange={(open) => {
          if (!open && !workerStatusMutation.isPending) {
            setPendingWorkerUndo(null);
          }
        }}
        title="Undo Fitting Received?"
        description={
          pendingWorkerUndo
            ? `Reopen fitting work for ${pendingWorkerUndo.labourerName} and move this item out of Dispatch Ready?`
            : "Reopen fitting work?"
        }
        targetName={
          order
            ? `${order.order_number} — ${lanyardItem?.item_name || "Lanyards"} (${order.client_name})`
            : undefined
        }
        details={
          pendingWorkerUndo
            ? [{ label: "Labourer", value: pendingWorkerUndo.labourerName }]
            : undefined
        }
        warningNote="Materials already given on this worker's ledger will remain untouched. You can mark it received again once ready."
        requirePin={false}
        icon="undo"
        actionTone="warning"
        confirmLabel="Confirm Undo"
        pendingLabel="Reopening..."
        isPending={workerStatusMutation.isPending}
        onConfirm={() => {
          if (pendingWorkerUndo) {
            workerStatusMutation.mutate({
              assignmentId: pendingWorkerUndo.assignmentId,
              labourerId: pendingWorkerUndo.labourerId,
              labourerName: pendingWorkerUndo.labourerName,
              targetStatus: "in_progress",
            });
          }
        }}
        testId="labour-undo-confirm-dialog"
      />
    </Drawer>
  );
}
