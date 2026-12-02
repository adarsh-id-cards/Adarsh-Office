import * as React from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  FilePlus2,
  FileSpreadsheet,
  Package,
  Printer,
  RefreshCw,
  Search,
  UserPlus,
  X,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { orderService } from "@/services/orderService";
import { clientService } from "@/services/clientService";
import { productionService } from "@/services/productionService";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { PageHeader } from "@/components/shared/PageHeader";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatCurrentBusinessDate } from "@/lib/utils";
import { getOrderStatusBadgeVariant } from "@/modules/orders/OrdersListPage";

function getTimeGreeting(): string {
  try {
    const hourStr = new Intl.DateTimeFormat("en-US", {
      hour: "numeric",
      hour12: false,
      timeZone: "Asia/Kolkata",
    }).format(new Date());
    const hour = Number.parseInt(hourStr, 10) % 24;
    if (hour < 12) return "Good morning";
    if (hour < 17) return "Good afternoon";
    return "Good evening";
  } catch {
    const hour = new Date().getHours();
    if (hour < 12) return "Good morning";
    if (hour < 17) return "Good afternoon";
    return "Good evening";
  }
}

export function DashboardPage(): React.ReactElement {
  const { user, hasPermission } = useAuth();
  const navigate = useNavigate();
  const currentDateText = React.useMemo(() => formatCurrentBusinessDate(), []);
  const greeting = React.useMemo(() => getTimeGreeting(), []);

  const canViewOrders = hasPermission("orders.view");
  const canManageOrders = hasPermission("orders.manage");
  const canViewClients = hasPermission("clients.view");
  const canViewProduction = hasPermission("production.view");

  const {
    data: ordersData,
    isLoading: isOrdersLoading,
    isError: isOrdersError,
  } = useQuery({
    queryKey: ["orders", "dashboard-recent"],
    queryFn: async () =>
      (await orderService.listOrders({ page_size: 20 })) ?? { count: 0, results: [] },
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
  const recentOrders = allOrders.slice(0, 8);

  const filteredPendingClients = React.useMemo(() => {
    const clients = pendingSummary?.clients || [];
    const query = pendingSearch.trim().toLowerCase();

    return clients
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
  }, [pendingSummary?.clients, pendingSearch, pendingCategoryFilter]);

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <PageHeader
        title={`${greeting}, ${user?.full_name || "User"}`}
        subtitle={currentDateText}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canManageOrders ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => navigate("/orders/replacements/new")}
                data-testid="qa-new-replacement"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                New Replacement
              </Button>
            ) : null}
            {canViewClients ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => navigate("/clients")}
                data-testid="qa-add-client"
              >
                <UserPlus className="h-3.5 w-3.5" />
                Clients Directory
              </Button>
            ) : null}
            {canManageOrders ? (
              <Button
                size="sm"
                onClick={() => navigate("/orders/new")}
                data-testid="qa-new-order"
              >
                <FilePlus2 className="h-3.5 w-3.5" />
                New Original Order
              </Button>
            ) : null}
          </div>
        }
      />

      {/* 4 Primary Operational Metric Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="hover:border-slate-300 transition-colors">
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Active Orders
              </span>
              <div className="flex h-7 w-7 items-center justify-center rounded-[6px] bg-blue-50 text-blue-700">
                <FileSpreadsheet className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-2 text-2xl font-bold tracking-tight text-slate-900">
              {canViewOrders ? activeOrdersCount : "—"}
            </div>
            <p className="mt-1 text-xs text-slate-500">
              {canViewOrders ? `${totalOrdersCount} total` : "Restricted"}
            </p>
          </CardContent>
        </Card>

        <Card className="hover:border-slate-300 transition-colors">
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Registered Clients
              </span>
              <div className="flex h-7 w-7 items-center justify-center rounded-[6px] bg-slate-100 text-slate-700">
                <Building2 className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-2 text-2xl font-bold tracking-tight text-slate-900">
              {canViewClients ? (clientsData?.count ?? 0) : "—"}
            </div>
            <p className="mt-1 text-xs text-slate-500">
              {canViewClients ? "Active accounts" : "Restricted"}
            </p>
          </CardContent>
        </Card>

        <Card className="hover:border-slate-300 transition-colors">
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Jobs in Production
              </span>
              <div className="flex h-7 w-7 items-center justify-center rounded-[6px] bg-amber-50 text-amber-700">
                <Printer className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-2 text-2xl font-bold tracking-tight text-amber-900">
              {canViewProduction ? (productionOverview?.incomplete_production ?? 0) : "—"}
            </div>
            <p className="mt-1 text-xs text-slate-500">
              {canViewProduction
                ? `${productionOverview?.currently_printing ?? 0} printing`
                : "Restricted"}
            </p>
          </CardContent>
        </Card>

        <Card className="hover:border-slate-300 transition-colors">
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Completed Orders
              </span>
              <div className="flex h-7 w-7 items-center justify-center rounded-[6px] bg-emerald-50 text-emerald-700">
                <CheckCircle2 className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-2 text-2xl font-bold tracking-tight text-emerald-900">
              {canViewOrders ? completedOrdersCount : "—"}
            </div>
            <p className="mt-1 text-xs text-slate-500">
              {canViewOrders ? "Dispatched in full" : "Restricted"}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Main Grid: Recent Orders & Remaining in Office */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Recent Orders Table (7 cols on lg) */}
        <div className="min-w-0 lg:col-span-7">
          <Card>
            <CardHeader className="flex flex-col gap-2 py-3.5 sm:flex-row sm:items-center sm:justify-between">
              <CardTitle className="text-[15px] font-semibold text-slate-900">
                Recent Orders
              </CardTitle>
              <Button
                variant="outline"
                size="sm"
                onClick={() => navigate("/orders")}
                className="self-start text-xs sm:self-auto"
              >
                View All
                <ArrowRight className="ml-1 h-3.5 w-3.5" />
              </Button>
            </CardHeader>
            <CardContent className="p-0">
              {!canViewOrders ? (
                <div className="py-12 text-center text-xs text-slate-500">
                  You do not have permission to view orders.
                </div>
              ) : isOrdersLoading ? (
                <div className="py-12 text-center">
                  <Spinner label="Loading recent orders..." />
                </div>
              ) : isOrdersError ? (
                <div className="py-12 text-center text-xs text-red-600">
                  Unable to load recent orders. Please refresh the page.
                </div>
              ) : recentOrders.length === 0 ? (
                <div className="py-12 text-center">
                  <FileSpreadsheet className="mx-auto h-8 w-8 text-slate-300" />
                  <p className="mt-2 text-sm font-medium text-slate-700">No orders placed yet</p>
                  <p className="mt-1 text-xs text-slate-500">
                    Create your first original order to begin operations.
                  </p>
                  {canManageOrders ? (
                    <div className="mt-4">
                      <Button size="sm" onClick={() => navigate("/orders/new")}>
                        <FilePlus2 className="h-3.5 w-3.5" />
                        Create Order
                      </Button>
                    </div>
                  ) : null}
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="px-2 whitespace-nowrap">Order #</TableHead>
                      <TableHead className="px-2">Client</TableHead>
                      <TableHead className="px-2 whitespace-nowrap">Type</TableHead>
                      <TableHead className="px-2 text-right whitespace-nowrap">Qty</TableHead>
                      <TableHead className="px-2 whitespace-nowrap">Status</TableHead>
                      <TableHead className="px-2 text-right whitespace-nowrap">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {recentOrders.map((order) => (
                      <TableRow key={order.id}>
                        <TableCell className="px-2 font-mono text-xs font-semibold text-blue-700 whitespace-nowrap">
                          <Link to={`/orders/${order.id}`} className="hover:underline">
                            {order.order_number}
                          </Link>
                        </TableCell>
                        <TableCell className="px-2 text-xs font-medium text-slate-900">
                          <Link
                            to={`/clients/${order.client}`}
                            className="block max-w-[115px] xl:max-w-[155px] truncate hover:underline"
                            title={order.client_name}
                          >
                            {order.client_name}
                          </Link>
                        </TableCell>
                        <TableCell className="px-2 text-xs text-slate-600 whitespace-nowrap">
                          {order.order_type === "replacement" ? "Replacement" : "Original"}
                        </TableCell>
                        <TableCell className="px-2 text-right font-mono text-xs whitespace-nowrap">
                          {order.total_ordered_quantity.toLocaleString("en-IN")}
                        </TableCell>
                        <TableCell className="px-2 whitespace-nowrap">
                          <Badge
                            variant={getOrderStatusBadgeVariant(order.status)}
                            className="px-1.5 text-[10.5px]"
                          >
                            {order.status_label}
                          </Badge>
                        </TableCell>
                        <TableCell className="px-2 text-right whitespace-nowrap">
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-7 px-2 text-xs"
                            onClick={() => navigate(`/orders/${order.id}`)}
                          >
                            Details
                          </Button>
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
        <div className="min-w-0 lg:col-span-5">
          <Card className="flex flex-col" data-testid="pending-office-panel">
            <CardHeader className="space-y-3 border-b border-slate-100 py-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <CardTitle className="text-[15px] font-semibold text-slate-900">
                    Remaining in Office
                  </CardTitle>
                  {canViewOrders && pendingSummary ? (
                    <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                      {pendingSummary.total_remaining_quantity.toLocaleString("en-IN")} total
                      {" · "}
                      <span className="text-indigo-700 font-medium">
                        ID {pendingSummary.total_id_card_remaining.toLocaleString("en-IN")}
                      </span>
                      {" · "}
                      <span className="text-purple-700 font-medium">
                        Lanyards {pendingSummary.total_lanyard_remaining.toLocaleString("en-IN")}
                      </span>
                    </p>
                  ) : null}
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => navigate("/clients")}
                  className="shrink-0 text-xs"
                  data-testid="qa-pending-clients"
                >
                  Clients
                  <ArrowRight className="ml-1 h-3.5 w-3.5" />
                </Button>
              </div>

              {canViewOrders ? (
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <div className="relative flex-1 min-w-0">
                    <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
                    <Input
                      value={pendingSearch}
                      onChange={(e) => setPendingSearch(e.target.value)}
                      placeholder="Search client or order..."
                      aria-label="Filter remaining orders by client or order"
                      className="h-8 pl-8 pr-7 text-xs"
                    />
                    {pendingSearch ? (
                      <button
                        type="button"
                        onClick={() => setPendingSearch("")}
                        className="absolute right-2 top-2 rounded p-0.5 text-slate-400 hover:text-slate-700"
                        aria-label="Clear filter"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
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
                        className={`rounded-[6px] px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                          pendingCategoryFilter === tab.id
                            ? "border border-blue-200 bg-blue-50 text-blue-800"
                            : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </CardHeader>

            <CardContent className="p-0">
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
                <div className="py-10 text-center px-4">
                  <Package className="mx-auto h-7 w-7 text-slate-300" />
                  <p className="mt-2 text-xs font-medium text-slate-600">
                    {pendingSearch || pendingCategoryFilter !== "all"
                      ? "No matching pending orders"
                      : "All orders dispatched"}
                  </p>
                </div>
              ) : (
                <div
                  className="max-h-[450px] divide-y divide-slate-100 overflow-y-auto"
                  data-testid="pending-office-scroll-list"
                >
                  {filteredPendingClients.map((client) => (
                    <div key={client.client_id} className="px-4 py-3.5 space-y-2">
                      {/* Client heading & remaining summary */}
                      <div className="flex items-baseline justify-between gap-3">
                        <Link
                          to={`/clients/${client.client_id}`}
                          className="truncate text-[13.5px] font-semibold text-slate-900 hover:text-blue-700 hover:underline"
                          title={client.client_name}
                        >
                          {client.client_name}
                        </Link>
                        <span className="shrink-0 font-mono text-xs font-semibold text-amber-800 tabular-nums">
                          {client.total_remaining_quantity.toLocaleString("en-IN")} left
                        </span>
                      </div>

                      {/* Category breakdown (plain crisp indicators, no heavy boxes) */}
                      <div className="flex flex-wrap items-center gap-3 text-[11.5px] text-slate-600 tabular-nums">
                        {client.id_card_remaining_quantity > 0 ? (
                          <span className="inline-flex items-center gap-1.5">
                            <span className="h-1.5 w-1.5 rounded-full bg-indigo-500" />
                            <span>ID Cards</span>
                            <strong className="font-mono text-slate-800">
                              {client.id_card_remaining_quantity.toLocaleString("en-IN")}
                            </strong>
                          </span>
                        ) : null}
                        {client.lanyard_remaining_quantity > 0 ? (
                          <span className="inline-flex items-center gap-1.5">
                            <span className="h-1.5 w-1.5 rounded-full bg-purple-500" />
                            <span>Lanyards</span>
                            <strong className="font-mono text-slate-800">
                              {client.lanyard_remaining_quantity.toLocaleString("en-IN")}
                            </strong>
                          </span>
                        ) : null}
                      </div>

                      {/* Client's pending orders list */}
                      <div className="space-y-1 pt-0.5">
                        {client.orders.map((ord) => (
                          <Link
                            key={ord.id}
                            to={`/orders/${ord.id}`}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] bg-slate-50/80 px-2.5 py-1.5 text-xs transition-colors hover:bg-blue-50/70"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="font-mono font-semibold text-blue-700">
                                {ord.order_number}
                              </span>
                              <span className="text-[11px] text-slate-500 truncate">
                                {ord.status_label}
                              </span>
                            </div>
                            <div className="flex items-center gap-2 font-mono text-[11px] text-slate-700 tabular-nums">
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
    </div>
  );
}
