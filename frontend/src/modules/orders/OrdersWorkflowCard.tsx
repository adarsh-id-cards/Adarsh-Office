import * as React from "react";
import { Link } from "react-router-dom";
import {
  ArrowUpDown,
  Check,
  ChevronDown,
  CreditCard,
  FilePlus2,
  FileSpreadsheet,
  HardHat,
  PackageCheck,
  Tag,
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
import { OrderStageDrawer } from "@/modules/orders/OrderStageDrawer";
import { OrderStageDropdown, getItemStageMeta } from "@/modules/orders/OrderStageDropdown";
import { SendToLabourDrawer } from "@/modules/orders/SendToLabourDrawer";
import type { OrderListItem, OrderListSummaryItem } from "@/types/orders";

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
  const left = Math.max(0, item.ordered_quantity - item.dispatched_quantity);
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
    const total = Math.max(0, order.total_ordered_quantity - order.total_dispatched_quantity);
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
  onlyInOfficeRemaining?: boolean;
  onOnlyInOfficeRemainingChange?: (next: boolean) => void;
  tableFooter?: React.ReactNode;
  testId?: string;
}

export function OrdersWorkflowCard({
  title,
  orders,
  totalCount,
  scopeTotals,
  isLoading,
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
  onlyInOfficeRemaining,
  onOnlyInOfficeRemainingChange,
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
  const [internalOnlyInOffice, setInternalOnlyInOffice] = React.useState(false);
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
  const [stageTargetOrder, setStageTargetOrder] = React.useState<{
    id: string;
    order_number: string;
  } | null>(null);

  const effectiveSearch = searchValue !== undefined ? searchValue : internalSearch;
  const effectiveScope = orderScope !== undefined ? orderScope : internalScope;
  const effectiveStageFilter = stageFilter !== undefined ? stageFilter : internalStageFilter;
  const effectiveOnlyInOffice =
    onlyInOfficeRemaining !== undefined ? onlyInOfficeRemaining : internalOnlyInOffice;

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

  const toggleOnlyInOffice = () => {
    const next = !effectiveOnlyInOffice;
    if (onOnlyInOfficeRemainingChange) {
      onOnlyInOfficeRemainingChange(next);
    } else {
      setInternalOnlyInOffice(next);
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
      if (showClientColumn && order.client_name.toLowerCase().includes(query)) return true;
      return (order.items_summary || []).some((it) => it.item_name.toLowerCase().includes(query));
    });

    if (effectiveOnlyInOffice) {
      return [...list].sort(
        (a, b) => getOrderOfficeRemaining(b).total - getOrderOfficeRemaining(a).total,
      );
    }
    return list;
  }, [
    orders,
    effectiveSearch,
    effectiveScope,
    effectiveStageFilter,
    effectiveOnlyInOffice,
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
                  "inline-flex h-9 items-center gap-2 rounded-[4px] border bg-white px-3 text-[13px] font-semibold text-slate-900 transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600",
                  effectiveScope === "all"
                    ? "border-slate-300"
                    : "border-blue-300 bg-blue-50/60 text-blue-800 hover:bg-blue-50",
                )}
              >
                <span>{scopeButtonLabel}</span>
                {canViewOrders ? (
                  <span className="rounded-[3px] bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-600 tabular-nums">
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
                  className="absolute left-0 z-30 mt-1.5 w-52 rounded-[6px] border border-slate-200 bg-white p-1 shadow-lg"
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
              <div className="w-36 shrink-0 sm:w-40">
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

        <CardContent className="flex flex-col p-0 lg:min-h-0 lg:flex-1">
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
                  <TableHead className="px-3 sm:px-4">Order #</TableHead>
                  {showClientColumn ? (
                    <TableHead className="px-2.5 sm:px-3">Client</TableHead>
                  ) : null}
                  <TableHead className="hidden px-3 md:table-cell">Items</TableHead>
                  <TableHead className="px-2.5 text-right sm:px-3">Qty</TableHead>
                  <TableHead className="hidden px-3 text-center sm:table-cell">Stage</TableHead>
                  <TableHead className="px-2.5 text-left sm:px-3">
                    <button
                      type="button"
                      onClick={toggleOnlyInOffice}
                      title="Click to show only orders with items remaining in office"
                      data-testid="sort-in-office-header"
                      className={cn(
                        "inline-flex items-center gap-1 rounded-[4px] px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600",
                        effectiveOnlyInOffice
                          ? "bg-blue-50 text-blue-700 ring-1 ring-blue-300"
                          : "text-slate-500 hover:bg-slate-100 hover:text-slate-900",
                      )}
                    >
                      <span>In Office</span>
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </TableHead>
                  <TableHead className="px-3 text-right sm:px-4">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredOrders.map((order) => {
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
                            production_job: null,
                          },
                        ];

                  return rowItems.map((item, idx) => {
                    const isFirstRow = idx === 0;
                    const itemOffice = getItemOfficeInfo(order, item);
                    const job = item.production_job;
                    const isLanyard = item.category === "lanyard";
                    const isLanyardFittingByLabourActive =
                      canManageProduction &&
                      isLanyard &&
                      Boolean(
                        job &&
                          job.printing_status === "completed" &&
                          !job.is_production_completed &&
                          job.making_location === "by_labour",
                      );
                    const isDispatchActive =
                      canManageOrders && itemOffice.eligible && itemOffice.left > 0;

                    return (
                      <TableRow
                        key={`${order.id}-${item.id}`}
                        onClick={() =>
                          setStageTargetOrder({
                            id: order.id,
                            order_number: order.order_number,
                          })
                        }
                        className={cn(
                          "cursor-pointer transition-colors hover:bg-slate-50/90",
                          !isFirstRow && "bg-slate-50/35 hover:bg-slate-100/60",
                        )}
                      >
                        {isFirstRow ? (
                          <TableCell
                            rowSpan={rowItems.length}
                            className="px-3 font-semibold text-blue-600 tabular-nums whitespace-nowrap align-middle border-r border-slate-100 sm:px-4"
                          >
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setStageTargetOrder({
                                  id: order.id,
                                  order_number: order.order_number,
                                });
                              }}
                              className="hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600 rounded-[3px]"
                            >
                              {order.order_number}
                            </button>
                          </TableCell>
                        ) : null}

                        {showClientColumn && isFirstRow ? (
                          <TableCell
                            rowSpan={rowItems.length}
                            className="px-2.5 font-medium text-slate-900 align-middle border-r border-slate-100 sm:px-3"
                          >
                            <Link
                              to={`/clients/${order.client}`}
                              onClick={(e) => e.stopPropagation()}
                              className="block max-w-[120px] sm:max-w-[200px] md:max-w-[240px] truncate hover:text-blue-600 hover:underline"
                              title={order.client_name}
                            >
                              {order.client_name}
                            </Link>
                          </TableCell>
                        ) : null}

                        <TableCell
                          data-testid={`item-category-cell-${order.order_number}-${item.category}`}
                          className={cn(
                            "hidden px-3 text-xs md:table-cell",
                            item.category === "id_card"
                              ? "bg-sky-50/85 text-sky-950"
                              : "bg-violet-50/85 text-violet-950",
                          )}
                        >
                          <span className="inline-flex items-center gap-1.5 font-medium">
                            {item.category === "id_card" ? (
                              <CreditCard className="h-3.5 w-3.5 shrink-0 text-sky-600" />
                            ) : (
                              <Tag className="h-3.5 w-3.5 shrink-0 text-violet-600" />
                            )}
                            <span>{item.item_name}</span>
                          </span>
                        </TableCell>

                        <TableCell className="px-2.5 text-right font-medium text-slate-800 tabular-nums whitespace-nowrap sm:px-3">
                          {item.ordered_quantity.toLocaleString("en-IN")}
                        </TableCell>

                        <TableCell
                          className="hidden px-3 text-center whitespace-nowrap sm:table-cell"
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

                        <TableCell className="px-2.5 text-left whitespace-nowrap sm:px-3">
                          {!itemOffice.eligible ? (
                            <span className="inline-flex h-8 w-[96px] items-center justify-center text-xs text-slate-400">
                              —
                            </span>
                          ) : itemOffice.left === 0 ? (
                            <span
                              data-testid={`in-office-badge-${order.order_number}-${item.category}`}
                              className="inline-flex h-8 w-[96px] items-center justify-center rounded-[4px] border border-emerald-200 bg-emerald-50 px-2.5 text-[12.5px] font-medium text-emerald-700 tabular-nums whitespace-nowrap"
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
                              title="Click to dispatch remaining items in office"
                              data-testid={`in-office-badge-${order.order_number}-${item.category}`}
                              className="inline-flex h-8 w-[96px] items-center justify-center rounded-[4px] border border-amber-200 bg-amber-50 px-2.5 text-[12.5px] font-semibold text-amber-800 transition-colors hover:bg-amber-100 tabular-nums whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                            >
                              {itemOffice.left.toLocaleString("en-IN")} left
                            </button>
                          ) : (
                            <span
                              data-testid={`in-office-badge-${order.order_number}-${item.category}`}
                              className="inline-flex h-8 w-[96px] items-center justify-center rounded-[4px] border border-amber-200 bg-amber-50 px-2.5 text-[12.5px] font-semibold text-amber-800 tabular-nums whitespace-nowrap"
                            >
                              {itemOffice.left.toLocaleString("en-IN")} left
                            </span>
                          )}
                        </TableCell>

                        <TableCell
                          className="px-3 text-right whitespace-nowrap sm:px-4"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {isLanyard ? (
                              <Button
                                type="button"
                                size="sm"
                                variant={isLanyardFittingByLabourActive ? "outline" : "ghost"}
                                disabled={!isLanyardFittingByLabourActive}
                                onClick={() =>
                                  setSendLabourTargetOrder({
                                    id: order.id,
                                    order_number: order.order_number,
                                  })
                                }
                                title={
                                  isLanyardFittingByLabourActive
                                    ? "Send lanyards & fitting materials to labour"
                                    : "Active when lanyards are At Fitting and assigned By Labour"
                                }
                                data-testid={`send-to-labour-btn-${order.order_number}`}
                              >
                                <HardHat className="h-3.5 w-3.5" />
                                Send To Labour
                              </Button>
                            ) : null}
                            <Button
                              type="button"
                              size="sm"
                              variant={isDispatchActive ? "default" : "outline"}
                              disabled={!isDispatchActive}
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
                          </div>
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

      <OrderStageDrawer
        orderId={stageTargetOrder?.id ?? null}
        orderNumber={stageTargetOrder?.order_number}
        onOpenChange={(open) => {
          if (!open) setStageTargetOrder(null);
        }}
      />
    </>
  );
}
