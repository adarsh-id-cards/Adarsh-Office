import * as React from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowUpDown,
  Building2,
  CheckCircle2,
  FilePlus2,
  FileSpreadsheet,
  HardHat,
  PackageCheck,
  Printer,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { orderService } from "@/services/orderService";
import { clientService } from "@/services/clientService";
import { productionService } from "@/services/productionService";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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

function getItemOfficeInfo(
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

function getOrderOfficeRemaining(order: OrderListItem): {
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

export function DashboardPage(): React.ReactElement {
  const { hasPermission } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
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

  const canViewOrders = hasPermission("orders.view");
  const canManageOrders = hasPermission("orders.manage");
  const canManageProduction = hasPermission("production.manage");
  const canViewClients = hasPermission("clients.view");
  const canViewProduction = hasPermission("production.view");

  const [orderSearch, setOrderSearch] = React.useState(() => searchParams.get("search") || "");
  const [orderStageFilter, setOrderStageFilter] = React.useState("all");
  const [onlyInOfficeRemaining, setOnlyInOfficeRemaining] = React.useState(false);

  React.useEffect(() => {
    const q = searchParams.get("search");
    if (q) {
      setOrderSearch(q);
      const next = new URLSearchParams(searchParams);
      next.delete("search");
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const {
    data: ordersData,
    isLoading: isOrdersLoading,
    isError: isOrdersError,
    refetch: refetchOrders,
  } = useQuery({
    queryKey: ["orders", "dashboard-recent"],
    queryFn: async () =>
      (await orderService.listOrders({ page_size: 100 })) ?? { count: 0, results: [] },
    enabled: canViewOrders,
    staleTime: 30_000,
  });

  const { data: completedOrdersData } = useQuery({
    queryKey: ["orders", "dashboard-completed-count"],
    queryFn: async () =>
      (await orderService.listOrders({ status: "completed", page_size: 1 })) ?? {
        count: 0,
        results: [],
      },
    enabled: canViewOrders,
    staleTime: 30_000,
  });

  const { data: cancelledOrdersData } = useQuery({
    queryKey: ["orders", "dashboard-cancelled-count"],
    queryFn: async () =>
      (await orderService.listOrders({ status: "cancelled", page_size: 1 })) ?? {
        count: 0,
        results: [],
      },
    enabled: canViewOrders,
    staleTime: 30_000,
  });

  const { data: clientsData } = useQuery({
    queryKey: ["clients", "dashboard-count"],
    queryFn: async () =>
      (await clientService.listClients({ is_archived: false, page_size: 1 })) ?? {
        count: 0,
        results: [],
      },
    enabled: canViewClients,
    staleTime: 30_000,
  });

  const { data: productionOverview } = useQuery({
    queryKey: ["production", "overview"],
    queryFn: async () => (await productionService.getOverview()) ?? null,
    enabled: canViewProduction,
    staleTime: 30_000,
  });

  const allOrders = ordersData?.results || [];
  const totalOrdersCount = ordersData?.count ?? allOrders.length;
  const completedOrdersCount =
    completedOrdersData?.count ?? allOrders.filter((o) => o.status === "completed").length;
  const cancelledOrdersCount =
    cancelledOrdersData?.count ?? allOrders.filter((o) => o.status === "cancelled").length;
  const activeOrdersCount = Math.max(
    0,
    totalOrdersCount - completedOrdersCount - cancelledOrdersCount,
  );

  const officeTotals = React.useMemo(() => {
    return allOrders.reduce(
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
  }, [allOrders]);

  const filteredOrders = React.useMemo(() => {
    const query = orderSearch.trim().toLowerCase();
    const list = allOrders.filter((order) => {
      if (onlyInOfficeRemaining) {
        const office = getOrderOfficeRemaining(order);
        if (!office.eligible || office.total <= 0) return false;
      }
      if (orderStageFilter === "active") {
        if (order.status === "completed" || order.status === "cancelled") return false;
      } else if (orderStageFilter !== "all") {
        const hasItemStage = (order.items_summary || []).some(
          (it) => getItemStageMeta(order, it).stageKey === orderStageFilter,
        );
        if (order.stage_key !== orderStageFilter && !hasItemStage) {
          return false;
        }
      }
      if (!query) return true;
      if (order.order_number.toLowerCase().includes(query)) return true;
      if (order.client_name.toLowerCase().includes(query)) return true;
      return (order.items_summary || []).some((it) => it.item_name.toLowerCase().includes(query));
    });

    if (onlyInOfficeRemaining) {
      return [...list].sort(
        (a, b) => getOrderOfficeRemaining(b).total - getOrderOfficeRemaining(a).total,
      );
    }
    return list;
  }, [allOrders, orderSearch, orderStageFilter, onlyInOfficeRemaining]);

  return (
    <div className="flex flex-col space-y-3 lg:h-[calc(100dvh-5.25rem)] lg:overflow-hidden">
      {/* 4 Primary Operational Metric Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => {
            setOnlyInOfficeRemaining(false);
            setOrderStageFilter("active");
          }}
          className="block w-full text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600 rounded-[6px]"
        >
          <Card className="h-full transition-colors hover:border-blue-300/90 hover:bg-slate-50/40">
            <CardContent className="flex h-full flex-col justify-between p-3.5 sm:p-4">
              <div className="flex items-start justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Active Orders
                </span>
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[4px] bg-blue-50 text-blue-600">
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                </span>
              </div>
              <div className="mt-2">
                <div className="text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
                  {canViewOrders ? activeOrdersCount.toLocaleString("en-IN") : "—"}
                </div>
                <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                  {canViewOrders ? `${totalOrdersCount.toLocaleString("en-IN")} total` : "Restricted"}
                </p>
              </div>
            </CardContent>
          </Card>
        </button>

        <Link to="/clients" className="block focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600 rounded-[6px]">
          <Card className="h-full transition-colors hover:border-blue-300/90 hover:bg-slate-50/40">
            <CardContent className="flex h-full flex-col justify-between p-3.5 sm:p-4">
              <div className="flex items-start justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Registered Clients
                </span>
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[4px] bg-slate-100 text-slate-600">
                  <Building2 className="h-3.5 w-3.5" />
                </span>
              </div>
              <div className="mt-2">
                <div className="text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
                  {canViewClients ? (clientsData?.count ?? 0).toLocaleString("en-IN") : "—"}
                </div>
                <p className="mt-0.5 text-xs text-slate-500">
                  {canViewClients ? "Active accounts" : "Restricted"}
                </p>
              </div>
            </CardContent>
          </Card>
        </Link>

        <Link to="/production" className="block focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600 rounded-[6px]">
          <Card className="h-full transition-colors hover:border-blue-300/90 hover:bg-slate-50/40">
            <CardContent className="flex h-full flex-col justify-between p-3.5 sm:p-4">
              <div className="flex items-start justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Jobs in Production
                </span>
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[4px] bg-amber-50 text-amber-600">
                  <Printer className="h-3.5 w-3.5" />
                </span>
              </div>
              <div className="mt-2">
                <div className="text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
                  {canViewProduction
                    ? (productionOverview?.incomplete_production ?? 0).toLocaleString("en-IN")
                    : "—"}
                </div>
                <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                  {canViewProduction
                    ? `${(productionOverview?.currently_printing ?? 0).toLocaleString("en-IN")} printing`
                    : "Restricted"}
                </p>
              </div>
            </CardContent>
          </Card>
        </Link>

        <button
          type="button"
          onClick={() => {
            setOnlyInOfficeRemaining(false);
            setOrderStageFilter("completed");
          }}
          className="block w-full text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600 rounded-[6px]"
        >
          <Card className="h-full transition-colors hover:border-blue-300/90 hover:bg-slate-50/40">
            <CardContent className="flex h-full flex-col justify-between p-3.5 sm:p-4">
              <div className="flex items-start justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Completed Orders
                </span>
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[4px] bg-emerald-50 text-emerald-600">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                </span>
              </div>
              <div className="mt-2">
                <div className="text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
                  {canViewOrders ? completedOrdersCount.toLocaleString("en-IN") : "—"}
                </div>
                <p className="mt-0.5 text-xs text-slate-500">
                  {canViewOrders ? "Dispatched in full" : "Restricted"}
                </p>
              </div>
            </CardContent>
          </Card>
        </button>
      </div>

      {/* Combined Orders + Remaining in Office Table */}
      <Card
        className="flex flex-col overflow-hidden lg:min-h-0 lg:flex-1"
        data-testid="orders-dashboard-panel"
      >
        <CardHeader className="shrink-0 space-y-2.5 px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2">
                <CardTitle className="text-[15px] font-semibold text-slate-900">
                  Orders
                </CardTitle>
                {canViewOrders ? (
                  <span className="text-xs font-medium text-slate-500 tabular-nums">
                    ({filteredOrders.length})
                  </span>
                ) : null}
              </div>

              {canViewOrders ? (
                <div
                  className="flex flex-wrap items-center gap-2 rounded-[4px] border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-600 tabular-nums"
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
            </div>

            {canManageOrders ? (
              <Button
                size="sm"
                onClick={() => setIsNewOrderOpen(true)}
                data-testid="qa-new-order"
              >
                <FilePlus2 className="h-3.5 w-3.5" />
                New Order
              </Button>
            ) : null}
          </div>

          {canViewOrders && allOrders.length > 0 ? (
            <div className="flex w-full flex-nowrap items-center gap-2">
              <div className="min-w-0 flex-1">
                <SearchInput
                  value={orderSearch}
                  onChange={(e) => setOrderSearch(e.target.value)}
                  onClear={() => setOrderSearch("")}
                  placeholder="Search order #, client, or item..."
                />
              </div>
              <div className="w-40 shrink-0">
                <Select
                  value={orderStageFilter}
                  onChange={(e) => setOrderStageFilter(e.target.value)}
                  className="h-9"
                  aria-label="Filter orders by stage"
                >
                  <option value="all">All Stages</option>
                  <option value="active">Active Only</option>
                  <option value="in_queue">In Queue</option>
                  <option value="in_printing">Printing</option>
                  <option value="in_making">At Making / Fitting</option>
                  <option value="ready_to_dispatch">Ready to Dispatch</option>
                  <option value="partial_dispatch">Partial Dispatch</option>
                  <option value="completed">Completed</option>
                </Select>
              </div>
            </div>
          ) : null}
        </CardHeader>

        <CardContent className="flex flex-col p-0 lg:min-h-0 lg:flex-1">
          {!canViewOrders ? (
            <div className="py-12 text-center text-xs text-slate-500">
              You do not have permission to view orders.
            </div>
          ) : isOrdersLoading ? (
            <div className="py-12 text-center">
              <Spinner label="Loading orders..." />
            </div>
          ) : isOrdersError ? (
            <div className="py-12 text-center">
              <p className="text-xs text-red-600">Unable to load orders.</p>
              <Button
                variant="outline"
                size="sm"
                className="mt-3"
                onClick={() => void refetchOrders()}
              >
                Retry
              </Button>
            </div>
          ) : filteredOrders.length === 0 ? (
            <div className="py-12 text-center">
              <FileSpreadsheet className="mx-auto h-8 w-8 text-slate-300" />
              <p className="mt-2 text-sm font-medium text-slate-700">
                {allOrders.length === 0 ? "No orders placed yet" : "No matching orders"}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {allOrders.length === 0
                  ? "Create your first original order to begin operations."
                  : onlyInOfficeRemaining
                    ? "No ready/dispatched orders currently have items remaining in office."
                    : "Try clearing the search or stage filter."}
              </p>
              {allOrders.length === 0 && canManageOrders ? (
                <div className="mt-4">
                  <Button size="sm" onClick={() => setIsNewOrderOpen(true)}>
                    <FilePlus2 className="h-3.5 w-3.5" />
                    Create Order
                  </Button>
                </div>
              ) : allOrders.length > 0 ? (
                <div className="mt-3">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setOrderSearch("");
                      setOrderStageFilter("all");
                      setOnlyInOfficeRemaining(false);
                    }}
                  >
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
            >
              <TableHeader>
                <TableRow>
                  <TableHead className="px-3 sm:px-4">Order #</TableHead>
                  <TableHead className="px-2.5 sm:px-3">Client</TableHead>
                  <TableHead className="hidden px-3 md:table-cell">Items</TableHead>
                  <TableHead className="px-2.5 text-right sm:px-3">Qty</TableHead>
                  <TableHead className="hidden px-3 text-center sm:table-cell">Stage</TableHead>
                  <TableHead className="px-2.5 text-left sm:px-3">
                    <button
                      type="button"
                      onClick={() => setOnlyInOfficeRemaining((prev) => !prev)}
                      title="Click to show only orders with items remaining in office"
                      data-testid="sort-in-office-header"
                      className={cn(
                        "inline-flex items-center gap-1 rounded-[4px] px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600",
                        onlyInOfficeRemaining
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
                        className={cn(!isFirstRow && "bg-slate-50/35")}
                      >
                        {isFirstRow ? (
                          <TableCell
                            rowSpan={rowItems.length}
                            className="px-3 font-semibold text-blue-600 tabular-nums whitespace-nowrap align-middle border-r border-slate-100 sm:px-4"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setStageTargetOrder({
                                  id: order.id,
                                  order_number: order.order_number,
                                })
                              }
                              className="hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600 rounded-[3px]"
                            >
                              {order.order_number}
                            </button>
                          </TableCell>
                        ) : null}

                        {isFirstRow ? (
                          <TableCell
                            rowSpan={rowItems.length}
                            className="px-2.5 font-medium text-slate-900 align-middle border-r border-slate-100 sm:px-3"
                          >
                            <Link
                              to={`/clients/${order.client}`}
                              className="block max-w-[120px] sm:max-w-[200px] md:max-w-[240px] truncate hover:text-blue-600 hover:underline"
                              title={order.client_name}
                            >
                              {order.client_name}
                            </Link>
                          </TableCell>
                        ) : null}

                        <TableCell className="hidden px-3 text-xs text-slate-700 md:table-cell">
                          <span className="font-medium text-slate-800">{item.item_name}</span>
                        </TableCell>

                        <TableCell className="px-2.5 text-right font-medium text-slate-800 tabular-nums whitespace-nowrap sm:px-3">
                          {item.ordered_quantity.toLocaleString("en-IN")}
                        </TableCell>

                        <TableCell className="hidden px-3 text-center whitespace-nowrap sm:table-cell">
                          <OrderStageDropdown
                            order={order}
                            item={item}
                            canManage={canManageProduction || canManageOrders}
                          />
                        </TableCell>

                        <TableCell className="px-2.5 text-left whitespace-nowrap sm:px-3">
                          {!itemOffice.eligible ? (
                            <span className="text-xs text-slate-400">—</span>
                          ) : itemOffice.left === 0 ? (
                            <Badge variant="success">0 left</Badge>
                          ) : (
                            <span className="inline-flex items-center rounded-[4px] bg-amber-50 px-2 py-0.5 text-[11.5px] font-semibold text-amber-800 ring-1 ring-inset ring-amber-600/20 tabular-nums">
                              {itemOffice.left.toLocaleString("en-IN")} left
                            </span>
                          )}
                        </TableCell>

                        <TableCell className="px-3 text-right whitespace-nowrap sm:px-4">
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

      <CreateOrderDrawer open={isNewOrderOpen} onOpenChange={setIsNewOrderOpen} />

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
    </div>
  );
}
