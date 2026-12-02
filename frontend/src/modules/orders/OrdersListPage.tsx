import * as React from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  FilePlus2,
  FileSpreadsheet,
  RefreshCw,
} from "lucide-react";
import { orderService } from "@/services/orderService";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { DatePicker } from "@/components/ui/date-picker";
import { SearchInput } from "@/components/ui/input";
import { Pagination } from "@/components/ui/pagination";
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
import { PageHeader } from "@/components/shared/PageHeader";
import { formatShortDate } from "@/lib/utils";
import type { OrderStatus, OrderType } from "@/types/orders";

export function getOrderStatusBadgeVariant(
  status: OrderStatus,
): "default" | "neutral" | "success" | "warning" | "destructive" {
  switch (status) {
    case "completed":
      return "success";
    case "confirmed":
    case "in_progress":
      return "default";
    case "partially_completed":
      return "warning";
    case "cancelled":
      return "destructive";
    default:
      return "neutral";
  }
}

export function OrdersListPage(): React.ReactElement {
  const navigate = useNavigate();

  const [search, setSearch] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState<OrderStatus | "">("");
  const [orderTypeFilter, setOrderTypeFilter] = React.useState<OrderType | "">("");
  const [dateFrom, setDateFrom] = React.useState("");
  const [dateTo, setDateTo] = React.useState("");
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(20);

  const { data, isLoading, isError } = useQuery({
    queryKey: [
      "orders",
      "list",
      { search, statusFilter, orderTypeFilter, dateFrom, dateTo, page, pageSize },
    ],
    queryFn: () =>
      orderService.listOrders({
        search: search.trim() || undefined,
        status: statusFilter || undefined,
        order_type: orderTypeFilter || undefined,
        date_from: dateFrom || undefined,
        date_to: dateTo || undefined,
        page,
        page_size: pageSize,
      }),
  });

  React.useEffect(() => {
    if (!data || data.count === 0) return;
    const maxPage = Math.max(1, Math.ceil(data.count / pageSize));
    if (page > maxPage) {
      setPage(maxPage);
    }
  }, [data, page, pageSize]);

  return (
    <div className="flex flex-col space-y-5 lg:h-[calc(100dvh-6.5rem-2px)] lg:overflow-hidden">
      <PageHeader
        title="Orders"
        subtitle="Customer orders and replacements"
        actions={
          <>
            <Button variant="secondary" onClick={() => navigate("/orders/replacements/new")}>
              <RefreshCw className="h-4 w-4" />
              New Replacement Order
            </Button>
            <Button
              onClick={() => navigate("/orders/new")}
              data-testid="create-order-button"
            >
              <FilePlus2 className="h-4 w-4" />
              New Original Order
            </Button>
          </>
        }
      />

      {/* Filters Card + Table */}
      <Card className="flex flex-col overflow-hidden lg:min-h-0 lg:flex-1">
        <CardHeader className="shrink-0 bg-slate-50/40 px-5 py-3.5">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <div className="min-w-0 lg:col-span-2">
              <SearchInput
                placeholder="Search order #, client, or item..."
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                onClear={() => {
                  setSearch("");
                  setPage(1);
                }}
                aria-label="Search orders"
                className="bg-white"
              />
            </div>

            <div className="min-w-0">
              <Select
                value={orderTypeFilter}
                onChange={(e) => {
                  setOrderTypeFilter(e.target.value as OrderType | "");
                  setPage(1);
                }}
                aria-label="Filter by order type"
              >
                <option value="">All Order Types</option>
                <option value="original">Original Orders</option>
                <option value="replacement">Replacement Orders</option>
              </Select>
            </div>

            <div className="min-w-0">
              <Select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value as OrderStatus | "");
                  setPage(1);
                }}
                aria-label="Filter by order status"
              >
                <option value="">All Statuses</option>
                <option value="draft">Draft</option>
                <option value="confirmed">Confirmed</option>
                <option value="in_progress">In Progress</option>
                <option value="partially_completed">Partially Completed</option>
                <option value="completed">Completed</option>
                <option value="cancelled">Cancelled</option>
              </Select>
            </div>

            <div className="flex min-w-0 items-center gap-1.5 sm:col-span-2 lg:col-span-2">
              <div className="min-w-0 flex-1">
                <DatePicker
                  value={dateFrom}
                  onChange={(v) => {
                    setDateFrom(v);
                    setPage(1);
                  }}
                  placeholder="From date"
                  ariaLabel="Order date from"
                />
              </div>
              <span className="shrink-0 text-[13px] text-slate-400">to</span>
              <div className="min-w-0 flex-1">
                <DatePicker
                  value={dateTo}
                  onChange={(v) => {
                    setDateTo(v);
                    setPage(1);
                  }}
                  placeholder="To date"
                  ariaLabel="Order date to"
                  align="right"
                />
              </div>
            </div>
          </div>
        </CardHeader>

        <CardContent className="flex flex-col p-0 lg:min-h-0 lg:flex-1">
          {isLoading ? (
            <div className="py-12 text-center">
              <Spinner label="Loading orders..." />
            </div>
          ) : isError || !data ? (
            <p className="py-10 text-center text-sm text-red-600">
              Unable to load orders. Please refresh the page.
            </p>
          ) : (
            <>
              {data.results.length === 0 ? (
                <div className="px-4 py-12 text-center">
                  <FileSpreadsheet className="mx-auto h-7 w-7 text-slate-300" />
                  <p className="mt-2 text-sm font-medium text-slate-800">No orders found</p>
                  <p className="mt-1 text-[13px] text-slate-500">
                    Create a new original order or adjust your search filters.
                  </p>
                  <div className="mt-4 flex justify-center gap-2">
                    <Button size="sm" onClick={() => navigate("/orders/new")}>
                      <FilePlus2 className="h-3.5 w-3.5" />
                      Create First Order
                    </Button>
                  </div>
                </div>
              ) : (
                <Table
                  embedded
                  stickyHeader
                  wrapperClassName="lg:min-h-0 lg:flex-1 overflow-y-auto"
                >
                <TableHeader>
                  <TableRow>
                    <TableHead className="px-4">Order #</TableHead>
                    <TableHead className="px-2.5">Type</TableHead>
                    <TableHead className="px-2.5">Client</TableHead>
                    <TableHead className="px-2.5">Date</TableHead>
                    <TableHead className="px-2.5">Items</TableHead>
                    <TableHead className="px-2.5 text-right">Qty</TableHead>
                    <TableHead className="px-2.5 text-right">Shipped</TableHead>
                    <TableHead className="px-2.5">Status</TableHead>
                    <TableHead className="px-4 text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.results.map((order) => (
                    <TableRow key={order.id}>
                      <TableCell className="px-4 whitespace-nowrap">
                        <Link
                          to={`/orders/${order.id}`}
                          className="font-semibold text-blue-600 tabular-nums hover:underline"
                        >
                          {order.order_number}
                        </Link>
                        {order.original_order && order.original_order_number ? (
                          <div className="mt-0.5 text-xs text-slate-500">
                            Orig:{" "}
                            <Link
                              to={`/orders/${order.original_order}`}
                              className="font-medium text-blue-600 hover:underline"
                            >
                              {order.original_order_number}
                            </Link>
                          </div>
                        ) : null}
                      </TableCell>
                      <TableCell className="px-2.5 text-[13px] text-slate-600 whitespace-nowrap">
                        {order.order_type === "replacement" ? "Replacement" : "Original"}
                      </TableCell>
                      <TableCell className="px-2.5">
                        <Link
                          to={`/clients/${order.client}`}
                          className="block max-w-[145px] truncate font-medium text-slate-900 hover:text-blue-600 hover:underline"
                          title={order.client_name}
                        >
                          {order.client_name}
                        </Link>
                      </TableCell>
                      <TableCell className="px-2.5 whitespace-nowrap text-[13px] text-slate-600">
                        <div>{formatShortDate(order.order_date)}</div>
                        {order.expected_completion_date ? (
                          <div className="text-[11.5px] text-slate-400">
                            Due: {formatShortDate(order.expected_completion_date)}
                          </div>
                        ) : null}
                      </TableCell>
                      <TableCell className="px-2.5 text-[12.5px] text-slate-700">
                        <div className="space-y-0.5 max-w-[205px]">
                          {order.items_summary.map((item) => (
                            <div key={item.id} className="flex items-center justify-between gap-2">
                              <span className="truncate font-medium text-slate-800">{item.item_name}</span>
                              <span className="shrink-0 text-[11.5px] text-slate-500 tabular-nums">
                                {item.category === "id_card" ? "ID" : "Lanyard"} &middot;{" "}
                                {item.ordered_quantity.toLocaleString("en-IN")}
                              </span>
                            </div>
                          ))}
                        </div>
                      </TableCell>
                      <TableCell className="px-2.5 text-right font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                        {order.total_ordered_quantity.toLocaleString("en-IN")}
                      </TableCell>
                      <TableCell className="px-2.5 text-right text-slate-600 tabular-nums whitespace-nowrap">
                        {order.total_dispatched_quantity.toLocaleString("en-IN")}
                      </TableCell>
                      <TableCell className="px-2.5 whitespace-nowrap">
                        <Badge dot variant={getOrderStatusBadgeVariant(order.status)}>
                          {order.status_label}
                        </Badge>
                      </TableCell>
                      <TableCell className="px-4 text-right whitespace-nowrap">
                        <Link
                          to={`/orders/${order.id}`}
                          className="inline-flex h-7 items-center rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-50"
                        >
                          Details
                        </Link>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              )}

              {data.count > 0 ? (
                <Pagination
                  totalCount={data.count}
                  page={page}
                  pageSize={pageSize}
                  onPageChange={setPage}
                  onPageSizeChange={(next) => {
                    setPageSize(next);
                    setPage(1);
                  }}
                />
              ) : null}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
