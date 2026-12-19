import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, History, Plus, Trash2, X } from "lucide-react";
import { catalogService } from "@/services/catalogService";
import { labourService } from "@/services/labourService";
import { ApiClientError } from "@/services/apiClient";
import { useUiShellStore } from "@/hooks/useToastStore";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { ConfirmDeleteDialog } from "@/components/shared/ConfirmDeleteDialog";
import type { LabourMaterialTransactionRecord, LabourerRecord } from "@/types/labour";

export interface MaterialPrefill {
  materialName?: string;
  unit?: string;
  quantity?: number;
  transactionType?: "given" | "returned";
  notes?: string;
}

interface GiveMaterialDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  labourer: LabourerRecord | null;
  labourers?: LabourerRecord[];
  prefill?: MaterialPrefill | null;
}

type ItemCategoryTab = "all" | "jointer" | "hook" | "holder" | "other";

interface FittingTableRow {
  key: string;
  normName: string;
  name: string;
  unit: string;
  group: Exclude<ItemCategoryTab, "all">;
  needed: number;
  withLabour: number;
  needToGiveNow: number;
}

function normalizeName(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").toLowerCase();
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

export function GiveMaterialDrawer({
  open,
  onOpenChange,
  labourer,
  labourers = [],
  prefill,
}: GiveMaterialDrawerProps): React.ReactElement | null {
  const queryClient = useQueryClient();
  const addToast = useUiShellStore((state) => state.addToast);

  const [selectedLabourerId, setSelectedLabourerId] = React.useState("");
  const [mode, setMode] = React.useState<"given" | "returned">("given");
  const [categoryTab, setCategoryTab] = React.useState<ItemCategoryTab>("all");
  const [qtyMap, setQtyMap] = React.useState<Record<string, string>>({});
  const [showOtherInput, setShowOtherInput] = React.useState(false);
  const [customName, setCustomName] = React.useState("");
  const [customQty, setCustomQty] = React.useState("");
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [deletingTx, setDeletingTx] = React.useState<LabourMaterialTransactionRecord | null>(null);
  const [deleteTxError, setDeleteTxError] = React.useState<string | null>(null);

  const effectiveLabourer = React.useMemo(() => {
    if (labourer) return labourer;
    if (!selectedLabourerId) return null;
    return labourers.find((l) => l.id === selectedLabourerId) || null;
  }, [labourer, labourers, selectedLabourerId]);

  const effectiveLabourerId = effectiveLabourer?.id || "";

  const { data: catalog } = useQuery({
    queryKey: ["catalog", "overview"],
    queryFn: () => catalogService.getCatalogOverview(),
    enabled: open,
  });

  const { data: materialsData, isLoading: isMaterialsLoading } = useQuery({
    queryKey: ["labourers", "materials", effectiveLabourerId],
    queryFn: () => labourService.getLabourerMaterials(effectiveLabourerId),
    enabled: Boolean(open && effectiveLabourerId),
  });

  const lastInitKeyRef = React.useRef("");

  React.useEffect(() => {
    if (!open) {
      lastInitKeyRef.current = "";
      return;
    }
    const initKey = `${labourer?.id || "__toolbar__"}:${prefill?.materialName || ""}:${prefill?.transactionType || ""}:${prefill?.quantity ?? ""}`;
    if (lastInitKeyRef.current === initKey) return;
    lastInitKeyRef.current = initKey;

    setErrorMsg(null);
    setSelectedLabourerId(labourer?.id || labourers[0]?.id || "");
    setMode(prefill?.transactionType || "given");
    setCategoryTab("all");
    setShowOtherInput(false);
    setCustomName("");
    setCustomQty("");
    if (prefill?.materialName && prefill.quantity && prefill.quantity > 0) {
      setQtyMap({ [normalizeName(prefill.materialName)]: String(prefill.quantity) });
    } else {
      setQtyMap({});
    }
  }, [open, prefill, labourer?.id, labourers]);

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ["labourers"] });
    void queryClient.invalidateQueries({ queryKey: ["labour"] });
    void queryClient.invalidateQueries({ queryKey: ["orders"] });
    void queryClient.invalidateQueries({ queryKey: ["production"] });
  };

  const materialMutation = useMutation({
    mutationFn: (payload: {
      material_name: string;
      unit?: string;
      quantity: number;
      transaction_type: "given" | "returned";
    }) => {
      if (!effectiveLabourerId) {
        throw new Error("Select a labourer first.");
      }
      return labourService.recordLabourerMaterial(effectiveLabourerId, {
        material_name: payload.material_name,
        unit: payload.unit || "pcs",
        quantity: payload.quantity,
        transaction_type: payload.transaction_type,
        notes: "",
        production_job: null,
      });
    },
    onSuccess: (res, vars) => {
      setErrorMsg(null);
      setCustomName("");
      setCustomQty("");
      setShowOtherInput(false);
      const norm = normalizeName(vars.material_name);
      setQtyMap((prev) => {
        const next = { ...prev };
        delete next[norm];
        return next;
      });
      void queryClient.invalidateQueries({
        queryKey: ["labourers", "materials", effectiveLabourerId],
      });
      invalidateAll();
      addToast({
        title:
          res.transaction.transaction_type === "returned"
            ? "Return Recorded"
            : "Fitting Item Given",
        description: `${effectiveLabourer?.name || "Labourer"}: ${res.transaction.quantity.toLocaleString("en-IN")} ${res.transaction.unit} ${res.transaction.material_name}`,
        variant: "success",
      });
    },
    onError: (err) => {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Could not record material entry.",
      );
    },
  });

  const deleteTxMutation = useMutation({
    mutationFn: (txId: string) => labourService.deleteLabourerMaterial(effectiveLabourerId, txId),
    onSuccess: () => {
      setDeletingTx(null);
      setDeleteTxError(null);
      void queryClient.invalidateQueries({
        queryKey: ["labourers", "materials", effectiveLabourerId],
      });
      invalidateAll();
      addToast({ title: "Material Entry Deleted", variant: "success" });
    },
    onError: (err) => {
      setDeleteTxError(
        err instanceof ApiClientError ? err.message : "Could not delete material entry.",
      );
    },
  });

  const fittingRows = React.useMemo<FittingTableRow[]>(() => {
    const balances = (materialsData?.balances || effectiveLabourer?.material_balances || []).filter(
      (b) => !normalizeName(b.name).startsWith("printed lanyards"),
    );

    const balanceByNorm = new Map<string, (typeof balances)[number]>();
    for (const b of balances) {
      balanceByNorm.set(normalizeName(b.name), b);
    }

    const rowMap = new Map<string, FittingTableRow>();

    const addOrMergeRow = (
      name: string,
      unit: string,
      group: Exclude<ItemCategoryTab, "all">,
    ) => {
      const norm = normalizeName(name);
      if (!norm || norm.startsWith("printed lanyards")) return;
      const existing = rowMap.get(norm);
      if (existing) return;
      const bal = balanceByNorm.get(norm);
      const needed = bal?.required_quantity ?? 0;
      const withLabour = bal?.on_hand_quantity ?? 0;
      const needToGiveNow = bal?.more_to_give_quantity ?? Math.max(0, needed - withLabour);
      rowMap.set(norm, {
        key: bal?.key || `${group}:${norm}`,
        normName: norm,
        name: bal?.name || name,
        unit: bal?.unit || unit || "pcs",
        group,
        needed,
        withLabour,
        needToGiveNow,
      });
    };

    if (catalog) {
      for (const sz of catalog.lanyard_sizes) {
        addOrMergeRow(`Jointer (${sz.name})`, "pcs", "jointer");
      }
      for (const hk of catalog.hooks) {
        addOrMergeRow(hk.name, "pcs", "hook");
      }
      for (const hd of catalog.holders) {
        addOrMergeRow(hd.name, "pcs", "holder");
      }
      for (const acc of catalog.accessories) {
        addOrMergeRow(acc.name, "pcs", "other");
      }
    }

    // Include any balance items not already in catalog (e.g. custom items or historical specs)
    for (const b of balances) {
      const norm = normalizeName(b.name);
      if (rowMap.has(norm)) continue;
      const inferredGroup: Exclude<ItemCategoryTab, "all"> = norm.startsWith("jointer")
        ? "jointer"
        : norm.includes("hook")
          ? "hook"
          : norm.includes("holder")
            ? "holder"
            : "other";
      addOrMergeRow(b.name, b.unit, inferredGroup);
    }

    // If prefill names an item not yet in list, include it cleanly
    if (prefill?.materialName) {
      const pNorm = normalizeName(prefill.materialName);
      if (pNorm && !rowMap.has(pNorm)) {
        addOrMergeRow(prefill.materialName, prefill.unit || "pcs", "other");
      }
    }

    const groupOrder: Record<Exclude<ItemCategoryTab, "all">, number> = {
      jointer: 0,
      hook: 1,
      holder: 2,
      other: 3,
    };

    const prefillNorm = prefill?.materialName ? normalizeName(prefill.materialName) : "";

    return Array.from(rowMap.values()).sort((a, b) => {
      if (prefillNorm) {
        if (a.normName === prefillNorm && b.normName !== prefillNorm) return -1;
        if (b.normName === prefillNorm && a.normName !== prefillNorm) return 1;
      }
      // Items with shortfalls come first, then items currently held, then catalog order
      if (a.needToGiveNow > 0 && b.needToGiveNow <= 0) return -1;
      if (b.needToGiveNow > 0 && a.needToGiveNow <= 0) return 1;
      if (a.needToGiveNow !== b.needToGiveNow) return b.needToGiveNow - a.needToGiveNow;
      if (a.withLabour > 0 && b.withLabour <= 0) return -1;
      if (b.withLabour > 0 && a.withLabour <= 0) return 1;
      if (groupOrder[a.group] !== groupOrder[b.group]) {
        return groupOrder[a.group] - groupOrder[b.group];
      }
      return a.name.localeCompare(b.name);
    });
  }, [catalog, materialsData?.balances, effectiveLabourer?.material_balances, prefill]);

  const visibleRows = React.useMemo(() => {
    if (categoryTab === "all") return fittingRows;
    return fittingRows.filter((r) => r.group === categoryTab);
  }, [fittingRows, categoryTab]);

  const historyTransactions = React.useMemo(
    () =>
      (materialsData?.transactions || []).filter(
        (tx) =>
          tx.transaction_type !== "used" &&
          !normalizeName(tx.material_name).startsWith("printed lanyards"),
      ),
    [materialsData?.transactions],
  );

  const handleRowSubmit = (row: FittingTableRow, rawVal: string) => {
    const qty = Number(rawVal.trim());
    if (!Number.isFinite(qty) || qty <= 0) {
      setErrorMsg(`Enter a quantity greater than 0 for ${row.name}.`);
      return;
    }
    setErrorMsg(null);
    materialMutation.mutate({
      material_name: row.name,
      unit: row.unit,
      quantity: qty,
      transaction_type: mode,
    });
  };

  if (!open && !labourer && labourers.length === 0) return null;

  return (
    <>
      <Drawer
        open={open}
        onOpenChange={onOpenChange}
        title={
          effectiveLabourer
            ? `Give Fitting Items — ${effectiveLabourer.name}`
            : "Give Fitting Items"
        }
        description="Give or return any fitting item directly — works with or without an assigned order."
        size="lg"
        footer={
          <div className="flex items-center justify-end">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onOpenChange(false)}
              data-testid="give-material-done-btn"
            >
              Done
            </Button>
          </div>
        }
      >
        <div className="flex h-full min-h-0 flex-col gap-3">
          {errorMsg ? (
            <div
              className="flex shrink-0 items-start gap-2 rounded-[4px] border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
              role="alert"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          ) : null}

          {/* Optional Labourer Switcher when opened from top bar */}
          {!labourer ? (
            <div className="flex shrink-0 items-center gap-2.5 rounded-[6px] border border-slate-200 bg-slate-50/75 px-3 py-2">
              <label
                htmlFor="material-labourer-select"
                className="shrink-0 text-xs font-semibold text-slate-700"
              >
                Labourer
              </label>
              <div className="min-w-0 flex-1">
                <Select
                  id="material-labourer-select"
                  value={selectedLabourerId}
                  onChange={(e) => {
                    setSelectedLabourerId(e.target.value);
                    setQtyMap({});
                    setErrorMsg(null);
                  }}
                  data-testid="material-labourer-select"
                  className="h-8 bg-white text-xs"
                >
                  <option value="">Choose labourer...</option>
                  {labourers.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                      {l.contact_number ? ` (${l.contact_number})` : ""}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
          ) : null}

          {!effectiveLabourerId ? (
            <div className="flex flex-1 items-center justify-center rounded-[6px] border border-dashed border-slate-200 bg-slate-50/50 p-8 text-xs text-slate-500">
              Select a labourer above to give fitting items and view history.
            </div>
          ) : isMaterialsLoading ? (
            <div className="py-10 text-center">
              <Spinner label={`Loading ${effectiveLabourer?.name || "labourer"}'s records...`} />
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col gap-3">
              {/* TOP: Simple Fitting Items Table */}
              <div className="flex max-h-[54%] min-h-[200px] shrink-0 flex-col overflow-hidden rounded-[6px] border border-slate-200 bg-white">
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/80 px-3 py-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="mr-1 text-xs font-semibold text-slate-800">
                      Fitting Items
                    </span>
                    {(
                      [
                        { key: "all", label: "All" },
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
                          setErrorMsg(null);
                        }}
                        data-testid="material-type-given-btn"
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
                          setErrorMsg(null);
                        }}
                        data-testid="material-type-returned-btn"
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
                        setErrorMsg(null);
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
                        setErrorMsg(null);
                        setCustomName(e.target.value);
                      }}
                      placeholder="Other item name (e.g. Reel, Clip, Roll)..."
                      className="h-8 bg-white text-xs"
                      data-testid="material-name-input"
                    />
                    <Input
                      type="number"
                      min={1}
                      value={customQty}
                      onChange={(e) => {
                        setErrorMsg(null);
                        setCustomQty(e.target.value);
                      }}
                      placeholder="Qty"
                      className="h-8 w-full bg-white text-right font-mono text-xs tabular-nums"
                      data-testid="material-qty-input"
                    />
                    <Button
                      type="button"
                      size="sm"
                      className="h-8 px-3"
                      disabled={materialMutation.isPending}
                      data-testid="submit-material-tx-btn"
                      onClick={() => {
                        const name = customName.trim();
                        const qty = Number(customQty.trim());
                        if (!name || !Number.isFinite(qty) || qty <= 0) {
                          setErrorMsg("Enter item name and quantity.");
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
                  {visibleRows.length === 0 ? (
                    <div className="px-4 py-6 text-center text-xs text-slate-500">
                      No items in this category. Click <strong>Add Other</strong> to give a custom item.
                    </div>
                  ) : (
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
                          const rawVal = qtyMap[row.normName] ?? defaultVal;
                          const parsedQty = Number(rawVal.trim());
                          const canSubmit = Number.isFinite(parsedQty) && parsedQty > 0;
                          return (
                            <tr
                              key={row.key}
                              className="hover:bg-slate-50/50"
                              data-testid={`give-item-row-${row.normName}`}
                            >
                              <td className="px-3 py-1.5 font-medium text-slate-900">
                                {row.name}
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
                                  onChange={(e) => {
                                    setErrorMsg(null);
                                    setQtyMap((prev) => ({
                                      ...prev,
                                      [row.normName]: e.target.value,
                                    }));
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter" && canSubmit && !materialMutation.isPending) {
                                      e.preventDefault();
                                      handleRowSubmit(row, rawVal);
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
                                  onClick={() => handleRowSubmit(row, rawVal)}
                                >
                                  {mode === "returned" ? "Return" : "Give"}
                                </Button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>

              {/* BOTTOM: Scrollable Past History Table */}
              <div
                className="flex min-h-[160px] flex-1 flex-col overflow-hidden rounded-[6px] border border-slate-200 bg-white"
                data-testid="labour-drawer-past-history-section"
              >
                <div className="flex shrink-0 items-center justify-between border-b border-slate-200 bg-slate-50/80 px-3 py-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                    <History className="h-3.5 w-3.5 text-slate-500" />
                    Past History ({historyTransactions.length})
                  </span>
                  <span className="text-[11px] font-medium text-slate-500">
                    {effectiveLabourer?.name}
                  </span>
                </div>

                {historyTransactions.length === 0 ? (
                  <div className="flex flex-1 items-center justify-center p-5 text-xs text-slate-500">
                    No fitting items recorded yet for {effectiveLabourer?.name}.
                  </div>
                ) : (
                  <div className="min-h-0 flex-1 overflow-y-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">
                        <tr>
                          <th className="w-[124px] px-3 py-2">When</th>
                          <th className="px-2.5 py-2">Item</th>
                          <th className="w-[78px] px-2 py-2">Type</th>
                          <th className="w-[88px] px-2 py-2 text-right">Qty</th>
                          <th className="w-[88px] px-2.5 py-2 text-right">Order</th>
                          <th className="w-9 px-2 py-2 text-center">
                            <span className="sr-only">Delete</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {historyTransactions.map((tx) => (
                          <tr key={tx.id} className="hover:bg-slate-50/50">
                            <td className="px-3 py-1.5 text-[11.5px] text-slate-500 whitespace-nowrap tabular-nums">
                              {formatShortDateTime(tx.recorded_at)}
                            </td>
                            <td className="px-2.5 py-1.5 font-medium text-slate-900">
                              {tx.material_name}
                            </td>
                            <td className="px-2 py-1.5 whitespace-nowrap">
                              <Badge
                                variant={
                                  tx.transaction_type === "given" ? "default" : "neutral"
                                }
                              >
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
                                data-testid={`give-drawer-delete-tx-${tx.id}`}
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
            </div>
          )}
        </div>
      </Drawer>

      <ConfirmDeleteDialog
        open={Boolean(deletingTx)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setDeletingTx(null);
            setDeleteTxError(null);
          }
        }}
        title="Delete Material Entry"
        description="Are you sure you want to delete this fitting item record? This will adjust the labourer's current material balance."
        details={
          deletingTx
            ? [
                { label: "Labourer", value: effectiveLabourer?.name || "Labourer" },
                { label: "Item", value: deletingTx.material_name },
                {
                  label: "Type",
                  value: deletingTx.transaction_type === "given" ? "Given" : "Returned",
                },
                {
                  label: "Quantity",
                  value: `${deletingTx.quantity.toLocaleString("en-IN")} ${deletingTx.unit}`,
                },
                { label: "Order", value: deletingTx.order_number || "General" },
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
        testId="give-drawer-delete-confirm-dialog"
      />
    </>
  );
}
