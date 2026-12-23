import * as React from "react";
import { Check, History, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import type { CatalogOverviewResponse } from "@/types/orders";
import type { LabourMaterialTransactionRecord } from "@/types/labour";

export type FittingCategoryGroup = "jointer" | "hook" | "holder" | "other";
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

interface GiveFittingDropdownCardProps {
  options: FittingOptionItem[];
  selectedKey: string;
  onSelectKey: (nextKey: string) => void;
  qtyText: string;
  onQtyChange: (val: string) => void;
  mode: "given" | "returned";
  onModeChange: (mode: "given" | "returned") => void;
  customName: string;
  onCustomNameChange: (val: string) => void;
  isSubmitting: boolean;
  onSubmit: () => void;
  headerBadge?: React.ReactNode;
}

/** Compact single-row Give/Return fitting item form with item dropdown & quantity (no category filters). */
export function GiveFittingDropdownCard({
  options,
  selectedKey,
  onSelectKey,
  qtyText,
  onQtyChange,
  mode,
  onModeChange,
  customName,
  onCustomNameChange,
  isSubmitting,
  onSubmit,
  headerBadge,
}: GiveFittingDropdownCardProps): React.ReactElement {
  const isOtherSelected = selectedKey === "__other__";
  const selectedItem = isOtherSelected
    ? null
    : options.find((opt) => opt.normName === selectedKey) || null;

  const orderItems = options.filter((opt) => opt.isOrderItem);
  const catalogItems = options.filter((opt) => !opt.isOrderItem);
  const parsedQty = Number(qtyText.trim());
  const canSubmit =
    !isSubmitting &&
    Number.isFinite(parsedQty) &&
    parsedQty > 0 &&
    (isOtherSelected ? customName.trim().length > 0 : Boolean(selectedItem));

  const formatOptionLabel = (item: FittingOptionItem): string => {
    if (item.needToGiveNow > 0) {
      return `${item.name} (Need ${item.needToGiveNow.toLocaleString("en-IN")} · Has ${item.withLabour.toLocaleString("en-IN")})`;
    }
    if (item.withLabour > 0) {
      return `${item.name} (Has ${item.withLabour.toLocaleString("en-IN")})`;
    }
    return item.name;
  };

  return (
    <div
      className="shrink-0 rounded-[6px] border border-slate-200 bg-white p-3 space-y-2"
      data-testid="give-fitting-dropdown-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <label
            htmlFor="fitting-item-dropdown"
            className="text-xs font-semibold text-slate-800"
          >
            {mode === "returned" ? "Return Fitting Item" : "Give Fitting Item"}
          </label>
          {headerBadge}
        </div>

        <div className="inline-flex rounded-[4px] border border-slate-200 bg-slate-100 p-0.5">
          <button
            type="button"
            onClick={() => onModeChange("given")}
            data-testid="material-type-given-btn"
            className={cn(
              "rounded-[3px] px-2.5 py-0.5 text-[11px] font-semibold transition-colors",
              mode === "given"
                ? "bg-blue-600 text-white shadow-2xs"
                : "text-slate-800 hover:bg-white/80 hover:text-slate-950",
            )}
          >
            Give
          </button>
          <button
            type="button"
            onClick={() => onModeChange("returned")}
            data-testid="material-type-returned-btn"
            className={cn(
              "rounded-[3px] px-2.5 py-0.5 text-[11px] font-semibold transition-colors",
              mode === "returned"
                ? "bg-slate-800 text-white shadow-2xs"
                : "text-slate-800 hover:bg-white/80 hover:text-slate-950",
            )}
          >
            Return
          </button>
        </div>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="min-w-0 flex-1">
          <Select
            id="fitting-item-dropdown"
            value={selectedKey}
            onChange={(e) => onSelectKey(e.target.value)}
            data-testid="give-fitting-item-select"
            className="h-9 bg-white text-xs font-medium"
          >
            <option value="">Choose fitting item...</option>
            {orderItems.length > 0 ? (
              <optgroup label="Needed for This Order">
                {orderItems.map((item) => (
                  <option key={item.key} value={item.normName}>
                    {formatOptionLabel(item)}
                  </option>
                ))}
              </optgroup>
            ) : null}
            {catalogItems.length > 0 ? (
              <optgroup label={orderItems.length > 0 ? "All Other Fitting Items" : "Fitting Items"}>
                {catalogItems.map((item) => (
                  <option key={item.key} value={item.normName}>
                    {formatOptionLabel(item)}
                  </option>
                ))}
              </optgroup>
            ) : null}
            <option value="__other__">+ Other (Custom Item)...</option>
          </Select>
        </div>

        <div className="flex items-center gap-2">
          <Input
            type="number"
            min={1}
            placeholder="Qty"
            value={qtyText}
            onChange={(e) => onQtyChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && canSubmit) {
                e.preventDefault();
                onSubmit();
              }
            }}
            data-testid="give-fitting-qty-input"
            aria-label={mode === "returned" ? "Return quantity" : "Give quantity"}
            className="h-9 w-24 text-right font-mono text-xs font-semibold tabular-nums sm:w-28"
          />
          <Button
            type="button"
            size="sm"
            disabled={!canSubmit}
            onClick={onSubmit}
            data-testid="give-fitting-submit-btn"
            className="h-9 px-4 text-xs font-semibold"
          >
            {isSubmitting ? "Saving..." : mode === "returned" ? "Return" : "Give"}
          </Button>
        </div>
      </div>

      {isOtherSelected ? (
        <Input
          value={customName}
          onChange={(e) => onCustomNameChange(e.target.value)}
          placeholder="Type custom fitting item name (e.g. Reel, Clip, Roll)..."
          data-testid="material-name-input"
          className="h-8 bg-slate-50/60 text-xs"
        />
      ) : null}

      {selectedItem ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600">
          {selectedItem.needed > 0 ? (
            <span>
              Needs:{" "}
              <strong className="text-slate-900 tabular-nums">
                {selectedItem.needed.toLocaleString("en-IN")} {selectedItem.unit}
              </strong>
            </span>
          ) : null}
          <span>
            Has now:{" "}
            <strong
              className={cn(
                "tabular-nums",
                selectedItem.withLabour > 0 ? "text-blue-700" : "text-slate-700",
              )}
            >
              {selectedItem.withLabour.toLocaleString("en-IN")} {selectedItem.unit}
            </strong>
          </span>
          {selectedItem.needToGiveNow > 0 ? (
            <span className="font-semibold text-amber-700 tabular-nums">
              Short: {selectedItem.needToGiveNow.toLocaleString("en-IN")} {selectedItem.unit}
            </span>
          ) : selectedItem.needed > 0 ? (
            <span className="font-semibold text-emerald-700">Already enough with worker</span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

interface FittingHistoryPanelProps {
  labourerName: string;
  transactions: LabourMaterialTransactionRecord[];
  options: FittingOptionItem[];
  catalog?: CatalogOverviewResponse;
  onSelectItemFromSummary?: (normName: string) => void;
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

/** Spacious bottom History + live what-went / held-now panel with category filters. */
export function FittingHistoryPanel({
  labourerName,
  transactions,
  options,
  catalog,
  onSelectItemFromSummary,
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

  // Show order requirements (what went vs what didn't go) or held stock summary matching active filter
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
      className="flex min-h-[210px] flex-1 flex-col overflow-hidden rounded-[6px] border border-slate-200 bg-white"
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
                  : "bg-white text-slate-800 ring-1 ring-inset ring-slate-300 hover:bg-slate-100",
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Compact "What Went / Balance" status bar inside History */}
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
              <button
                key={item.key}
                type="button"
                onClick={() => onSelectItemFromSummary?.(item.normName)}
                title={
                  isMissing
                    ? `Click to give ${item.needToGiveNow.toLocaleString("en-IN")} ${item.name}`
                    : `Click to select ${item.name}`
                }
                className={cn(
                  "inline-flex items-center gap-1 rounded-[4px] border px-2 py-0.5 font-medium transition-colors tabular-nums",
                  isComplete
                    ? "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                    : isMissing
                      ? "border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
                      : "border-blue-200 bg-blue-50 text-blue-800 hover:bg-blue-100",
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
              </button>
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
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="w-[122px] px-3 py-2">When</th>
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
                  <td className="px-2.5 py-1.5 text-right font-mono text-[11.5px] text-slate-500 whitespace-nowrap">
                    {tx.order_number || "General"}
                  </td>
                  <td className="px-2 py-1.5 text-center">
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
