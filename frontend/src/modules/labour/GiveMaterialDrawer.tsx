import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle } from "lucide-react";
import { catalogService } from "@/services/catalogService";
import { labourService } from "@/services/labourService";
import { ApiClientError } from "@/services/apiClient";
import { useUiShellStore } from "@/hooks/useToastStore";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { Select } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { ConfirmDeleteDialog } from "@/components/shared/ConfirmDeleteDialog";
import {
  FittingHistoryPanel,
  GiveFittingDropdownCard,
  inferFittingCategory,
  normalizeFittingKey,
  type FittingCategoryGroup,
  type FittingOptionItem,
} from "@/modules/labour/FittingMaterialPanels";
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
  const [selectedItemKey, setSelectedItemKey] = React.useState("");
  const [qtyText, setQtyText] = React.useState("");
  const [customName, setCustomName] = React.useState("");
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
    setCustomName("");
    if (prefill?.materialName) {
      setSelectedItemKey(normalizeFittingKey(prefill.materialName));
      setQtyText(prefill.quantity && prefill.quantity > 0 ? String(prefill.quantity) : "");
    } else {
      setSelectedItemKey("");
      setQtyText("");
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
    onSuccess: (res) => {
      setErrorMsg(null);
      setCustomName("");
      setQtyText("");
      if (selectedItemKey === "__other__") {
        setSelectedItemKey("");
      }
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

  const fittingOptions = React.useMemo<FittingOptionItem[]>(() => {
    const balances = (materialsData?.balances || effectiveLabourer?.material_balances || []).filter(
      (b) => !normalizeFittingKey(b.name).startsWith("printed lanyards"),
    );

    const balanceByNorm = new Map<string, (typeof balances)[number]>();
    for (const b of balances) {
      balanceByNorm.set(normalizeFittingKey(b.name), b);
    }

    const rowMap = new Map<string, FittingOptionItem>();

    const addOrMergeRow = (name: string, unit: string, group: FittingCategoryGroup) => {
      const norm = normalizeFittingKey(name);
      if (!norm || norm.startsWith("printed lanyards") || rowMap.has(norm)) return;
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

    for (const b of balances) {
      const norm = normalizeFittingKey(b.name);
      if (rowMap.has(norm)) continue;
      addOrMergeRow(b.name, b.unit, inferFittingCategory(b.name, catalog));
    }

    if (prefill?.materialName) {
      const pNorm = normalizeFittingKey(prefill.materialName);
      if (pNorm && !rowMap.has(pNorm)) {
        addOrMergeRow(
          prefill.materialName,
          prefill.unit || "pcs",
          inferFittingCategory(prefill.materialName, catalog),
        );
      }
    }

    const groupOrder: Record<FittingCategoryGroup, number> = {
      jointer: 0,
      hook: 1,
      holder: 2,
      other: 3,
    };

    return Array.from(rowMap.values()).sort((a, b) => {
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

  const historyTransactions = React.useMemo(
    () =>
      (materialsData?.transactions || []).filter(
        (tx) =>
          tx.transaction_type !== "used" &&
          !normalizeFittingKey(tx.material_name).startsWith("printed lanyards"),
      ),
    [materialsData?.transactions],
  );

  const selectItem = (nextKey: string, targetMode = mode) => {
    setErrorMsg(null);
    setSelectedItemKey(nextKey);
    if (!nextKey || nextKey === "__other__") {
      setQtyText("");
      return;
    }
    const match = fittingOptions.find((opt) => opt.normName === nextKey);
    if (!match) {
      setQtyText("");
      return;
    }
    if (targetMode === "given") {
      setQtyText(match.needToGiveNow > 0 ? String(match.needToGiveNow) : "");
    } else {
      setQtyText(match.withLabour > 0 ? String(match.withLabour) : "");
    }
  };

  const handleSubmit = () => {
    const qty = Number(qtyText.trim());
    if (!Number.isFinite(qty) || qty <= 0) {
      setErrorMsg("Enter a quantity greater than 0.");
      return;
    }
    if (selectedItemKey === "__other__") {
      const name = customName.trim();
      if (!name) {
        setErrorMsg("Enter custom fitting item name.");
        return;
      }
      setErrorMsg(null);
      materialMutation.mutate({
        material_name: name,
        unit: "pcs",
        quantity: qty,
        transaction_type: mode,
      });
      return;
    }
    const item = fittingOptions.find((opt) => opt.normName === selectedItemKey);
    if (!item) {
      setErrorMsg("Select a fitting item first.");
      return;
    }
    setErrorMsg(null);
    materialMutation.mutate({
      material_name: item.name,
      unit: item.unit,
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
        description="Pick a fitting item and quantity to give or return — works with or without an assigned order."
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
                    setSelectedItemKey("");
                    setQtyText("");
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
              <GiveFittingDropdownCard
                options={fittingOptions}
                selectedKey={selectedItemKey}
                onSelectKey={(k) => selectItem(k)}
                qtyText={qtyText}
                onQtyChange={(val) => {
                  setErrorMsg(null);
                  setQtyText(val);
                }}
                mode={mode}
                onModeChange={(nextMode) => {
                  setMode(nextMode);
                  setErrorMsg(null);
                  if (selectedItemKey && selectedItemKey !== "__other__") {
                    selectItem(selectedItemKey, nextMode);
                  }
                }}
                customName={customName}
                onCustomNameChange={(val) => {
                  setErrorMsg(null);
                  setCustomName(val);
                }}
                isSubmitting={materialMutation.isPending}
                onSubmit={handleSubmit}
              />

              <FittingHistoryPanel
                labourerName={effectiveLabourer?.name || "Labourer"}
                transactions={historyTransactions}
                options={fittingOptions}
                catalog={catalog}
                onSelectItemFromSummary={(normName) => selectItem(normName)}
                onRequestDeleteTx={(tx) => {
                  setDeleteTxError(null);
                  setDeletingTx(tx);
                }}
                testId="labour-drawer-past-history-section"
              />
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
