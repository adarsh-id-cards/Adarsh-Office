import * as React from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Building2,
  CheckCircle2,
  FilePlus2,
  FileSpreadsheet,
  Package,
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
import { getOrderStageBadgeVariant } from "@/lib/utils";
import { CreateOrderDrawer } from "@/modules/orders/CreateOrderDrawer";

export function DashboardPage(): React.ReactElement {
  const { hasPermission } = useAuth();
  const [isNewOrderOpen, setIsNewOrderOpen] = React.useState(false);

  const canViewOrders = hasPermission("orders.view");
  const canManageOrders = hasPermission("orders.manage");
  const canViewClients = hasPermission("clients.view");
  const canViewProduction = hasPermission("production.view");

  const [orderSearch, setOrderSearch] = React.useState("");
  const [orderStageFilter, setOrderStageFilter] = React.useState("all");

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

  const [pendingSearch, setPendingSearch] = React.useState("");
  const [pendingCategoryFilter, setPendingCategoryFilter] = React.useState<
    "all" | "id_card" | "lanyard"
  >("all");

  const {
    data: pendingSummary,
    isLoading: isPendingLoading,
    isError: isPendingError,
  } = useQuery({
    queryKey: ["orders", "pending-summary"],
    queryFn: async () =>
      (await orderService.getPendingSummary()) ?? {
        total_remaining_quantity: 0,
        total_id_card_remaining: 0,
        total_lanyard_remaining: 0,
        client_count: 0,
        order_count: 0,
        clients: [],
      },
    enabled: canViewOrders,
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
  const filteredOrders = React.useMemo(() => {
    const query = orderSearch.trim().toLowerCase();
    return allOrders.filter((order) => {
      if (orderStageFilter === "active") {
        if (order.status === "completed" || order.status === "cancelled") return false;
      } else if (orderStageFilter !== "all" && order.stage_key !== orderStageFilter) {
        return false;
      }
      if (!query) return true;
      if (order.order_number.toLowerCase().includes(query)) return true;
      if (order.client_name.toLowerCase().includes(query)) return true;
      return (order.items_summary || []).some((it) => it.item_name.toLowerCase().includes(query));
    });
  }, [allOrders, orderSearch, orderStageFilter]);

  const officeReadyClients = React.useMemo(() => {
    const clients = pendingSummary?.clients || [];
    const READY_OR_DISPATCHED_STAGES = new Set([
      "ready_to_dispatch",
      "partial_dispatch",
      "completed",
    ]);

    return clients
      .map((client) => {
        const readyOrders = client.orders.filter(
          (ord) => ord.stage_key && READY_OR_DISPATCHED_STAGES.has(ord.stage_key),
        );
        if (readyOrders.length === 0) return null;
        const idCardQty = readyOrders.reduce((s, o) => s + o.id_card_remaining_quantity, 0);
        const lanyardQty = readyOrders.reduce((s, o) => s + o.lanyard_remaining_quantity, 0);
        const totalQty = readyOrders.reduce((s, o) => s + o.total_remaining_quantity, 0);
        return {
          ...client,
          orders: readyOrders,
          id_card_remaining_quantity: idCardQty,
          lanyard_remaining_quantity: lanyardQty,
          total_remaining_quantity: totalQty,
        };
      })
      .filter((c): c is NonNullable<typeof c> => c !== null);
  }, [pendingSummary?.clients]);

  const officeTotals = React.useMemo(() => {
    return officeReadyClients.reduce(
      (acc, client) => ({
        total: acc.total + client.total_remaining_quantity,
        idCards: acc.idCards + client.id_card_remaining_quantity,
        lanyards: acc.lanyards + client.lanyard_remaining_quantity,
      }),
      { total: 0, idCards: 0, lanyards: 0 },
    );
  }, [officeReadyClients]);

  const filteredPendingClients = React.useMemo(() => {
    const query = pendingSearch.trim().toLowerCase();

    return officeReadyClients
      .filter((client) => {
        if (pendingCategoryFilter === "id_card" && client.id_card_remaining_quantity <= 0) {
          return false;
        }
        if (pendingCategoryFilter === "lanyard" && client.lanyard_remaining_quantity <= 0) {
          return false;
        }
        if (!query) return true;
        if (client.client_name.toLowerCase().includes(query)) return true;
        return client.orders.some(
          (o) =>
            o.order_number.toLowerCase().includes(query) ||
            o.items.some((it) => it.item_name.toLowerCase().includes(query)),
        );
      })
      .sort((a, b) => {
        if (pendingCategoryFilter === "id_card") {
          return b.id_card_remaining_quantity - a.id_card_remaining_quantity;
        }
        if (pendingCategoryFilter === "lanyard") {
          return b.lanyard_remaining_quantity - a.lanyard_remaining_quantity;
        }
        return b.total_remaining_quantity - a.total_remaining_quantity;
      });
  }, [officeReadyClients, pendingSearch, pendingCategoryFilter]);

  return (
    <div className="flex flex-col space-y-3 lg:h-[calc(100dvh-5.25rem)] lg:overflow-hidden">
      {/* 4 Primary Operational Metric Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => setOrderStageFilter("active")}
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
          onClick={() => setOrderStageFilter("completed")}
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

      {/* Main Grid: Recent Orders & Remaining in Office */}
      <div className="grid grid-cols-1 gap-3 lg:min-h-0 lg:flex-1 lg:grid-cols-12">
        {/* Recent Orders Table (7 cols on lg) */}
        <div className="flex min-w-0 flex-col lg:col-span-7 lg:min-h-0">
          <Card className="flex flex-col overflow-hidden lg:min-h-0 lg:flex-1">
            <CardHeader className="shrink-0 space-y-2.5 px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-center gap-2">
                  <CardTitle className="text-[15px] font-semibold text-slate-900">
                    Recent Orders
                  </CardTitle>
                  {canViewOrders ? (
                    <span className="text-xs font-medium text-slate-500 tabular-nums">
                      ({filteredOrders.length})
                    </span>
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
                      <option value="in_making">At Making</option>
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
                  <Spinner label="Loading recent orders..." />
                </div>
              ) : isOrdersError ? (
                <div className="py-12 text-center">
                  <p className="text-xs text-red-600">Unable to load recent orders.</p>
                  <Button variant="outline" size="sm" className="mt-3" onClick={() => void refetchOrders()}>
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
                        }}
                      >
                        Reset Filter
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
                      <TableHead className="px-2.5 sm:px-4">Order #</TableHead>
                      <TableHead className="px-2 sm:px-3">Client</TableHead>
                      <TableHead className="hidden px-3 xl:table-cell">Items</TableHead>
                      <TableHead className="px-2 text-right sm:px-3">Qty</TableHead>
                      <TableHead className="hidden px-3 text-center md:table-cell">Stage</TableHead>
                      <TableHead className="px-2.5 text-center sm:px-4">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredOrders.map((order) => (
                      <TableRow key={order.id}>
                        <TableCell className="px-2.5 font-semibold text-blue-600 tabular-nums whitespace-nowrap sm:px-4">
                          <Link to={`/orders/${order.id}`} className="hover:underline">
                            {order.order_number}
                          </Link>
                        </TableCell>
                        <TableCell className="px-2 font-medium text-slate-900 sm:px-3">
                          <Link
                            to={`/clients/${order.client}`}
                            className="block max-w-[104px] sm:max-w-[180px] truncate hover:text-blue-600 hover:underline"
                            title={order.client_name}
                          >
                            {order.client_name}
                          </Link>
                        </TableCell>
                        <TableCell className="hidden px-3 text-xs text-slate-700 xl:table-cell">
                          {order.items_summary && order.items_summary.length > 1 ? (
                            <div className="space-y-0.5">
                              {order.items_summary.map((it) => (
                                <div key={it.id} className="flex items-center justify-between gap-3">
                                  <span className="truncate">{it.item_name}</span>
                                  <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                                    {it.ordered_quantity.toLocaleString("en-IN")}
                                  </span>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <span>{order.items_summary?.[0]?.item_name || "—"}</span>
                          )}
                        </TableCell>
                        <TableCell className="px-2 text-right font-medium text-slate-800 tabular-nums whitespace-nowrap sm:px-3">
                          {order.total_ordered_quantity.toLocaleString("en-IN")}
                        </TableCell>
                        <TableCell className="hidden px-3 text-center whitespace-nowrap md:table-cell">
                          <Link to={`/orders/${order.id}`} className="inline-block">
                            <Badge dot variant={getOrderStageBadgeVariant(order.stage_key, order.status)}>
                              {order.stage_label || order.status_label}
                            </Badge>
                          </Link>
                        </TableCell>
                        <TableCell className="px-2.5 text-center whitespace-nowrap sm:px-4">
                          <Link
                            to={`/orders/${order.id}`}
                            className="inline-flex h-8 items-center rounded-[4px] border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-50"
                          >
                            Details
                          </Link>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Clients & Orders with Highest Remaining in Office (5 cols on lg) */}
        <div className="flex min-w-0 flex-col lg:col-span-5 lg:min-h-0">
          <Card
            className="flex flex-col overflow-hidden lg:min-h-0 lg:flex-1"
            data-testid="pending-office-panel"
          >
            <CardHeader className="shrink-0 space-y-3 px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <CardTitle className="text-[15px] font-semibold text-slate-900 whitespace-nowrap">
                      Remaining in Office
                    </CardTitle>
                    {canViewOrders && pendingSummary ? (
                      <div className="flex items-center gap-2 text-xs text-slate-500 tabular-nums">
                        <span className="font-semibold text-slate-700">
                          {officeTotals.total.toLocaleString("en-IN")} total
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
                </div>
              </div>

              {canViewOrders ? (
                <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                  <div className="flex-1 min-w-0">
                    <SearchInput
                      value={pendingSearch}
                      onChange={(e) => setPendingSearch(e.target.value)}
                      onClear={() => setPendingSearch("")}
                      placeholder="Search client or order..."
                      aria-label="Filter remaining orders by client or order"
                      className="bg-slate-50/70 focus:bg-white"
                    />
                  </div>
                  <div className="inline-flex h-9 shrink-0 items-center rounded-[4px] border border-slate-200 bg-slate-100 p-0.5">
                    {(
                      [
                        { id: "all", label: "All" },
                        { id: "id_card", label: "ID Cards" },
                        { id: "lanyard", label: "Lanyards" },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setPendingCategoryFilter(tab.id)}
                        className={`inline-flex h-full items-center justify-center rounded-[3px] px-3 text-[12.5px] font-medium transition-colors whitespace-nowrap ${
                          pendingCategoryFilter === tab.id
                            ? "bg-white text-slate-900 shadow-sm"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </CardHeader>

            <CardContent className="flex flex-col p-0 lg:min-h-0 lg:flex-1">
              {!canViewOrders ? (
                <div className="py-10 text-center text-xs text-slate-500">
                  Restricted for your role.
                </div>
              ) : isPendingLoading ? (
                <div className="py-10 text-center">
                  <Spinner label="Loading..." />
                </div>
              ) : isPendingError ? (
                <div className="py-10 text-center text-xs text-red-600">
                  Unable to load pending balances.
                </div>
              ) : filteredPendingClients.length === 0 ? (
                <div className="px-4 py-10 text-center">
                  <Package className="mx-auto h-7 w-7 text-slate-300" />
                  <p className="mt-2 text-xs font-medium text-slate-600">
                    {pendingSearch || pendingCategoryFilter !== "all"
                      ? "No matching pending orders"
                      : "All orders dispatched"}
                  </p>
                </div>
              ) : (
                <div
                  className="max-h-[468px] divide-y divide-slate-100 overflow-y-auto lg:max-h-none lg:flex-1"
                  data-testid="pending-office-scroll-list"
                >
                  {filteredPendingClients.map((client) => (
                    <div
                      key={client.client_id}
                      className="px-5 py-3.5 transition-colors hover:bg-slate-50/40"
                    >
                      {/* Client heading & remaining count */}
                      <div className="flex items-center justify-between gap-3">
                        <Link
                          to={`/clients/${client.client_id}`}
                          className="truncate text-[13.5px] font-semibold text-slate-900 hover:text-blue-600 hover:underline"
                          title={client.client_name}
                        >
                          {client.client_name}
                        </Link>
                        <span className="inline-flex shrink-0 items-center rounded-[4px] bg-amber-50 px-2 py-0.5 text-[11.5px] font-semibold text-amber-800 ring-1 ring-inset ring-amber-600/20 tabular-nums">
                          {client.total_remaining_quantity.toLocaleString("en-IN")} left
                        </span>
                      </div>

                      {/* Category breakdown */}
                      <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-500 tabular-nums">
                        {client.id_card_remaining_quantity > 0 ? (
                          <span className="inline-flex items-center gap-1.5">
                            <span className="h-1.5 w-1.5 rounded-[2px] bg-indigo-500" />
                            <span>ID Cards</span>
                            <span className="font-medium text-slate-700">
                              {client.id_card_remaining_quantity.toLocaleString("en-IN")}
                            </span>
                          </span>
                        ) : null}
                        {client.lanyard_remaining_quantity > 0 ? (
                          <span className="inline-flex items-center gap-1.5">
                            <span className="h-1.5 w-1.5 rounded-[2px] bg-violet-500" />
                            <span>Lanyards</span>
                            <span className="font-medium text-slate-700">
                              {client.lanyard_remaining_quantity.toLocaleString("en-IN")}
                            </span>
                          </span>
                        ) : null}
                      </div>

                      {/* Client pending order rows */}
                      <div className="mt-2 space-y-0.5 border-l-2 border-slate-100 pl-2.5">
                        {client.orders.map((ord) => (
                          <Link
                            key={ord.id}
                            to={`/orders/${ord.id}`}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-[4px] px-2 py-1 text-xs transition-colors hover:bg-slate-100/80"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <span className="font-semibold text-blue-600 tabular-nums">
                                {ord.order_number}
                              </span>
                              <Badge
                                variant={getOrderStageBadgeVariant(ord.stage_key, ord.status)}
                                className="h-4 px-1.5 py-0 text-[10px]"
                              >
                                {ord.stage_label || ord.status_label}
                              </Badge>
                            </div>
                            <div className="flex items-center gap-2.5 text-[11.5px] text-slate-600 tabular-nums">
                              {ord.id_card_remaining_quantity > 0 ? (
                                <span>
                                  ID {ord.id_card_remaining_quantity.toLocaleString("en-IN")}
                                </span>
                              ) : null}
                              {ord.lanyard_remaining_quantity > 0 ? (
                                <span>
                                  Lanyard {ord.lanyard_remaining_quantity.toLocaleString("en-IN")}
                                </span>
                              ) : null}
                            </div>
                          </Link>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      <CreateOrderDrawer open={isNewOrderOpen} onOpenChange={setIsNewOrderOpen} />
    </div>
  );
}
