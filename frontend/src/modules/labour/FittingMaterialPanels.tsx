import * as React from "react";
import { Check, History, Pencil, Plus, Trash2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { ConfirmDeleteDialog } from "@/components/shared/ConfirmDeleteDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { CatalogOverviewResponse } from "@/types/orders";
import type { LabourMaterialTransactionRecord } from "@/types/labour";

export type FittingCategoryGroup = "jointer" | "hook" | "holder" | "other";
export type ItemCategoryTab = "all" | "order" | FittingCategoryGroup;
export type HistoryCategoryTab = "all" | FittingCategoryGroup;

export interface FittingOptionItem {
  key: string;
  normName: string;
  name: string;
  unit: string;
  group: FittingCategoryGroup;
  isOrderItem?: boolean;
  needed: number;
  withLabour: number;
  needToGiveNow: number;
}

export function normalizeFittingKey(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").toLowerCase();
}

export function formatFittingDateTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(dt);
}

/** Classify any fitting item name into Jointers / Hooks / Holders / Other using catalog + keywords. */
export function inferFittingCategory(
  rawName: string,
  catalog?: CatalogOverviewResponse,
): FittingCategoryGroup {
  const norm = normalizeFittingKey(rawName);
  if (!norm) return "other";

  if (catalog) {
    if (
      catalog.lanyard_sizes.some(
        (sz) => normalizeFittingKey(`Jointer (${sz.name})`) === norm,
      )
    ) {
      return "jointer";
    }
    if (
      catalog.hooks.some((hk) => {
        const k = normalizeFittingKey(hk.name);
        return k === norm || `hook (${k})` === norm;
      })
    ) {
      return "hook";
    }
    if (
      catalog.holders.some((hd) => {
        const k = normalizeFittingKey(hd.name);
        return k === norm || `holder (${k})` === norm;
      })
    ) {
      return "holder";
    }
    if (catalog.accessories.some((acc) => normalizeFittingKey(acc.name) === norm)) {
      return "other";
    }
  }

  if (norm.startsWith("jointer")) return "jointer";
  if (norm.includes("hook")) return "hook";
  if (norm.includes("holder")) return "holder";
  return "other";
}

interface FittingItemsTablePanelProps {
  options: FittingOptionItem[];
  mode: "given" | "returned";
  onModeChange: (mode: "given" | "returned") => void;
  showOrderTab?: boolean;
  isSubmitting: boolean;
  onSubmitRow: (item: FittingOptionItem, qty: number) => void;
  onSubmitCustom: (name: string, qty: number) => void;
  onValidationError: (msg: string | null) => void;
  headerBadge?: React.ReactNode;
  prefillMaterialName?: string;
  prefillQuantity?: number;
}

