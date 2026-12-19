import * as React from "react";
import { Link } from "react-router-dom";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  CreditCard,
  FilePlus2,
  FileSpreadsheet,
  HardHat,
  PackageCheck,
  Tag,
  UserCheck,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { SearchInput } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { CreateOrderDrawer } from "@/modules/orders/CreateOrderDrawer";
import { OrderDispatchDrawer } from "@/modules/orders/OrderDispatchDrawer";
import { OrderStageDropdown, getItemStageMeta } from "@/modules/orders/OrderStageDropdown";
import { SendToLabourDrawer } from "@/modules/orders/SendToLabourDrawer";
import type { OrderSortKey } from "@/services/orderService";
import type { OrderAudience, OrderListItem, OrderListSummaryItem } from "@/types/orders";

function getAudienceBadgeStyle(audience?: OrderAudience): { label: string; badgeClass: string } {
  if (audience === "staff") {
    return {
      label: "Staff",
      badgeClass: "border-amber-200 bg-amber-50 text-amber-800",
    };
  }
  if (audience === "other") {
    return {
      label: "Others",
      badgeClass: "border-slate-200 bg-slate-100 text-slate-700",
    };
  }
  return {
    label: "Students",
    badgeClass: "border-sky-200 bg-sky-50 text-sky-800",
  };
}

const OFFICE_ELIGIBLE_STAGES = new Set([
  "ready_to_dispatch",
  "partial_dispatch",
  "completed",
]);

export function getItemOfficeInfo(
  order: OrderListItem,
  item: OrderListSummaryItem,
): { eligible: boolean; left: number } {
  const stageMeta = getItemStageMeta(order, item);
  const eligible =
    OFFICE_ELIGIBLE_STAGES.has(stageMeta.stageKey) ||
    Boolean(item.production_job?.is_ready_for_dispatch);
  const left = Math.max(
    0,
    item.ordered_quantity - item.dispatched_quantity - (item.nil_quantity ?? 0),
  );
  return { eligible, left };
}

export function getOrderOfficeRemaining(order: OrderListItem): {
  eligible: boolean;
  total: number;
  idCards: number;
  lanyards: number;
} {
  const items = order.items_summary || [];
  if (items.length === 0) {
    if (!order.stage_key || !OFFICE_ELIGIBLE_STAGES.has(order.stage_key)) {
      return { eligible: false, total: 0, idCards: 0, lanyards: 0 };
    }
    const total = Math.max(
      0,
      order.total_ordered_quantity -
        order.total_dispatched_quantity -
        (order.total_nil_quantity ?? 0),
    );
    return { eligible: true, total, idCards: 0, lanyards: 0 };
  }

  let eligible = false;
  let idCards = 0;
  let lanyards = 0;
  let total = 0;
  for (const item of items) {
    const info = getItemOfficeInfo(order, item);
    if (!info.eligible) continue;
    eligible = true;
    total += info.left;
    if (item.category === "id_card") {
      idCards += info.left;
    } else if (item.category === "lanyard") {
      lanyards += info.left;
    }
  }
  return { eligible, total, idCards, lanyards };
}

function hasOrderActiveLabour(order: OrderListItem): number {
  const items = order.items_summary || [];
  let rank = 0;
  for (const item of items) {
    if (item.category !== "lanyard" || !item.production_job) continue;
    if (
      item.production_job.printing_status === "completed" &&
      !item.production_job.is_production_completed &&
      item.production_job.making_location === "by_labour"
    ) {
      return 2;
    }
    if (item.production_job.making_location === "by_labour") {
      rank = 1;
    }
  }
  return rank;
}

function hasOrderDispatchReady(order: OrderListItem): number {
  if (order.status === "cancelled" || order.status === "draft") return 0;
  const items = order.items_summary || [];
  for (const item of items) {
    const info = getItemOfficeInfo(order, item);
    if (info.eligible && info.left > 0) return 1;
  }
  return 0;
}

