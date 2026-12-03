import * as React from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Activity, RefreshCw } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { systemService } from "@/services/systemService";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  InfiniteScrollSentinel,
  getNextPaginatedPage,
} from "@/components/shared/InfiniteScrollSentinel";
import { PageHeader } from "@/components/shared/PageHeader";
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

function formatAuditAction(action: string): string {
  return action
    .replace(/^(PRODUCTION_|AUTH_|ORDER_|CLIENT_)/, "")
    .split("_")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");
}

export function ActivityLogsPage(): React.ReactElement {
  const { hasPermission } = useAuth();
  const canViewAuditLogs = hasPermission("audit_logs.view");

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
    queryKey: ["system", "audit-logs"],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => systemService.getAuditLogs({ page: pageParam, page_size: 25 }),
    getNextPageParam: getNextPaginatedPage,
    enabled: canViewAuditLogs,
  });

  const logs = React.useMemo(
    () => data?.pages.flatMap((p) => p?.results ?? []) ?? [],
    [data],
  );
  const totalCount = data?.pages[0]?.count ?? logs.length;

  if (!canViewAuditLogs) {
    return (
      <div className="space-y-5">
        <PageHeader
          title="System Activity & Audit Logs"
          description="Authentication and order audit trail."
        />
        <Card>
          <CardContent className="py-10 text-center text-sm text-slate-600">
            You do not have permission to view system audit logs.
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex flex-col space-y-5 lg:h-[calc(100dvh-6.5rem-2px)] lg:overflow-hidden">
      <PageHeader
        title="System Activity & Audit Logs"
        description="Authentication and order audit trail."
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={() => void refetch()}
            disabled={isFetching}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
        }
      />

      <Card className="flex flex-col overflow-hidden lg:min-h-0 lg:flex-1">
        <CardHeader className="shrink-0 px-5 py-3.5">
          <div className="flex items-center justify-between">
            <CardTitle className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-blue-600" />
              Recent Audit Events
            </CardTitle>
            {data ? (
              <span className="text-xs font-medium text-slate-500 tabular-nums">
                {totalCount.toLocaleString("en-IN")} entries
              </span>
            ) : null}
          </div>
        </CardHeader>
        <CardContent className="flex flex-col p-0 lg:min-h-0 lg:flex-1">
          {isLoading ? (
            <div className="py-10 text-center">
              <Spinner label="Loading audit trail..." />
            </div>
          ) : isError || !data ? (
            <p className="p-5 text-xs text-red-600">Unable to load audit logs.</p>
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
                      <TableHead className="px-5">Timestamp (IST)</TableHead>
                      <TableHead className="px-3">Event</TableHead>
                      <TableHead className="px-3">Module</TableHead>
                      <TableHead className="px-3">Actor</TableHead>
                      <TableHead className="px-3">Summary</TableHead>
                      <TableHead className="px-5">IP Address</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {logs.map((item) => (
                      <TableRow key={item.id}>
                        <TableCell className="px-5 whitespace-nowrap text-xs text-slate-500 tabular-nums">
                          {formatDateTimeIST(item.created_at)}
                        </TableCell>
                        <TableCell className="px-3 whitespace-nowrap">
                          <Badge
                            dot
                            variant={
                              item.action.includes("FAILED") || item.action.includes("CANCEL")
                                ? "destructive"
                                : item.action.includes("LOGIN") || item.action.includes("COMPLETED")
                                  ? "success"
                                  : "neutral"
                            }
                            title={item.action}
                          >
                            {formatAuditAction(item.action)}
                          </Badge>
                        </TableCell>
                        <TableCell className="px-3 text-xs capitalize text-slate-600">
                          {item.module.replace(/_/g, " ")}
                        </TableCell>
                        <TableCell className="px-3 text-[13px] font-medium text-slate-800">
                          {item.actor_username || "system"}
                        </TableCell>
                        <TableCell className="px-3 text-[13px] text-slate-700">{item.summary}</TableCell>
                        <TableCell className="px-5 text-xs text-slate-400 tabular-nums">
                          {item.ip_address || "—"}
                        </TableCell>
                      </TableRow>
                    ))}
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