/** Restored Fitting Items table layout with category filter pills, Give/Return toggle, + Add Other, & row inputs. */
export function FittingItemsTablePanel({
  options,
  mode,
  onModeChange,
  showOrderTab = false,
  isSubmitting,
  onSubmitRow,
  onSubmitCustom,
  onValidationError,
  headerBadge,
  prefillMaterialName,
  prefillQuantity,
}: FittingItemsTablePanelProps): React.ReactElement {
  const [categoryTab, setCategoryTab] = React.useState<ItemCategoryTab>("all");
  const [qtyMap, setQtyMap] = React.useState<Record<string, string>>({});
  const [showOtherInput, setShowOtherInput] = React.useState(false);
  const [customName, setCustomName] = React.useState("");
  const [customQty, setCustomQty] = React.useState("");
  const prefillNorm = React.useMemo(
    () => (prefillMaterialName ? normalizeFittingKey(prefillMaterialName) : ""),
    [prefillMaterialName],
  );

  React.useEffect(() => {
    if (!prefillNorm) return;
    setCategoryTab("all");
    if (typeof prefillQuantity === "number" && prefillQuantity > 0) {
      setQtyMap((prev) => ({
        ...prev,
        [prefillNorm]: String(prefillQuantity),
      }));
    }
  }, [prefillNorm, prefillQuantity]);

  const tabs = React.useMemo(() => {
    const base: Array<{ key: ItemCategoryTab; label: string }> = [
      { key: "all", label: "All" },
    ];
    if (showOrderTab) {
      base.push({ key: "order", label: "Order" });
    }
    base.push(
      { key: "jointer", label: "Jointers" },
      { key: "hook", label: "Hooks" },
      { key: "holder", label: "Holders" },
      { key: "other", label: "Other" },
    );
    return base;
  }, [showOrderTab]);

  const visibleRows = React.useMemo(() => {
    if (categoryTab === "all") return options;
    if (categoryTab === "order") return options.filter((o) => o.isOrderItem);
    return options.filter((o) => o.group === categoryTab);
  }, [options, categoryTab]);

  const handleRowSubmit = (row: FittingOptionItem) => {
    const raw = qtyMap[row.normName] ?? "";
    const qty = Number(raw.trim());
    if (!Number.isFinite(qty) || qty <= 0) {
      onValidationError(`Enter a quantity greater than 0 for ${row.name}.`);
      return;
    }
    onValidationError(null);
    onSubmitRow(row, qty);
    setQtyMap((prev) => ({ ...prev, [row.normName]: "" }));
  };

  return (
    <div
      className="flex max-h-[54%] min-h-[195px] shrink-0 flex-col overflow-hidden rounded-[3px] border border-slate-200 bg-white"
      data-testid="fitting-items-table-panel"
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/80 px-3 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-0.5 text-xs font-semibold text-slate-800">Fitting Items</span>
          {headerBadge}
          {tabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setCategoryTab(tab.key)}
              data-testid={`fitting-filter-${tab.key}`}
              className={cn(
                "rounded-[4px] px-2 py-0.5 text-[11px] font-semibold transition-colors",
                categoryTab === tab.key
                  ? "bg-slate-900 text-white"
                  : "bg-white text-slate-800 border border-slate-300 hover:bg-slate-100",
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
                onModeChange("given");
                onValidationError(null);
              }}
              data-testid="material-type-given-btn"
              className={cn(
                "rounded-[3px] px-2 py-0.5 text-[11px] font-semibold transition-colors",
                mode === "given"
                  ? "bg-blue-600 text-white shadow-2xs"
                  : "text-slate-800 hover:text-slate-950",
              )}
            >
              Give
            </button>
            <button
              type="button"
              onClick={() => {
                onModeChange("returned");
                onValidationError(null);
              }}
              data-testid="material-type-returned-btn"
              className={cn(
                "rounded-[3px] px-2 py-0.5 text-[11px] font-semibold transition-colors",
                mode === "returned"
                  ? "bg-slate-800 text-white shadow-2xs"
                  : "text-slate-800 hover:text-slate-950",
              )}
            >
              Return
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              onValidationError(null);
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
              onValidationError(null);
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
              onValidationError(null);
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
            disabled={isSubmitting}
            data-testid="submit-material-tx-btn"
            onClick={() => {
              const name = customName.trim();
              const qty = Number(customQty.trim());
              if (!name || !Number.isFinite(qty) || qty <= 0) {
                onValidationError("Enter item name and quantity.");
                return;
              }
              onValidationError(null);
              onSubmitCustom(name, qty);
              setCustomName("");
              setCustomQty("");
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
          <table className="w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 z-10 border-b border-slate-800 bg-[#111827] text-[11px] font-medium uppercase tracking-[0.04em] text-white">
              <tr>
                <th className="h-[36px] min-h-[36px] border-r border-slate-700/70 px-3 py-0 align-middle">Fitting Item</th>
                <th className="h-[36px] min-h-[36px] w-[1%] min-w-[68px] max-w-[96px] whitespace-nowrap border-r border-slate-700/70 px-2.5 py-0 text-right align-middle">Needs</th>
                <th className="h-[36px] min-h-[36px] w-[1%] min-w-[74px] max-w-[104px] whitespace-nowrap border-r border-slate-700/70 px-2.5 py-0 text-right align-middle">Has Now</th>
                <th className="h-[36px] min-h-[36px] w-[1%] min-w-[92px] max-w-[128px] whitespace-nowrap border-r border-slate-700/70 px-2.5 py-0 text-center align-middle">Status</th>
                <th className="h-[36px] min-h-[36px] w-[1%] min-w-[88px] max-w-[120px] whitespace-nowrap border-r border-slate-700/70 px-2.5 py-0 text-right align-middle">
                  {mode === "returned" ? "Return Qty" : "Give Now"}
                </th>
                <th className="h-[36px] min-h-[36px] w-[1%] min-w-[76px] max-w-[108px] whitespace-nowrap px-3 py-0 text-right align-middle">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-300">
              {visibleRows.map((row) => {
                const rawVal = qtyMap[row.normName] ?? "";
                const parsed = Number(rawVal.trim());
                const canRowSubmit = !isSubmitting && Number.isFinite(parsed) && parsed > 0;
                const slug = row.normName.replace(/[^a-z0-9]+/g, "-");

                return (
                  <tr key={row.key} className="hover:bg-slate-50/70">
                    <td className="px-3 py-1.5 font-medium text-slate-900">
                      <span>{row.name}</span>
                      {row.isOrderItem ? (
                        <Badge variant="default" className="ml-1.5 text-[9.5px]">
                          Order
                        </Badge>
                      ) : null}
                    </td>
                    <td className="px-2 py-1.5 text-right text-slate-700 tabular-nums">
                      {row.needed > 0 ? row.needed.toLocaleString("en-IN") : "—"}
                    </td>
                    <td
                      className={cn(
                        "px-2 py-1.5 text-right font-semibold tabular-nums",
                        row.withLabour > 0 ? "text-blue-700" : "text-slate-500",
                      )}
                    >
                      {row.withLabour.toLocaleString("en-IN")}
                    </td>
                    <td className="px-2 py-1.5 text-center whitespace-nowrap">
                      {row.needToGiveNow > 0 ? (
                        <Badge variant="warning">
                          Need {row.needToGiveNow.toLocaleString("en-IN")}
                        </Badge>
                      ) : row.needed > 0 ? (
                        <Badge variant="success">Covered</Badge>
                      ) : row.withLabour > 0 ? (
                        <Badge variant="success">In Stock</Badge>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="px-2 py-1.5 text-right">
                      <Input
                        type="number"
                        min={1}
                        placeholder={
                          mode === "given" && row.needToGiveNow > 0
                            ? String(row.needToGiveNow)
                            : "0"
                        }
                        value={rawVal}
                        onChange={(e) => {
                          onValidationError(null);
                          setQtyMap((prev) => ({
                            ...prev,
                            [row.normName]: e.target.value,
                          }));
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && canRowSubmit) {
                            e.preventDefault();
                            handleRowSubmit(row);
                          }
                        }}
                        data-testid={`fitting-row-qty-${slug}`}
                        aria-label={`${mode === "returned" ? "Return" : "Give"} ${row.name}`}
                        className="ml-auto h-7 w-20 text-right font-mono text-xs tabular-nums"
                      />
                    </td>
                    <td className="px-3 py-1.5 text-right whitespace-nowrap">
                      <Button
                        type="button"
                        size="sm"
                        variant={canRowSubmit ? "default" : "outline"}
                        disabled={!canRowSubmit}
                        onClick={() => handleRowSubmit(row)}
                        data-testid={`fitting-row-submit-${slug}`}
                        className="h-7 px-2.5 text-[11px] font-semibold"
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
  );
}

interface FittingHistoryPanelProps {
  labourerName: string;
  transactions: LabourMaterialTransactionRecord[];
  options: FittingOptionItem[];
  catalog?: CatalogOverviewResponse;
  onRequestEditTx: (tx: LabourMaterialTransactionRecord) => void;
  onRequestDeleteTx: (tx: LabourMaterialTransactionRecord) => void;
  testId?: string;
}

const HISTORY_TABS: ReadonlyArray<{ key: HistoryCategoryTab; label: string }> = [
  { key: "all", label: "All" },
  { key: "jointer", label: "Jointers" },
  { key: "hook", label: "Hooks" },
  { key: "holder", label: "Holders" },
  { key: "other", label: "Other" },
];

/** Bottom History + live balance summary without Order column, with PIN-protected Edit Qty & Delete. */
export function FittingHistoryPanel({
  labourerName,
  transactions,
  options,
  catalog,
  onRequestEditTx,
  onRequestDeleteTx,
  testId = "labour-drawer-past-history-section",
}: FittingHistoryPanelProps): React.ReactElement {
  const [categoryTab, setCategoryTab] = React.useState<HistoryCategoryTab>("all");

  const filteredTransactions = React.useMemo(() => {
    if (categoryTab === "all") return transactions;
    return transactions.filter(
      (tx) => inferFittingCategory(tx.material_name, catalog) === categoryTab,
    );
  }, [transactions, categoryTab, catalog]);

  const summaryItems = React.useMemo(() => {
    const orderReqs = options.filter((o) => o.isOrderItem || o.needed > 0);
    const source =
      orderReqs.length > 0 ? orderReqs : options.filter((o) => o.withLabour > 0);
    if (categoryTab === "all") return source;
    return source.filter((o) => o.group === categoryTab);
  }, [options, categoryTab]);

  const hasOrderChecklist = options.some((o) => o.isOrderItem || o.needed > 0);

  return (
    <div
      className="flex min-h-[200px] flex-1 flex-col overflow-hidden rounded-[3px] border border-slate-200 bg-white"
      data-testid={testId}
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/80 px-3 py-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
            <History className="h-3.5 w-3.5 text-slate-500" />
            Past History ({filteredTransactions.length}
            {categoryTab !== "all" ? `/${transactions.length}` : ""})
          </span>
          <span className="text-[11px] font-medium text-slate-500">&middot; {labourerName}</span>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {HISTORY_TABS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setCategoryTab(tab.key)}
              data-testid={`history-filter-${tab.key}`}
              className={cn(
                "rounded-[4px] px-2 py-0.5 text-[11px] font-semibold transition-colors",
                categoryTab === tab.key
                  ? "bg-slate-900 text-white"
                  : "bg-white text-slate-800 border border-slate-300 hover:bg-slate-100",
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {summaryItems.length > 0 ? (
        <div
          className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-slate-100 bg-slate-50/40 px-3 py-2 text-[11px]"
          data-testid="history-balance-summary"
        >
          <span className="font-semibold text-slate-600">
            {hasOrderChecklist ? "Items Status:" : "With Worker Now:"}
          </span>
          {summaryItems.map((item) => {
            const isComplete = item.needed > 0 && item.needToGiveNow === 0;
            const isMissing = item.needed > 0 && item.needToGiveNow > 0;
            return (
              <span
                key={item.key}
                className={cn(
                  "inline-flex items-center gap-1 rounded-[4px] border px-2 py-0.5 font-medium tabular-nums",
                  isComplete
                    ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                    : isMissing
                      ? "border-amber-300 bg-amber-50 text-amber-900"
                      : "border-blue-200 bg-blue-50 text-blue-800",
                )}
              >
                {isComplete ? <Check className="h-3 w-3 shrink-0" /> : null}
                <span>{item.name}:</span>
                {item.needed > 0 ? (
                  <strong>
                    {item.withLabour.toLocaleString("en-IN")}/{item.needed.toLocaleString("en-IN")}
                  </strong>
                ) : (
                  <strong>{item.withLabour.toLocaleString("en-IN")} {item.unit}</strong>
                )}
              </span>
            );
          })}
        </div>
      ) : null}

      {filteredTransactions.length === 0 ? (
        <div className="flex flex-1 items-center justify-center p-5 text-xs text-slate-500">
          {transactions.length === 0
            ? `No fitting items recorded yet for ${labourerName}.`
            : "No history entries in this category."}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 z-10 border-b border-slate-800 bg-[#111827] text-[11px] font-medium uppercase tracking-[0.04em] text-white">
              <tr>
                <th className="h-[36px] min-h-[36px] w-[1%] min-w-[122px] max-w-[165px] whitespace-nowrap border-r border-slate-700/70 px-3 py-0 align-middle">When</th>
                <th className="h-[36px] min-h-[36px] border-r border-slate-700/70 px-2.5 py-0 align-middle">Item</th>
                <th className="h-[36px] min-h-[36px] w-[1%] min-w-[80px] max-w-[112px] whitespace-nowrap border-r border-slate-700/70 px-2.5 py-0 align-middle">Type</th>
                <th className="h-[36px] min-h-[36px] w-[1%] min-w-[80px] max-w-[112px] whitespace-nowrap border-r border-slate-700/70 px-2.5 py-0 text-right align-middle">Qty</th>
                <th className="h-[36px] min-h-[36px] w-[1%] min-w-[74px] max-w-[104px] whitespace-nowrap px-2.5 py-0 text-center align-middle">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-300">
              {filteredTransactions.map((tx) => (
                <tr key={tx.id} className="hover:bg-slate-50/50">
                  <td className="px-3 py-1.5 text-[11.5px] text-slate-500 whitespace-nowrap tabular-nums">
                    {formatFittingDateTime(tx.recorded_at)}
                  </td>
                  <td className="px-2.5 py-1.5 font-medium text-slate-900">
                    {tx.material_name}
                  </td>
                  <td className="px-2 py-1.5 whitespace-nowrap">
                    <Badge variant={tx.transaction_type === "given" ? "default" : "neutral"}>
                      {tx.transaction_type === "given" ? "Given" : "Returned"}
                    </Badge>
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono font-medium text-slate-800 whitespace-nowrap tabular-nums">
                    {tx.transaction_type === "given" ? "+" : "−"}
                    {tx.quantity.toLocaleString("en-IN")} {tx.unit}
                  </td>
                  <td className="px-2 py-1.5 text-center whitespace-nowrap">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onRequestEditTx(tx)}
                        title="Edit quantity"
                        aria-label={`Edit ${tx.material_name} quantity`}
                        data-testid={`give-drawer-edit-tx-${tx.id}`}
                        className="inline-flex h-6 w-6 items-center justify-center rounded-[4px] text-slate-500 hover:bg-blue-50 hover:text-blue-700"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onRequestDeleteTx(tx)}
                        title="Delete entry"
                        aria-label={`Delete ${tx.material_name} entry`}
                        data-testid={`give-drawer-delete-tx-${tx.id}`}
                        className="inline-flex h-6 w-6 items-center justify-center rounded-[4px] text-slate-400 hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

interface MaterialTxActionModalsProps {
  labourerName: string;
  editingTx: LabourMaterialTransactionRecord | null;
  editQtyText: string;
  onEditQtyChange: (val: string) => void;
  onCloseEdit: () => void;
  isEditPending: boolean;
  editError: string | null;
  onConfirmEdit: (newQty: number) => void;
  deletingTx: LabourMaterialTransactionRecord | null;
  onCloseDelete: () => void;
  isDeletePending: boolean;
  deleteError: string | null;
  onConfirmDelete: (txId: string) => void;
  editTestId?: string;
  deleteTestId?: string;
}

/** Shared PIN-gated Edit Quantity and Delete dialogs for fitting history entries. */
export function MaterialTxActionModals({
  labourerName,
  editingTx,
  editQtyText,
  onEditQtyChange,
  onCloseEdit,
  isEditPending,
  editError,
  onConfirmEdit,
  deletingTx,
  onCloseDelete,
  isDeletePending,
  deleteError,
  onConfirmDelete,
  editTestId = "edit-material-tx-confirm-dialog",
  deleteTestId = "delete-material-tx-confirm-dialog",
}: MaterialTxActionModalsProps): React.ReactElement {
  const parsedEditQty = Number(editQtyText.trim());
  const isEditValid = Number.isFinite(parsedEditQty) && parsedEditQty > 0;

  return (
    <>
      <ConfirmDeleteDialog
        open={Boolean(editingTx)}
        onOpenChange={(open) => {
          if (!open) onCloseEdit();
        }}
        title="Edit Entry Quantity"
        description="Update the recorded quantity for this fitting item entry?"
        details={
          editingTx
            ? [
                { label: "Labourer", value: labourerName },
                { label: "Item", value: editingTx.material_name },
                {
                  label: "Current Qty",
                  value: `${editingTx.quantity.toLocaleString("en-IN")} ${editingTx.unit}`,
                },
              ]
            : undefined
        }
        warningNote="Enter the new quantity and confirm with the 6-digit PIN."
        confirmLabel="Update Quantity"
        pendingLabel="Updating..."
        requirePin
        icon="save"
        actionTone="primary"
        isPending={isEditPending}
        confirmDisabled={!isEditValid}
        errorMessage={editError}
        onConfirm={() => {
          if (editingTx && isEditValid) {
            onConfirmEdit(parsedEditQty);
          }
        }}
        testId={editTestId}
      >
        <div className="space-y-1">
          <label
            htmlFor="edit-material-qty-input"
            className="block text-[11.5px] font-semibold text-slate-700"
          >
            New Quantity ({editingTx?.unit || "pcs"})
          </label>
          <Input
            id="edit-material-qty-input"
            type="number"
            min={1}
            value={editQtyText}
            onChange={(e) => onEditQtyChange(e.target.value)}
            data-testid="edit-material-qty-input"
            className="h-9 font-mono text-xs font-semibold tabular-nums"
          />
        </div>
      </ConfirmDeleteDialog>

      <ConfirmDeleteDialog
        open={Boolean(deletingTx)}
        onOpenChange={(open) => {
          if (!open) onCloseDelete();
        }}
        title="Delete Entry"
        description="Delete this fitting item record? Stock balance updates automatically."
        details={
          deletingTx
            ? [
                { label: "Labourer", value: labourerName },
                { label: "Item", value: deletingTx.material_name },
                {
                  label: "Type",
                  value: deletingTx.transaction_type === "given" ? "Given" : "Returned",
                },
                {
                  label: "Quantity",
                  value: `${deletingTx.quantity.toLocaleString("en-IN")} ${deletingTx.unit}`,
                },
              ]
            : undefined
        }
        confirmLabel="Delete Entry"
        pendingLabel="Deleting..."
        requirePin
        isPending={isDeletePending}
        errorMessage={deleteError}
        onConfirm={() => {
          if (deletingTx) {
            onConfirmDelete(deletingTx.id);
          }
        }}
        testId={deleteTestId}
      />
    </>
  );
}
