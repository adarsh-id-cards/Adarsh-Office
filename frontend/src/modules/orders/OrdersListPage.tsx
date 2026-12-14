import * as React from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useInfiniteQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  FilePlus2,
  FileSpreadsheet,
  RotateCcw,
} from "lucide-react";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { orderService } from "@/services/orderService";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { DatePicker } from "@/components/ui/date-picker";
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
import {
  InfiniteScrollSentinel,
  getNextPaginatedPage,
} from "@/components/shared/InfiniteScrollSentinel";
import { formatShortDate, getOrderStageBadgeVariant } from "@/lib/utils";
import { CreateOrderDrawer } from "@/modules/orders/CreateOrderDrawer";
import type { OrderStageKey } from "@/types/orders";

const ORDER_STAGE_FILTER_OPTIONS: Array<{ value: OrderStageKey; label: string }> = [
  { value: "in_queue", label: "In Queue" },
  { value: "in_printing", label: "In Printing" },
  { value: "in_making", label: "At Making" },
  { value: "ready_to_dispatch", label: "Ready to Dispatch" },
  { value: "partial_dispatch", label: "Partial Dispatch" },
  { value: "completed", label: "Completed" },
  { value: "draft", label: "Draft" },
  { value: "cancelled", label: "Cancelled" },
];