function getOrderNumericId(orderNumber: string): number {
  const parsed = Number.parseInt(orderNumber.replace(/\D+/g, ""), 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

export type OrderScopeFilter = "all" | "active" | "completed";

export interface OrdersWorkflowCardProps {
  title?: string;
  orders: OrderListItem[];
  totalCount?: number;
  scopeTotals?: {
    all: number;
    active: number;
    completed: number;
  };
  isLoading: boolean;
  isFetching?: boolean;
  isError: boolean;
  errorMessage?: string;
  onRetry: () => void;
  showClientColumn?: boolean;
  showInOfficeSummary?: boolean;
  preselectedClientId?: string | null;
  searchValue?: string;
  onSearchChange?: (value: string) => void;
  onClearSearch?: () => void;
  orderScope?: OrderScopeFilter;
  onOrderScopeChange?: (scope: OrderScopeFilter) => void;
  stageFilter?: string;
  onStageFilterChange?: (value: string) => void;
  audienceFilter?: OrderAudience | "all";
  onAudienceFilterChange?: (value: OrderAudience | "all") => void;
  onlyInOfficeRemaining?: boolean;
  onOnlyInOfficeRemainingChange?: (next: boolean) => void;
  sortBy?: OrderSortKey;
  onSortChange?: (next: OrderSortKey) => void;
  tableFooter?: React.ReactNode;
  testId?: string;
}

export function OrdersWorkflowCard({
  title,
  orders,
  totalCount,
  scopeTotals,
  isLoading,
  isFetching = false,
  isError,
  errorMessage = "Unable to load orders.",
  onRetry,
  showClientColumn = true,
  showInOfficeSummary = false,
  preselectedClientId = null,
  searchValue,
  onSearchChange,
  onClearSearch,
  orderScope,
  onOrderScopeChange,
  stageFilter,
  onStageFilterChange,
  audienceFilter,
  onAudienceFilterChange,
  onlyInOfficeRemaining,
  onOnlyInOfficeRemainingChange,
  sortBy,
  onSortChange,
  tableFooter,
  testId = "orders-dashboard-panel",
}: OrdersWorkflowCardProps): React.ReactElement {
  const { hasPermission } = useAuth();
  const canViewOrders = hasPermission("orders.view");
  const canManageOrders = hasPermission("orders.manage");
  const canManageProduction = hasPermission("production.manage");

  const [internalSearch, setInternalSearch] = React.useState("");
  const [internalScope, setInternalScope] = React.useState<OrderScopeFilter>("all");
  const [internalStageFilter, setInternalStageFilter] = React.useState("all");
  const [internalAudienceFilter, setInternalAudienceFilter] = React.useState<OrderAudience | "all">("all");
  const [internalOnlyInOffice, setInternalOnlyInOffice] = React.useState(false);
  const [internalSortBy, setInternalSortBy] = React.useState<OrderSortKey>("order_desc");
  const [isScopeMenuOpen, setIsScopeMenuOpen] = React.useState(false);
  const scopeMenuRef = React.useRef<HTMLDivElement>(null);

  const [isNewOrderOpen, setIsNewOrderOpen] = React.useState(false);
  const [dispatchTargetOrder, setDispatchTargetOrder] = React.useState<{
    id: string;
    order_number: string;
  } | null>(null);
  const [sendLabourTargetOrder, setSendLabourTargetOrder] = React.useState<{
    id: string;
    order_number: string;
  } | null>(null);

  const effectiveSearch = searchValue !== undefined ? searchValue : internalSearch;
  const effectiveScope = orderScope !== undefined ? orderScope : internalScope;
  const effectiveStageFilter = stageFilter !== undefined ? stageFilter : internalStageFilter;
  const effectiveAudienceFilter: OrderAudience | "all" =
    audienceFilter !== undefined ? audienceFilter : internalAudienceFilter;
  const effectiveOnlyInOffice =
    onlyInOfficeRemaining !== undefined ? onlyInOfficeRemaining : internalOnlyInOffice;
  const effectiveSortBy: OrderSortKey = sortBy !== undefined ? sortBy : internalSortBy;

  React.useEffect(() => {
    if (!isScopeMenuOpen) return;
    const onDocDown = (event: MouseEvent) => {
      if (scopeMenuRef.current && !scopeMenuRef.current.contains(event.target as Node)) {
        setIsScopeMenuOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsScopeMenuOpen(false);
    };
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [isScopeMenuOpen]);

  const setScopeValue = (scope: OrderScopeFilter) => {
    if (onOrderScopeChange) {
      onOrderScopeChange(scope);
    } else {
      setInternalScope(scope);
    }
  };

  const setSearch = (value: string) => {
    if (onSearchChange) {
      onSearchChange(value);
    } else {
      setInternalSearch(value);
    }
  };

  const setStageFilterValue = (value: string) => {
    if (onStageFilterChange) {
      onStageFilterChange(value);
    } else {
      setInternalStageFilter(value);
    }
  };

  const setAudienceFilterValue = (value: OrderAudience | "all") => {
    if (onAudienceFilterChange) {
      onAudienceFilterChange(value);
    } else {
      setInternalAudienceFilter(value);
    }
  };

  const toggleOnlyInOffice = () => {
    const next = !effectiveOnlyInOffice;
    if (onOnlyInOfficeRemainingChange) {
      onOnlyInOfficeRemainingChange(next);
    } else {
      setInternalOnlyInOffice(next);
    }
  };

  const handleColumnSortToggle = (descKey: OrderSortKey, ascKey: OrderSortKey) => {
    const next: OrderSortKey = effectiveSortBy === descKey ? ascKey : descKey;
    if (onSortChange) {
      onSortChange(next);
    } else {
      setInternalSortBy(next);
    }
  };

  const handleClearSearch = () => {
    setSearch("");
    onClearSearch?.();
  };

  const handleResetFilters = () => {
    setSearch("");
    onClearSearch?.();
    setScopeValue("all");
    setStageFilterValue("all");
    setAudienceFilterValue("all");
    if (onOnlyInOfficeRemainingChange) {
      onOnlyInOfficeRemainingChange(false);
    } else {
      setInternalOnlyInOffice(false);
    }
  };

  const hasActiveFilters =
    effectiveScope !== "all" ||
    effectiveSearch.trim().length > 0 ||
    effectiveStageFilter !== "all" ||
    effectiveAudienceFilter !== "all" ||
    effectiveOnlyInOffice;

  const scopeCounts = React.useMemo(() => {
    let active = 0;
    let completed = 0;
    for (const order of orders) {
      const isDone = order.status === "completed" || order.stage_key === "completed";
      if (isDone) completed += 1;
      else if (order.status !== "cancelled") active += 1;
    }
    return {
      all: scopeTotals?.all ?? totalCount ?? orders.length,
      active: scopeTotals?.active ?? active,
      completed: scopeTotals?.completed ?? completed,
    };
  }, [orders, scopeTotals, totalCount]);

  const officeTotals = React.useMemo(() => {
    return orders.reduce(
      (acc, order) => {
        const office = getOrderOfficeRemaining(order);
        if (!office.eligible) return acc;
        return {
          total: acc.total + office.total,
          idCards: acc.idCards + office.idCards,
          lanyards: acc.lanyards + office.lanyards,
        };
      },
      { total: 0, idCards: 0, lanyards: 0 },
    );
  }, [orders]);

  const filteredOrders = React.useMemo(() => {
    const query = effectiveSearch.trim().toLowerCase();
    const list = orders.filter((order) => {
      const isCompletedOrder = order.status === "completed" || order.stage_key === "completed";
      if (effectiveScope === "active") {
        if (isCompletedOrder || order.status === "cancelled") return false;
      } else if (effectiveScope === "completed") {
        if (!isCompletedOrder) return false;
      }
      if (effectiveOnlyInOffice) {
        const office = getOrderOfficeRemaining(order);
        if (!office.eligible || office.total <= 0) return false;
      }
      if (effectiveAudienceFilter !== "all") {
        if ((order.audience_type || "student") !== effectiveAudienceFilter) return false;
      }
      if (effectiveStageFilter === "active") {
        if (isCompletedOrder || order.status === "cancelled") return false;
      } else if (effectiveStageFilter !== "all") {
        const hasItemStage = (order.items_summary || []).some(
          (it) => getItemStageMeta(order, it).stageKey === effectiveStageFilter,
        );
        if (order.stage_key !== effectiveStageFilter && !hasItemStage) {
          return false;
        }
      }
      if (!query) return true;
      if (order.order_number.toLowerCase().includes(query)) return true;
      if ((order.audience_type_label || "").toLowerCase().includes(query)) return true;
      if (showClientColumn && order.client_name.toLowerCase().includes(query)) return true;
      return (order.items_summary || []).some((it) => it.item_name.toLowerCase().includes(query));
    });

    return [...list].sort((a, b) => {
      if (effectiveSortBy === "order_asc") {
        const diff = a.order_date.localeCompare(b.order_date);
        return diff !== 0 ? diff : getOrderNumericId(a.order_number) - getOrderNumericId(b.order_number);
      }
      if (effectiveSortBy === "qty_desc") {
        const diff = b.total_ordered_quantity - a.total_ordered_quantity;
        return diff !== 0 ? diff : getOrderNumericId(b.order_number) - getOrderNumericId(a.order_number);
      }
      if (effectiveSortBy === "qty_asc") {
        const diff = a.total_ordered_quantity - b.total_ordered_quantity;
        return diff !== 0 ? diff : getOrderNumericId(b.order_number) - getOrderNumericId(a.order_number);
      }
      if (effectiveSortBy === "labour_assigned") {
        const diff = hasOrderActiveLabour(b) - hasOrderActiveLabour(a);
        return diff !== 0 ? diff : getOrderNumericId(b.order_number) - getOrderNumericId(a.order_number);
      }
      if (effectiveSortBy === "labour_unassigned") {
        const diff = hasOrderActiveLabour(a) - hasOrderActiveLabour(b);
        return diff !== 0 ? diff : getOrderNumericId(b.order_number) - getOrderNumericId(a.order_number);
      }
      if (effectiveSortBy === "dispatch_ready") {
        const diff = hasOrderDispatchReady(b) - hasOrderDispatchReady(a);
        return diff !== 0 ? diff : getOrderNumericId(b.order_number) - getOrderNumericId(a.order_number);
      }
      if (effectiveSortBy === "dispatch_not_ready") {
        const diff = hasOrderDispatchReady(a) - hasOrderDispatchReady(b);
        return diff !== 0 ? diff : getOrderNumericId(b.order_number) - getOrderNumericId(a.order_number);
      }
      if (effectiveOnlyInOffice) {
        return getOrderOfficeRemaining(b).total - getOrderOfficeRemaining(a).total;
      }
      return 0;
    });
  }, [
    orders,
    effectiveSearch,
    effectiveScope,
    effectiveStageFilter,
    effectiveAudienceFilter,
    effectiveOnlyInOffice,
    effectiveSortBy,
    showClientColumn,
  ]);

  const scopeButtonLabel =
    effectiveScope === "active"
      ? "Active Orders"
      : effectiveScope === "completed"
        ? "Completed Orders"
        : title && title !== "Orders"
          ? title
          : "All Orders";
  const scopeDisplayCount =
    totalCount !== undefined
      ? totalCount
      : effectiveScope === "all" && !hasActiveFilters
        ? orders.length
        : filteredOrders.length;

  return (
    <>
      <Card
        className="flex flex-col overflow-hidden lg:min-h-0 lg:flex-1"
        data-testid={testId}
      >
        <CardHeader className="shrink-0 px-4 py-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative shrink-0" ref={scopeMenuRef}>
              <button
                type="button"
                onClick={() => setIsScopeMenuOpen((prev) => !prev)}
                data-testid="orders-scope-btn"
                aria-haspopup="menu"
                aria-expanded={isScopeMenuOpen}
                className={cn(
                  "inline-flex h-9 items-center gap-2 rounded-[4px] border bg-white px-3 text-[0.8125rem] font-semibold text-slate-900 transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600",
                  effectiveScope === "all"
                    ? "border-slate-300"
                    : "border-blue-300 bg-blue-50/60 text-blue-800 hover:bg-blue-50",
                )}
              >
                <span>{scopeButtonLabel}</span>
                {canViewOrders ? (
                  <span className="rounded-[3px] bg-slate-100 px-1.5 py-0.5 text-[0.6875rem] font-semibold text-slate-600 tabular-nums">
                    {scopeDisplayCount}
                  </span>
                ) : null}
                <ChevronDown
                  className={cn(
                    "h-3.5 w-3.5 text-slate-400 transition-transform duration-150",
                    isScopeMenuOpen && "rotate-180 text-slate-600",
                  )}
                />
              </button>

              {isScopeMenuOpen ? (
                <div
                  role="menu"
                  aria-label="Filter orders scope"
                  data-testid="orders-scope-menu"
                  className="animate-dropdown-pop-in absolute left-0 z-30 mt-1.5 w-52 rounded-[6px] border border-slate-200 bg-white p-1 shadow-lg"
                >
                  {(
                    [
                      { key: "all", label: "All Orders", count: scopeCounts.all },
                      { key: "active", label: "Active Orders", count: scopeCounts.active },
                      { key: "completed", label: "Completed Orders", count: scopeCounts.completed },
                    ] as const
                  ).map((opt) => {
                    const selected = effectiveScope === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        role="menuitemradio"
                        aria-checked={selected}
                        data-testid={`orders-scope-opt-${opt.key}`}
                        onClick={() => {
                          setScopeValue(opt.key);
                          setIsScopeMenuOpen(false);
                        }}
                        className={cn(
                          "flex w-full items-center justify-between rounded-[4px] px-2.5 py-1.5 text-left text-[12.5px] transition-colors",
                          selected
                            ? "bg-blue-50 font-semibold text-blue-700"
                            : "font-medium text-slate-700 hover:bg-slate-100",
                        )}
                      >
                        <span className="inline-flex items-center gap-2">
                          <Check
                            className={cn(
                              "h-3.5 w-3.5",
                              selected ? "opacity-100 text-blue-600" : "opacity-0",
                            )}
                          />
                          {opt.label}
                        </span>
                        <span className="text-[11px] font-medium text-slate-500 tabular-nums">
                          {opt.count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>

            {showInOfficeSummary && canViewOrders ? (
              <div
                className="inline-flex h-9 shrink-0 items-center gap-2 rounded-[4px] border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-600 tabular-nums"
                data-testid="orders-in-office-totals"
              >
                <span className="font-medium text-slate-500">In Office:</span>
                <span className="font-semibold text-slate-900">
                  {officeTotals.total.toLocaleString("en-IN")} left
                </span>
                <span className="text-slate-300">&bull;</span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-1.5 w-1.5 rounded-[2px] bg-indigo-500" />
                  ID {officeTotals.idCards.toLocaleString("en-IN")}
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-1.5 w-1.5 rounded-[2px] bg-violet-500" />
                  Lanyards {officeTotals.lanyards.toLocaleString("en-IN")}
                </span>
              </div>
            ) : null}

            {canViewOrders && (orders.length > 0 || hasActiveFilters) ? (
              <div className="min-w-[180px] flex-1">
                <SearchInput
                  value={effectiveSearch}
                  onChange={(e) => setSearch(e.target.value)}
                  onClear={handleClearSearch}
                  placeholder={
                    showClientColumn
                      ? "Search order #, client, or item..."
                      : "Search order # or item..."
                  }
                />
              </div>
            ) : (
              <div className="flex-1" />
            )}

            {canViewOrders && (orders.length > 0 || hasActiveFilters) ? (
              <div className="flex shrink-0 items-center gap-2">
                <div className="w-32 shrink-0">
                  <Select
                    value={effectiveAudienceFilter}
                    onChange={(e) => setAudienceFilterValue(e.target.value as OrderAudience | "all")}
                    className="h-9"
                    aria-label="Filter orders by audience"
                    data-testid="orders-audience-filter"
                  >
                    <option value="all">All Types</option>
                    <option value="student">Students</option>
                    <option value="staff">Staff</option>
                    <option value="other">Others</option>
                  </Select>
                </div>
                <div className="w-32 shrink-0 sm:w-36">
                  <Select
                    value={effectiveStageFilter}
                    onChange={(e) => setStageFilterValue(e.target.value)}
                    className="h-9"
                    aria-label="Filter orders by stage"
                  >
                    <option value="all">All Stages</option>
                    <option value="in_queue">In Queue</option>
                    <option value="in_printing">In Printing</option>
                    <option value="in_making">At Fitting</option>
                    <option value="ready_to_dispatch">Dispatch Ready</option>
                    <option value="partial_dispatch">Partial Dispatch</option>
                    <option value="completed">Dispatched</option>
                  </Select>
                </div>
              </div>
            ) : null}

            {canManageOrders ? (
              <Button
                size="sm"
                className="h-9 shrink-0"
                onClick={() => setIsNewOrderOpen(true)}
                data-testid="qa-new-order"
              >
                <FilePlus2 className="h-3.5 w-3.5" />
                New Order
              </Button>
            ) : null}
          </div>
        </CardHeader>

        <CardContent className="relative flex flex-col p-0 lg:min-h-0 lg:flex-1">
          {isFetching ? (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 z-20 h-0.5 overflow-hidden bg-blue-100/80"
            >
              <div className="animate-subtle-progress h-full w-1/3 rounded-full bg-blue-600/85" />
            </div>
          ) : null}
          {!canViewOrders ? (
            <div className="py-12 text-center text-xs text-slate-500">
              You do not have permission to view orders.
            </div>
          ) : isLoading ? (
            <div className="py-12 text-center">
              <Spinner label="Loading orders..." />
            </div>
          ) : isError ? (
            <div className="py-12 text-center">
              <p className="text-xs text-red-600">{errorMessage}</p>
              <Button variant="outline" size="sm" className="mt-3" onClick={onRetry}>
                Retry
              </Button>
            </div>
          ) : filteredOrders.length === 0 ? (
            <div className="py-12 text-center">
              <FileSpreadsheet className="mx-auto h-8 w-8 text-slate-300" />
              <p className="mt-2 text-sm font-medium text-slate-700">
                {orders.length === 0 && !hasActiveFilters
                  ? "No orders placed yet"
                  : "No matching orders"}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {orders.length === 0 && !hasActiveFilters
                  ? "Create a new order to begin operations."
                  : effectiveOnlyInOffice
                    ? "No ready/dispatched orders currently have items remaining in office."
                    : "Try clearing the search or stage filter."}
              </p>
              {orders.length === 0 && !hasActiveFilters && canManageOrders ? (
                <div className="mt-4">
                  <Button size="sm" onClick={() => setIsNewOrderOpen(true)}>
                    <FilePlus2 className="h-3.5 w-3.5" />
                    Create Order
                  </Button>
                </div>
              ) : hasActiveFilters ? (
                <div className="mt-3">
                  <Button size="sm" variant="outline" onClick={handleResetFilters}>
                    Reset Filters
                  </Button>
                </div>
              ) : null}
            </div>
          ) : (
            <Table
              embedded
              stickyHeader
              wrapperClassName="lg:min-h-0 lg:flex-1 overflow-y-auto"
              footer={tableFooter}
            >
              <TableHeader>
                <TableRow>
                  <TableHead className="px-2 xl:px-3">
                    <button
                      type="button"
                      onClick={() => handleColumnSortToggle("order_desc", "order_asc")}
                      title={
                        effectiveSortBy === "order_asc"
                          ? "Oldest to Latest (click for Latest to Oldest)"
                          : "Latest to Oldest (click for Oldest to Latest)"
                      }
                      data-testid="sort-order-header"
                      className={cn(
                        "inline-flex items-center gap-1 rounded-[4px] px-1.5 py-0.5 text-[0.6875rem] font-semibold uppercase tracking-wider transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600",
                        effectiveSortBy === "order_asc" || effectiveSortBy === "order_desc"
                          ? "bg-blue-50 text-blue-700 ring-1 ring-blue-200"
                          : "text-slate-500 hover:bg-slate-100 hover:text-slate-900",
                      )}
                    >
                      <span>Order #</span>
                      {effectiveSortBy === "order_asc" ? (
                        <ArrowUp className="h-3 w-3" />
                      ) : effectiveSortBy === "order_desc" ? (
                        <ArrowDown className="h-3 w-3" />
                      ) : (
                        <ArrowUpDown className="h-3 w-3" />
                      )}
                    </button>
                  </TableHead>
                  {showClientColumn ? (
                    <TableHead className="px-2 xl:px-2.5">Client</TableHead>
                  ) : null}
                  <TableHead className="hidden px-2 md:table-cell xl:px-2.5">Items</TableHead>
                  <TableHead className="px-2 text-right xl:px-2.5">
                    <button
                      type="button"
                      onClick={() => handleColumnSortToggle("qty_desc", "qty_asc")}
                      title="Sort by Qty (Most to Less / Less to Most)"
                      data-testid="sort-qty-header"
                      className={cn(
                        "inline-flex items-center justify-end gap-1 rounded-[4px] px-1.5 py-0.5 text-[0.6875rem] font-semibold uppercase tracking-wider transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600",
                        effectiveSortBy === "qty_desc" || effectiveSortBy === "qty_asc"
                          ? "bg-blue-50 text-blue-700 ring-1 ring-blue-200"
                          : "text-slate-500 hover:bg-slate-100 hover:text-slate-900",
                      )}
                    >
                      <span>Qty</span>
                      {effectiveSortBy === "qty_asc" ? (
                        <ArrowUp className="h-3 w-3" />
                      ) : effectiveSortBy === "qty_desc" ? (
                        <ArrowDown className="h-3 w-3" />
                      ) : (
                        <ArrowUpDown className="h-3 w-3" />
                      )}
                    </button>
                  </TableHead>
                  <TableHead className="hidden px-2 text-center sm:table-cell xl:px-2.5">Stage</TableHead>
                  <TableHead className="px-2 text-left xl:px-2.5">
                    <button
                      type="button"
                      onClick={toggleOnlyInOffice}
                      title="Click to show only orders with items remaining in office"
                      data-testid="sort-in-office-header"
                      className={cn(
                        "inline-flex items-center gap-1 rounded-[4px] px-1.5 py-0.5 text-[0.6875rem] font-semibold uppercase tracking-wider transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600",
                        effectiveOnlyInOffice
                          ? "bg-blue-50 text-blue-700 ring-1 ring-blue-300"
                          : "text-slate-500 hover:bg-slate-100 hover:text-slate-900",
                      )}
                    >
                      <span>In Office</span>
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </TableHead>
                  <TableHead className="px-2 text-center xl:px-2.5">
                    <button
                      type="button"
                      onClick={() => handleColumnSortToggle("labour_assigned", "labour_unassigned")}
                      title="Sort by Assign Labour (Assigned / Not Assigned)"
                      data-testid="sort-labour-header"
                      className={cn(
                        "inline-flex items-center justify-center gap-1 rounded-[4px] px-1.5 py-0.5 text-[0.6875rem] font-semibold uppercase tracking-wider transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600",
                        effectiveSortBy === "labour_assigned" ||
                          effectiveSortBy === "labour_unassigned"
                          ? "bg-blue-50 text-blue-700 ring-1 ring-blue-200"
                          : "text-slate-500 hover:bg-slate-100 hover:text-slate-900",
                      )}
                    >
                      <span>Assign Labour</span>
                      {effectiveSortBy === "labour_unassigned" ? (
                        <ArrowUp className="h-3 w-3" />
                      ) : effectiveSortBy === "labour_assigned" ? (
                        <ArrowDown className="h-3 w-3" />
                      ) : (
                        <ArrowUpDown className="h-3 w-3" />
                      )}
                    </button>
                  </TableHead>
                  <TableHead className="px-2 text-right xl:px-3">
                    <button
                      type="button"
                      onClick={() => handleColumnSortToggle("dispatch_ready", "dispatch_not_ready")}
                      title="Sort by Dispatch (Dispatch Ready / Not Ready)"
                      data-testid="sort-dispatch-header"
                      className={cn(
                        "inline-flex items-center justify-end gap-1 rounded-[4px] px-1.5 py-0.5 text-[0.6875rem] font-semibold uppercase tracking-wider transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600",
                        effectiveSortBy === "dispatch_ready" ||
                          effectiveSortBy === "dispatch_not_ready"
                          ? "bg-blue-50 text-blue-700 ring-1 ring-blue-200"
                          : "text-slate-500 hover:bg-slate-100 hover:text-slate-900",
                      )}
                    >
                      <span>Dispatch</span>
                      {effectiveSortBy === "dispatch_not_ready" ? (
                        <ArrowUp className="h-3 w-3" />
                      ) : effectiveSortBy === "dispatch_ready" ? (
                        <ArrowDown className="h-3 w-3" />
                      ) : (
                        <ArrowUpDown className="h-3 w-3" />
                      )}
                    </button>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className={cn("transition-opacity duration-150", isFetching && "opacity-70")}>
                {filteredOrders.map((order, orderIdx) => {
                  const rowItems: OrderListSummaryItem[] =
                    order.items_summary && order.items_summary.length > 0
                      ? order.items_summary
                      : [
                          {
                            id: `${order.id}-fallback`,
                            item_name: "—",
                            category: "id_card",
                            category_label: "ID Card",
                            ordered_quantity: order.total_ordered_quantity,
                            dispatched_quantity: order.total_dispatched_quantity,
                            nil_quantity: order.total_nil_quantity ?? 0,
                            production_job: null,
                          },
                        ];

                  const isStripedOrder = orderIdx % 2 === 1;
                  const audienceBadge = getAudienceBadgeStyle(order.audience_type);

                  return rowItems.map((item, idx) => {
                    const isFirstRow = idx === 0;
                    const itemOffice = getItemOfficeInfo(order, item);
                    const job = item.production_job;
                    const isLanyard = item.category === "lanyard";
                    const isPrintingDone = job?.printing_status === "completed";
                    const isMakingDone = Boolean(job?.is_production_completed || job?.making_status === "completed");
                    const makingLoc = job?.making_location || "";
                    const splitLabourAssignments = (job?.making_assignments || []).filter(
                      (a) => a.location === "by_labour" && Boolean(a.labourer),
                    );
                    const singleWorkerName =
                      splitLabourAssignments[0]?.labourer_name || job?.making_labourer_name || "";
                    const allWorkerNames =
                      splitLabourAssignments.length > 1
                        ? splitLabourAssignments.map((a) => a.labourer_name).filter(Boolean).join(", ")
                        : singleWorkerName;
                    const hasAssignedLabourer = Boolean(singleWorkerName || splitLabourAssignments.length > 0);
                    const splitDoneCount = splitLabourAssignments.filter((a) => a.status === "completed").length;

                    const isLanyardNeedsLabour =
                      canManageProduction &&
                      isLanyard &&
                      Boolean(isPrintingDone && !isMakingDone && makingLoc === "by_labour" && !hasAssignedLabourer);
                    const isLanyardWithLabour =
                      canManageProduction &&
                      isLanyard &&
                      Boolean(isPrintingDone && !isMakingDone && makingLoc === "by_labour" && hasAssignedLabourer);
                    const isLanyardLabourDone =
                      canManageProduction &&
                      isLanyard &&
                      Boolean(isMakingDone && makingLoc === "by_labour");
                    const isLanyardInOfficeFitting =
                      isLanyard && Boolean(isPrintingDone && !isMakingDone && makingLoc === "in_office");
                    const isLanyardInOfficeDone =
                      isLanyard && Boolean(isMakingDone && makingLoc === "in_office");

                    const isDispatchActive =
                      canManageOrders && itemOffice.eligible && itemOffice.left > 0;

                    return (
                      <TableRow
                        key={`${order.id}-${item.id}`}
                        className={cn(
                          "transition-colors hover:bg-blue-50/35",
                          isStripedOrder ? "bg-slate-50/55" : "bg-white",
                          orderIdx > 0 && isFirstRow && "[&>td]:border-t-[3px] [&>td]:border-t-slate-300/75",
                          !isFirstRow && "[&>td]:border-t [&>td]:border-t-slate-100",
                        )}
                      >
                        {isFirstRow ? (
                          <TableCell
                            rowSpan={rowItems.length}
                            className="px-2 font-semibold text-blue-600 tabular-nums whitespace-nowrap align-middle border-r border-slate-100 xl:px-3"
                          >
                            <div className="flex flex-col items-start gap-1">
                              <span>{order.order_number}</span>
                              <span
                                data-testid={`order-audience-badge-${order.order_number}`}
                                className={cn(
                                  "inline-flex items-center rounded-[3px] border px-1.5 py-0.5 text-[9.5px] font-semibold leading-none tracking-wide",
                                  audienceBadge.badgeClass,
                                )}
                              >
                                {audienceBadge.label}
                              </span>
                            </div>
                          </TableCell>
                        ) : null}

                        {showClientColumn && isFirstRow ? (
                          <TableCell
                            rowSpan={rowItems.length}
                            className="px-2 font-medium text-slate-900 align-middle border-r border-slate-100 xl:px-2.5"
                          >
                            <Link
                              to={`/clients/${order.client}`}
                              onClick={(e) => e.stopPropagation()}
                              className="block max-w-[8.5rem] xl:max-w-[11rem] 2xl:max-w-[15rem] truncate hover:text-blue-600 hover:underline"
                              title={order.client_name}
                            >
                              {order.client_name}
                            </Link>
                          </TableCell>
                        ) : null}

                        <TableCell
                          data-testid={`item-category-cell-${order.order_number}-${item.category}`}
                          className={cn(
                            "hidden px-2 text-xs md:table-cell xl:px-2.5",
                            item.category === "id_card"
                              ? "bg-sky-50/85 text-sky-950"
                              : "bg-violet-50/85 text-violet-950",
                          )}
                        >
                          <span className="inline-flex items-center gap-1.5 font-medium whitespace-nowrap">
                            {item.category === "id_card" ? (
                              <CreditCard className="h-3.5 w-3.5 shrink-0 text-sky-600" />
                            ) : (
                              <Tag className="h-3.5 w-3.5 shrink-0 text-violet-600" />
                            )}
                            <span>{item.item_name}</span>
                          </span>
                        </TableCell>

                        <TableCell className="px-2 text-right font-medium text-slate-800 tabular-nums whitespace-nowrap xl:px-2.5">
                          {item.ordered_quantity.toLocaleString("en-IN")}
                        </TableCell>

                        <TableCell
                          className="hidden px-2 text-center whitespace-nowrap sm:table-cell xl:px-2.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <OrderStageDropdown
                            order={order}
                            item={item}
                            canManage={canManageProduction || canManageOrders}
                            onOpenSendToLabour={
                              isLanyard
                                ? () =>
                                    setSendLabourTargetOrder({
                                      id: order.id,
                                      order_number: order.order_number,
                                    })
                                : undefined
                            }
                          />
                        </TableCell>

                        <TableCell className="px-2 text-left whitespace-nowrap xl:px-2.5">
                          {!itemOffice.eligible ? (
                            <span className="inline-flex h-8 w-[5.25rem] xl:w-[6rem] items-center justify-center text-xs text-slate-400">
                              —
                            </span>
                          ) : itemOffice.left === 0 ? (
                            <span
                              data-testid={`in-office-badge-${order.order_number}-${item.category}`}
                              className="inline-flex h-8 w-[5.25rem] xl:w-[6rem] items-center justify-center rounded-[4px] border border-emerald-200 bg-emerald-50 px-2 text-[0.78125rem] font-medium text-emerald-700 tabular-nums whitespace-nowrap"
                            >
                              0 left
                            </span>
                          ) : canManageOrders ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setDispatchTargetOrder({
                                  id: order.id,
                                  order_number: order.order_number,
                                });
                              }}
                              title={`Click to dispatch remaining ${audienceBadge.label} items in office`}
                              data-testid={`in-office-badge-${order.order_number}-${item.category}`}
                              className="inline-flex h-8 w-[5.25rem] xl:w-[6rem] items-center justify-center rounded-[4px] border border-amber-200 bg-amber-50 px-2 text-[0.78125rem] font-semibold text-amber-800 transition-colors hover:bg-amber-100 tabular-nums whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                            >
                              {itemOffice.left.toLocaleString("en-IN")} left
                            </button>
                          ) : (
                            <span
                              title={`Remaining ${audienceBadge.label} items in office`}
                              data-testid={`in-office-badge-${order.order_number}-${item.category}`}
                              className="inline-flex h-8 w-[5.25rem] xl:w-[6rem] items-center justify-center rounded-[4px] border border-amber-200 bg-amber-50 px-2 text-[0.78125rem] font-semibold text-amber-800 tabular-nums whitespace-nowrap"
                            >
                              {itemOffice.left.toLocaleString("en-IN")} left
                            </span>
                          )}
                        </TableCell>

                        <TableCell
                          className="px-2 text-center whitespace-nowrap xl:px-2.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {isLanyard ? (
                            isLanyardInOfficeFitting ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled
                                className="border-violet-200 bg-violet-50/90 text-violet-700 opacity-100"
                                title="Fitting assigned In Office — mark Ready to Dispatch from Stage when done"
                                data-testid={`send-to-labour-btn-${order.order_number}`}
                              >
                                <Building2 className="h-3.5 w-3.5 shrink-0" />
                                In Office
                              </Button>
                            ) : isLanyardInOfficeDone ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled
                                className="border-emerald-200 bg-emerald-50 text-emerald-700 opacity-100"
                                title="Office fitting completed"
                                data-testid={`send-to-labour-btn-${order.order_number}`}
                              >
                                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                                Office Done
                              </Button>
                            ) : isLanyardLabourDone ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                                onClick={() =>
                                  setSendLabourTargetOrder({
                                    id: order.id,
                                    order_number: order.order_number,
                                  })
                                }
                                title={`Received back from ${allWorkerNames || "Labour"} — click to inspect materials or undo`}
                                data-testid={`send-to-labour-btn-${order.order_number}`}
                              >
                                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                                Received
                              </Button>
                            ) : isLanyardWithLabour ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="default"
                                className="border-teal-600 bg-teal-600 text-white hover:bg-teal-700"
                                onClick={() =>
                                  setSendLabourTargetOrder({
                                    id: order.id,
                                    order_number: order.order_number,
                                  })
                                }
                                title={`Assigned to ${allWorkerNames} — click to manage materials or mark received`}
                                data-testid={`send-to-labour-btn-${order.order_number}`}
                              >
                                <UserCheck className="h-3.5 w-3.5 shrink-0" />
                                <span className="max-w-[7.25rem] truncate">
                                  {splitLabourAssignments.length > 1
                                    ? splitDoneCount > 0
                                      ? `Split ${splitDoneCount}/${splitLabourAssignments.length}`
                                      : `Split (${splitLabourAssignments.length})`
                                    : singleWorkerName}
                                </span>
                              </Button>
                            ) : (
                              <Button
                                type="button"
                                size="sm"
                                variant={isLanyardNeedsLabour ? "default" : "outline"}
                                disabled={!isLanyardNeedsLabour}
                                className={
                                  isLanyardNeedsLabour
                                    ? "border-amber-600 bg-amber-600 text-white hover:bg-amber-700"
                                    : "text-slate-400"
                                }
                                onClick={() =>
                                  setSendLabourTargetOrder({
                                    id: order.id,
                                    order_number: order.order_number,
                                  })
                                }
                                title={
                                  isLanyardNeedsLabour
                                    ? "Send lanyards & fitting materials to labour"
                                    : "Active when lanyards are At Fitting and assigned By Labour"
                                }
                                data-testid={`send-to-labour-btn-${order.order_number}`}
                              >
                                <HardHat className="h-3.5 w-3.5" />
                                Send To Labour
                              </Button>
                            )
                          ) : (
                            <span className="text-xs text-slate-300">—</span>
                          )}
                        </TableCell>

                        <TableCell
                          className="px-2 text-right whitespace-nowrap xl:px-3"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Button
                            type="button"
                            size="sm"
                            variant={isDispatchActive ? "default" : "outline"}
                            disabled={!isDispatchActive}
                            className={!isDispatchActive ? "text-slate-400" : undefined}
                            onClick={() =>
                              setDispatchTargetOrder({
                                id: order.id,
                                order_number: order.order_number,
                              })
                            }
                            data-testid={`dispatch-order-btn-${order.order_number}-${item.category}`}
                          >
                            <PackageCheck className="h-3.5 w-3.5" />
                            Dispatch
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  });
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <CreateOrderDrawer
        open={isNewOrderOpen}
        onOpenChange={setIsNewOrderOpen}
        preselectedClientId={preselectedClientId}
      />

      <OrderDispatchDrawer
        orderId={dispatchTargetOrder?.id ?? null}
        orderNumber={dispatchTargetOrder?.order_number}
        onOpenChange={(open) => {
          if (!open) setDispatchTargetOrder(null);
        }}
      />

      <SendToLabourDrawer
        orderId={sendLabourTargetOrder?.id ?? null}
        orderNumber={sendLabourTargetOrder?.order_number}
        onOpenChange={(open) => {
          if (!open) setSendLabourTargetOrder(null);
        }}
      />
    </>
  );
}
