import * as React from "react";
import { Link, useSearchParams } from "react-router-dom";
import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { LogOut, Settings, ShieldCheck } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { orderService, type OrderSortKey } from "@/services/orderService";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  InfiniteScrollSentinel,
  getNextPaginatedPage,
} from "@/components/shared/InfiniteScrollSentinel";
import { OrdersWorkflowCard, type OrderScopeFilter } from "@/modules/orders/OrdersWorkflowCard";
import type { OrderAudience, OrderStageKey } from "@/types/orders";

export function DashboardPage(): React.ReactElement {
  const { user, logout, hasPermission } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const canViewDashboard = hasPermission("dashboard.view");
  const canViewOrders = hasPermission("orders.view");

  const [orderSearch, setOrderSearch] = React.useState(() => searchParams.get("search") || "");
  const debouncedSearch = useDebouncedValue(orderSearch.trim(), 220);
  const [orderScope, setOrderScope] = React.useState<OrderScopeFilter>("active");
  const [orderStageFilter, setOrderStageFilter] = React.useState("all");
  const [orderAudienceFilter, setOrderAudienceFilter] = React.useState<OrderAudience | "all">("all");
  const [orderItemCategoryFilter, setOrderItemCategoryFilter] = React.useState<
    "all" | "id_card" | "lanyard"
  >("all");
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
        audience: orderAudienceFilter,
        category: orderItemCategoryFilter,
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
        audience_type:
          orderAudienceFilter !== "all" ? orderAudienceFilter : undefined,
        category:
          orderItemCategoryFilter !== "all" ? orderItemCategoryFilter : undefined,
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

  if (user && !canViewDashboard && !canViewOrders && !user.is_owner_admin) {
    return (
      <div className="mx-auto max-w-xl py-8" data-testid="pending-role-workspace">
        <Card>
          <CardContent className="space-y-4 p-6">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-5 w-5 text-blue-600" />
                  <h2 className="text-base font-semibold text-slate-900">
                    Welcome, {user.full_name}
                  </h2>
                </div>
                <p className="text-xs text-slate-500">
                  Signed in as <span className="font-semibold text-slate-700">{user.username}</span>
                </p>
              </div>
              <Badge variant="default">{user.role_label}</Badge>
            </div>
            <div className="rounded-[3px] border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-600">
              Your account is authenticated cleanly. Dedicated screens for the{" "}
              <strong className="text-slate-800">{user.role_label}</strong> workspace have not been
              created yet.
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <Link
                to="/system/settings"
                className="inline-flex h-8 items-center gap-1.5 rounded-[4px] border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
              >
                <Settings className="h-3.5 w-3.5" />
                Account Settings
              </Link>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void logout()}
                data-testid="pending-role-logout-btn"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign Out
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex flex-col lg:h-[calc(100dvh-4.25rem)] lg:overflow-hidden">
      {/* Full-Height Orders Workspace Table */}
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
        allowOrderDelete
        searchValue={orderSearch}
        onSearchChange={setOrderSearch}
        onClearSearch={handleClearSearch}
        defaultScope="active"
        orderScope={orderScope}
        onOrderScopeChange={setOrderScope}
        stageFilter={orderStageFilter}
        onStageFilterChange={setOrderStageFilter}
        audienceFilter={orderAudienceFilter}
        onAudienceFilterChange={setOrderAudienceFilter}
        itemCategoryFilter={orderItemCategoryFilter}
        onItemCategoryFilterChange={setOrderItemCategoryFilter}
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