export function OrdersListPage(): React.ReactElement {
  const [searchParams, setSearchParams] = useSearchParams();
  const [isNewOrderOpen, setIsNewOrderOpen] = React.useState(false);

  const [search, setSearch] = React.useState(() => searchParams.get("search") || "");
  const debouncedSearch = useDebouncedValue(search, 220);
  const stageFilter = (searchParams.get("stage") || "") as OrderStageKey | "";
  const dateFrom = searchParams.get("date_from") || "";
  const dateTo = searchParams.get("date_to") || "";

  const updateFilterParam = React.useCallback(
    (key: string, value: string) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (value.trim()) {
            next.set(key, value.trim());
          } else {
            next.delete(key);
          }
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  React.useEffect(() => {
    const current = searchParams.get("search") || "";
    const trimmed = debouncedSearch.trim();
    if (trimmed !== current) {
      updateFilterParam("search", trimmed);
    }
  }, [debouncedSearch, searchParams, updateFilterParam]);

  const hasActiveFilters = Boolean(search.trim() || stageFilter || dateFrom || dateTo);

  const clearAllFilters = () => {
    setSearch("");
    setSearchParams({}, { replace: true });
  };

  const {
    data,
    isLoading,
    isError,
    refetch,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  } = useInfiniteQuery({
    queryKey: ["orders", "list", { search: debouncedSearch, stageFilter, dateFrom, dateTo }],
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      orderService.listOrders({
        search: debouncedSearch.trim() || undefined,
        stage: stageFilter || undefined,
        date_from: dateFrom || undefined,
        date_to: dateTo || undefined,
        page: pageParam,
        page_size: 25,
      }),
    getNextPageParam: getNextPaginatedPage,
  });

  const orders = React.useMemo(
    () => data?.pages.flatMap((p) => p?.results ?? []) ?? [],
    [data],
  );
  const totalCount = data?.pages[0]?.count ?? orders.length;

  return (
    <div className="flex flex-col space-y-4 lg:h-[calc(100dvh-6rem-2px)] lg:overflow-hidden">
      {/* Unified Toolbar Card + Table */}
      <Card className="flex flex-col overflow-hidden lg:min-h-0 lg:flex-1">
        <CardHeader className="shrink-0 bg-slate-50/40 px-4 py-3">
          <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
            {/* Left: Search */}
            <div className="w-full sm:w-72 lg:w-80">
              <SearchInput
                placeholder="Search order #, client, or item..."
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                }}
                onClear={() => {
                  setSearch("");
                }}
                aria-label="Search orders"
                className="bg-white"
              />
            </div>

            {/* Right: Compact Stage Filter + Compact Date Range + New Order */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <div className="w-[144px]">
                <Select
                  value={stageFilter}
                  onChange={(e) => {
                    updateFilterParam("stage", e.target.value);
                  }}
                  aria-label="Filter by order stage"
                >
                  <option value="">All Stages</option>
                  {ORDER_STAGE_FILTER_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="flex items-center gap-1.5">
                <div className="w-[152px]">
                  <DatePicker
                    value={dateFrom}
                    onChange={(v) => {
                      updateFilterParam("date_from", v);
                    }}
                    placeholder="From date"
                    ariaLabel="Order date from"
                  />
                </div>
                <span className="shrink-0 text-xs text-slate-400">to</span>
                <div className="w-[152px]">
                  <DatePicker
                    value={dateTo}
                    onChange={(v) => {
                      updateFilterParam("date_to", v);
                    }}
                    placeholder="To date"
                    ariaLabel="Order date to"
                    align="right"
                  />
                </div>
              </div>

              {hasActiveFilters ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={clearAllFilters}
                  title="Clear active filters"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Clear
                </Button>
              ) : null}

              <Button
                onClick={() => setIsNewOrderOpen(true)}
                data-testid="create-order-button"
              >
                <FilePlus2 className="h-4 w-4" />
                New Order
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="flex flex-col p-0 lg:min-h-0 lg:flex-1">
          {isLoading ? (
            <div className="py-12 text-center">
              <Spinner label="Loading orders..." />
            </div>
          ) : isError || !data ? (
            <div className="py-10 text-center">
              <p className="text-sm text-red-600">Unable to load orders.</p>
              <Button variant="outline" size="sm" className="mt-3" onClick={() => void refetch()}>
                Retry
              </Button>
            </div>
          ) : (
            <>
              {orders.length === 0 ? (
                <div className="px-4 py-12 text-center">
                  <FileSpreadsheet className="mx-auto h-7 w-7 text-slate-300" />
                  <p className="mt-2 text-sm font-medium text-slate-800">No orders found</p>
                  <p className="mt-1 text-[13px] text-slate-500">
                    {hasActiveFilters
                      ? "No orders match the current search or date filters."
                      : "Create a new order to get started."}
                  </p>
                  <div className="mt-4 flex justify-center gap-2">
                    {hasActiveFilters ? (
                      <Button variant="outline" size="sm" onClick={clearAllFilters}>
                        <RotateCcw className="h-3.5 w-3.5" />
                        Clear Filters
                      </Button>
                    ) : (
                      <Button size="sm" onClick={() => setIsNewOrderOpen(true)}>
                        <FilePlus2 className="h-3.5 w-3.5" />
                        Create First Order
                      </Button>
                    )}
                  </div>
                </div>
              ) : (
                <Table
                  embedded
                  stickyHeader
                  wrapperClassName="lg:min-h-0 lg:flex-1 overflow-y-auto"
                  footer={
                    <InfiniteScrollSentinel
                      hasNextPage={Boolean(hasNextPage)}
                      isFetchingNextPage={isFetchingNextPage}
                      onLoadMore={() => void fetchNextPage()}
                      totalCount={totalCount}
                      loadedCount={orders.length}
                    />
                  }
                >
                <TableHeader>
                  <TableRow>
                    <TableHead className="px-4 text-left">Order #</TableHead>
                    <TableHead className="px-3 text-left">Client</TableHead>
                    <TableHead className="px-3 text-left">Date</TableHead>
                    <TableHead className="px-3 text-left">Items</TableHead>
                    <TableHead className="px-3 text-left">Qty</TableHead>
                    <TableHead className="px-3 text-left">Shipped</TableHead>
                    <TableHead className="px-3 text-center">Stage</TableHead>
                    <TableHead className="px-4 text-center">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {orders.map((order) => {
                    const isActionableStage =
                      order.status !== "cancelled" &&
                      order.status !== "draft" &&
                      order.stage_key !== "completed";
                    const nextStepUrl =
                      order.stage_key === "ready_to_dispatch" ||
                      order.stage_key === "partial_dispatch"
                        ? `/orders/${order.id}?tab=dispatch`
                        : `/orders/${order.id}?tab=production`;

                    return (
                    <TableRow key={order.id}>
                      <TableCell className="px-4 text-left whitespace-nowrap">
                        <Link
                          to={`/orders/${order.id}`}
                          className="font-semibold text-blue-600 tabular-nums hover:underline"
                        >
                          {order.order_number}
                        </Link>
                        {order.original_order && order.original_order_number ? (
                          <div className="mt-0.5 text-xs text-slate-500">
                            Cont. of{" "}
                            <Link
                              to={`/orders/${order.original_order}`}
                              className="font-medium text-blue-600 hover:underline"
                            >
                              {order.original_order_number}
                            </Link>
                          </div>
                        ) : null}
                      </TableCell>
                      <TableCell className="px-3 text-left">
                        <Link
                          to={`/clients/${order.client}`}
                          className="block max-w-[175px] truncate font-medium text-slate-900 hover:text-blue-600 hover:underline"
                          title={order.client_name}
                        >
                          {order.client_name}
                        </Link>
                      </TableCell>
                      <TableCell className="px-3 text-left whitespace-nowrap text-[13px] text-slate-600">
                        <div>{formatShortDate(order.order_date)}</div>
                        {order.expected_completion_date ? (
                          <div className="text-[11.5px] text-slate-400">
                            Due: {formatShortDate(order.expected_completion_date)}
                          </div>
                        ) : null}
                      </TableCell>
                      <TableCell className="px-3 text-left text-[12.5px] text-slate-800">
                        <div className="space-y-1">
                          {order.items_summary.map((item) => (
                            <div key={item.id} className="leading-5 font-medium text-slate-800">
                              {item.item_name}
                            </div>
                          ))}
                        </div>
                      </TableCell>
                      <TableCell className="px-3 text-left font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                        {order.items_summary.length > 0 ? (
                          <div className="space-y-1">
                            {order.items_summary.map((item) => (
                              <div key={item.id} className="leading-5">
                                {item.ordered_quantity.toLocaleString("en-IN")}
                              </div>
                            ))}
                          </div>
                        ) : (
                          order.total_ordered_quantity.toLocaleString("en-IN")
                        )}
                      </TableCell>
                      <TableCell className="px-3 text-left text-slate-600 tabular-nums whitespace-nowrap">
                        {order.items_summary.length > 0 ? (
                          <div className="space-y-1">
                            {order.items_summary.map((item) => (
                              <div key={item.id} className="leading-5">
                                {item.dispatched_quantity.toLocaleString("en-IN")}
                              </div>
                            ))}
                          </div>
                        ) : (
                          order.total_dispatched_quantity.toLocaleString("en-IN")
                        )}
                      </TableCell>
                      <TableCell className="px-3 text-center whitespace-nowrap">
                        {isActionableStage ? (
                          <Link
                            to={nextStepUrl}
                            title="Open next active step"
                            className="inline-flex items-center gap-1 rounded-[4px] transition-transform hover:scale-[1.02] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600"
                          >
                            <Badge
                              dot
                              variant={getOrderStageBadgeVariant(order.stage_key, order.status)}
                              className="cursor-pointer pr-1.5 hover:brightness-95"
                            >
                              <span>{order.stage_label || order.status_label}</span>
                              <ArrowRight className="h-3 w-3 opacity-70" />
                            </Badge>
                          </Link>
                        ) : (
                          <Badge dot variant={getOrderStageBadgeVariant(order.stage_key, order.status)}>
                            {order.stage_label || order.status_label}
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="px-4 text-center whitespace-nowrap">
                        <Link
                          to={`/orders/${order.id}`}
                          className="inline-flex h-7 items-center rounded-[4px] border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-50"
                        >
                          Details
                        </Link>
                      </TableCell>
                    </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
              )}
            </>
          )}
        </CardContent>
      </Card>

      <CreateOrderDrawer open={isNewOrderOpen} onOpenChange={setIsNewOrderOpen} />
    </div>
  );
}
