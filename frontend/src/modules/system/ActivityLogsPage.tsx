import * as React from "react";
import { Link } from "react-router-dom";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { RefreshCw, RotateCcw } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { systemService } from "@/services/systemService";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { SearchInput } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import {
  InfiniteScrollSentinel,
  getNextPaginatedPage,
} from "@/components/shared/InfiniteScrollSentinel";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDateTimeIST } from "@/lib/utils";

function formatAuditAction(action: string, metadata?: Record<string, unknown>): string {
  const stageLabel = typeof metadata?.stage_label === "string" ? metadata.stage_label.trim() : "";
  if (stageLabel) return stageLabel;

  const knownLabels: Record<string, string> = {
    ORDER_CREATED: "Order Created",
    ORDER_CONFIRMED: "Order Confirmed",
    ORDER_CANCELLED: "Order Cancelled",
    ORDER_REMARKS_UPDATED: "Remarks Updated",
    ORDER_UPDATED: "Order Updated",
    ORDER_DELETED: "Order Deleted",
    ORDER_ITEM_DELETED: "Item Deleted",
    ORDER_ITEM_DISPATCHED: "Dispatched",
    ORDER_ITEM_REMAINING_MADE_NIL: "Marked Nil",
    ORDER_ITEM_DISPATCH_UNDONE: "Dispatch Undone",
    PRODUCTION_READY_TO_DISPATCH: "Dispatch Ready",
    PRODUCTION_REVERTED_TO_MAKING: "Reverted to Fitting",
    PRODUCTION_REVERTED_TO_QUEUE: "Reverted to Queue",
    PRODUCTION_FITTING_ASSIGNED: "Labour Assigned",
    PRODUCTION_LABOUR_ASSIGNED: "Labour Assigned",
    PRODUCTION_OFFICE_FITTING: "Office Fitting",
    PRODUCTION_WORKER_RECEIVED: "Worker Received",
    PRODUCTION_WORKER_REOPENED: "Reopened Fitting",
    PRODUCTION_PRINTING_IN_PROGRESS: "1. Printing",
    PRODUCTION_PRINTING_COMPLETED: "2. At Fitting / Making",
  };
  if (knownLabels[action]) return knownLabels[action];

  return action
    .replace(/^(PRODUCTION_|AUTH_|ORDER_|CLIENT_)/, "")
    .replace(/:/g, "_")
    .split("_")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");
}

function getAuditBadgeVariant(
  action: string,
): "default" | "neutral" | "success" | "warning" | "destructive" {
  if (action.includes("FAILED") || action.includes("CANCEL") || action.includes("DELETE")) {
    return "destructive";
  }
  if (action.includes("UNDONE") || action.includes("REVERT") || action.includes("REOPEN") || action.includes("NIL")) {
    return "warning";
  }
  if (
    action.includes("DISPATCHED") ||
    action.includes("READY_TO_DISPATCH") ||
    action.includes("COMPLETED") ||
    action.includes("RECEIVED") ||
    action.includes("LOGIN")
  ) {
    return "success";
  }
  if (
    action.includes("CREATED") ||
    action.includes("PRINTING") ||
    action.includes("ASSIGNED") ||
    action.includes("FITTING")
  ) {
    return "default";
  }
  return "neutral";
}

