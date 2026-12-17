import * as React from "react";
import { Link, useSearchParams } from "react-router-dom";
import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Building2, CheckCircle2, FileSpreadsheet, Printer } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { orderService, type OrderSortKey } from "@/services/orderService";
import { clientService } from "@/services/clientService";
import { productionService } from "@/services/productionService";
import { Card, CardContent } from "@/components/ui/card";
import {
  InfiniteScrollSentinel,
  getNextPaginatedPage,
} from "@/components/shared/InfiniteScrollSentinel";
import { OrdersWorkflowCard, type OrderScopeFilter } from "@/modules/orders/OrdersWorkflowCard";
import type { OrderStageKey } from "@/types/orders";

export function DashboardPage(): React.ReactElement {
  const { hasPermission } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const canViewOrders = hasPermission("orders.view");
  const canViewClients = hasPermission("clients.view");
  const canViewProduction = hasPermission("production.view");

  const [orderSearch, setOrderSearch] = React.useState(() => searchParams.get("search") || "");
  const debouncedSearch = useDebouncedValue(orderSearch.trim(), 220);
  const [orderScope, setOrderScope] = React.useState<OrderScopeFilter>("all");
  const [orderStageFilter, setOrderStageFilter] = React.useState("all");
  const [onlyInOfficeRemaining, setOnlyInOfficeRemaining] = React.useState(
    () => searchParams.get("inOffice") === "1",
  );
  const [orderSort, setOrderSort] = React.useState<OrderSortKey>("order_desc");

  React.useEffect(() => {
    const q = searchParams.get("search");
    const inOff = searchParams.get("inOffice");
    if (q || inOff) {
      if (q) setOrderSearch(q);
      if (inOff === "1") setOnlyInOfficeRemaining(true);
      const next = new URLSearchParams(searchParams);
      next.delete("search");
      next.delete("inOffice");
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const {
    data: ordersData,
    isLoading: isOrdersLoading,
    isFetching: isOrdersFetching,
    isError: isOrdersError,
    refetch: refetchOrders,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  } = useInfiniteQuery({
    queryKey: [
      "orders",
      "dashboard-recent",
      {
        search: debouncedSearch,
        scope: orderScope,
        stage: orderStageFilter,
        inOffice: onlyInOfficeRemaining,
        ordering: orderSort,
      },
    ],
    initialPageParam: 1,
    queryFn: async ({ pageParam }) =>
      (await orderService.listOrders({
        search: debouncedSearch || undefined,
        status: orderScope === "all" ? undefined : orderScope,
        stage:
          orderStageFilter !== "all" ? (orderStageFilter as OrderStageKey) : undefined,
        in_office: onlyInOfficeRemaining || undefined,
        ordering: orderSort,
        page: pageParam,
        page_size: 50,
      })) ?? { count: 0, next: null, previous: null, page_size: 50, results: [] },
    getNextPageParam: getNextPaginatedPage,
    placeholderData: keepPreviousData,
    enabled: canViewOrders,
    staleTime: 30_000,
  });

  const { data: allOrdersCountData } = useQuery({
    queryKey: ["orders", "dashboard-all-count"],
    queryFn: async () =>
      (await orderService.listOrders({ page_size: 1 })) ?? {
        count: 0,
        results: [],
      },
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

  const loadedOrders = React.useMemo(
    () => ordersData?.pages.flatMap((p) => p?.results ?? []) ?? [],
    [ordersData],
  );
  const filteredTotalCount = ordersData?.pages[0]?.count ?? loadedOrders.length;
  const totalOrdersCount = allOrdersCountData?.count ?? filteredTotalCount;
  const completedOrdersCount =
    completedOrdersData?.count ?? loadedOrders.filter((o) => o.status === "completed").length;
  const cancelledOrdersCount =
    cancelledOrdersData?.count ?? loadedOrders.filter((o) => o.status === "cancelled").length;
  const activeOrdersCount = Math.max(
    0,
    totalOrdersCount - completedOrdersCount - cancelledOrdersCount,
  );

  const handleClearSearch = () => {
    setOrderSearch("");
    if (searchParams.has("search")) {
      const next = new URLSearchParams(searchParams);
      next.delete("search");
      setSearchParams(next, { replace: true });
    }
    if (canViewOrders) {
      void refetchOrders();
    }
  };

  return (
    <div className="flex flex-col space-y-3 lg:h-[calc(100dvh-5.25rem)] lg:overflow-hidden">
      {/* 4 Primary Operational Metric Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => {
            setOnlyInOfficeRemaining(false);
            setOrderStageFilter("all");
            setOrderScope("active");
          }}
          className="block w-full rounded-[6px] text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600"
        >
          <Card className="h-full transition-colors hover:border-blue-300/90 hover:bg-slate-50/40">
            <CardContent className="flex h-full flex-col justify-between p-3.5 sm:p-4">
              <div className="flex items-start justify-between gap-2">
                <span className="text-[0.6875rem] font-semibold uppercase tracking-wider text-slate-500">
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

        <Link
          to="/clients"
          className="block rounded-[6px] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600"
        >
          <Card className="h-full transition-colors hover:border-blue-300/90 hover:bg-slate-50/40">
            <CardContent className="flex h-full flex-col justify-between p-3.5 sm:p-4">
              <div className="flex items-start justify-between gap-2">
                <span className="text-[0.6875rem] font-semibold uppercase tracking-wider text-slate-500">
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

        <Link
          to="/production"
          className="block rounded-[6px] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600"
        >
          <Card className="h-full transition-colors hover:border-blue-300/90 hover:bg-slate-50/40">
            <CardContent className="flex h-full flex-col justify-between p-3.5 sm:p-4">
              <div className="flex items-start justify-between gap-2">
                <span className="text-[0.6875rem] font-semibold uppercase tracking-wider text-slate-500">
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
            setOrderStageFilter("all");
            setOrderScope("completed");
          }}
          className="block w-full rounded-[6px] text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600"
        >
          <Card className="h-full transition-colors hover:border-blue-300/90 hover:bg-slate-50/40">
            <CardContent className="flex h-full flex-col justify-between p-3.5 sm:p-4">
              <div className="flex items-start justify-between gap-2">
                <span className="text-[0.6875rem] font-semibold uppercase tracking-wider text-slate-500">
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
      <OrdersWorkflowCard
        title="Orders"
        orders={loadedOrders}
        totalCount={filteredTotalCount}
        scopeTotals={{
          all: totalOrdersCount,
          active: activeOrdersCount,
          completed: completedOrdersCount,
        }}
        isLoading={isOrdersLoading}
        isFetching={isOrdersFetching && !isOrdersLoading && !isFetchingNextPage}
        isError={isOrdersError}
        onRetry={() => void refetchOrders()}
        showClientColumn
        searchValue={orderSearch}
        onSearchChange={setOrderSearch}
        onClearSearch={handleClearSearch}
        orderScope={orderScope}
        onOrderScopeChange={setOrderScope}
        stageFilter={orderStageFilter}
        onStageFilterChange={setOrderStageFilter}
        onlyInOfficeRemaining={onlyInOfficeRemaining}
        onOnlyInOfficeRemainingChange={setOnlyInOfficeRemaining}
        sortBy={orderSort}
        onSortChange={setOrderSort}
        testId="orders-dashboard-panel"
        tableFooter={
          <InfiniteScrollSentinel
            hasNextPage={Boolean(hasNextPage)}
            isFetchingNextPage={isFetchingNextPage}
            onLoadMore={() => void fetchNextPage()}
            totalCount={filteredTotalCount}
            loadedCount={loadedOrders.length}
          />
        }
      />
    </div>
  );
}