export function ActivityLogsPage(): React.ReactElement {
  const { hasPermission } = useAuth();
  const canViewAuditLogs = hasPermission("audit_logs.view");

  const [moduleFilter, setModuleFilter] = React.useState("");
  const [actionQuery, setActionQuery] = React.useState("");
  const debouncedAction = useDebouncedValue(actionQuery, 220);

  const hasFilters = Boolean(moduleFilter || actionQuery.trim());

  const {
    data,
    isLoading,
    isError,
    refetch,
    isFetching,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  } = useInfiniteQuery({
    queryKey: ["system", "audit-logs", { module: moduleFilter, search: debouncedAction }],
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      systemService.getAuditLogs({
        module: moduleFilter || undefined,
        search: debouncedAction.trim() || undefined,
        page: pageParam,
        page_size: 25,
      }),
    getNextPageParam: getNextPaginatedPage,
    placeholderData: keepPreviousData,
    enabled: canViewAuditLogs,
  });

  const logs = React.useMemo(
    () => data?.pages.flatMap((p) => p?.results ?? []) ?? [],
    [data],
  );
  const totalCount = data?.pages[0]?.count ?? logs.length;

  if (!canViewAuditLogs) {
    return (
      <div className="space-y-4">
        <Card>
          <CardContent className="py-10 text-center text-sm text-slate-600">
            You do not have permission to view system audit logs.
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex flex-col space-y-2.5 lg:h-[calc(100dvh-4.25rem)] lg:overflow-hidden">
      <Card className="flex flex-col overflow-hidden lg:min-h-0 lg:flex-1">
        <CardHeader className="shrink-0 bg-slate-50/40 px-4 py-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="w-full sm:w-72">
              <SearchInput
                value={actionQuery}
                onChange={(e) => setActionQuery(e.target.value)}
                onClear={() => setActionQuery("")}
                placeholder="Search order #, stage, or user..."
                aria-label="Search audit logs"
                className="bg-white"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <div className="w-[9.25rem]">
                <Select
                  value={moduleFilter}
                  onChange={(e) => setModuleFilter(e.target.value)}
                  aria-label="Filter audit logs by module"
                >
                  <option value="">All Modules</option>
                  <option value="accounts">Accounts</option>
                  <option value="clients">Clients</option>
                  <option value="orders">Orders</option>
                  <option value="production">Production</option>
                  <option value="labour">Labour</option>
                </Select>
              </div>
              {hasFilters ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setModuleFilter("");
                    setActionQuery("");
                  }}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Clear
                </Button>
              ) : null}
              <Button
                variant="outline"
                size="sm"
                onClick={() => void refetch()}
                disabled={isFetching}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Refresh
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="relative flex flex-col p-0 lg:min-h-0 lg:flex-1">
          {isFetching && !isLoading && !isFetchingNextPage ? (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 z-20 h-0.5 overflow-hidden bg-blue-100/80"
            >
              <div className="animate-subtle-progress h-full w-1/3 rounded-full bg-blue-600/85" />
            </div>
          ) : null}
          {isLoading ? (
            <div className="py-10 text-center">
              <Spinner label="Loading audit trail..." />
            </div>
          ) : isError || !data ? (
            <div className="py-10 text-center">
              <p className="text-sm text-red-600">Unable to load audit logs.</p>
              <Button variant="outline" size="sm" className="mt-3" onClick={() => void refetch()}>
                Retry
              </Button>
            </div>
          ) : (
            <>
              {logs.length === 0 ? (
                <p className="py-10 text-center text-xs text-slate-500">
                  No audit events found.
                </p>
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
                      loadedCount={logs.length}
                    />
                  }
                >
                  <TableHeader>
                    <TableRow>
                      <TableHead className="px-2.5 xl:px-3.5">Timestamp (IST)</TableHead>
                      <TableHead className="px-2 xl:px-3">Stage / Event</TableHead>
                      <TableHead className="px-2 xl:px-3">Order #</TableHead>
                      <TableHead className="px-2 xl:px-3">Module</TableHead>
                      <TableHead className="px-2 xl:px-3">Actor</TableHead>
                      <TableHead className="px-2 xl:px-3">Summary</TableHead>
                      <TableHead className="hidden px-2.5 xl:table-cell xl:px-3.5">IP Address</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody className={isFetching && !isLoading ? "opacity-70 transition-opacity duration-150" : "transition-opacity duration-150"}>
                    {logs.map((item) => {
                      const orderNum =
                        typeof item.metadata?.order_number === "string"
                          ? item.metadata.order_number
                          : "";
                      return (
                        <TableRow key={item.id}>
                          <TableCell className="px-2.5 xl:px-3.5 whitespace-nowrap text-xs text-slate-500 tabular-nums">
                            {formatDateTimeIST(item.created_at)}
                          </TableCell>
                          <TableCell className="px-2 xl:px-3 whitespace-nowrap">
                            <Badge
                              dot
                              variant={getAuditBadgeVariant(item.action)}
                              title={item.action}
                            >
                              {formatAuditAction(item.action, item.metadata)}
                            </Badge>
                          </TableCell>
                          <TableCell className="px-2 xl:px-3 whitespace-nowrap text-xs">
                            {orderNum ? (
                              <Link
                                to={`/orders?search=${encodeURIComponent(orderNum)}`}
                                className="rounded-[4px] border border-blue-200 bg-blue-50 px-1.5 py-0.5 font-semibold text-blue-700 tabular-nums hover:bg-blue-100"
                              >
                                {orderNum}
                              </Link>
                            ) : (
                              <span className="font-medium text-slate-600">—</span>
                            )}
                          </TableCell>
                          <TableCell className="px-2 xl:px-3 text-xs capitalize text-slate-600">
                            {item.module.replace(/_/g, " ")}
                          </TableCell>
                          <TableCell className="px-2 xl:px-3 text-[13px] font-medium text-slate-800">
                            {item.actor_username || "system"}
                          </TableCell>
                          <TableCell className="px-2 xl:px-3 text-[13px] text-slate-700">{item.summary}</TableCell>
                          <TableCell className="hidden px-2.5 xl:table-cell xl:px-3.5 text-xs text-slate-500 tabular-nums">
                            {item.ip_address || "—"}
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
    </div>
  );
}
