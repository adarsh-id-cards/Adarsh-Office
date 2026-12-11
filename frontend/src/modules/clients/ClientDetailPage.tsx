import * as React from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  Edit3,
  FilePlus2,
} from "lucide-react";
import { clientService } from "@/services/clientService";
import { ApiClientError } from "@/services/apiClient";
import { useUiShellStore } from "@/hooks/useToastStore";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Drawer } from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { FormField } from "@/components/forms/FormField";
import {
  InfiniteScrollSentinel,
  getNextPaginatedPage,
} from "@/components/shared/InfiniteScrollSentinel";
import { PageHeader } from "@/components/shared/PageHeader";
import { formatDateTimeIST, formatShortDate, getOrderStageBadgeVariant } from "@/lib/utils";
import { CreateOrderDrawer } from "@/modules/orders/CreateOrderDrawer";
import type { OrderListItem } from "@/types/orders";

export function ClientDetailPage(): React.ReactElement {
  const { clientId } = useParams<{ clientId: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const addToast = useUiShellStore((state) => state.addToast);

  const [isRenameOpen, setIsRenameOpen] = React.useState(false);
  const [isNewOrderOpen, setIsNewOrderOpen] = React.useState(false);
  const [renameValue, setRenameValue] = React.useState("");
  const [renameError, setRenameError] = React.useState<string | null>(null);

  const {
    data: client,
    isLoading: isClientLoading,
    isError: isClientError,
  } = useQuery({
    queryKey: ["clients", "detail", clientId],
    queryFn: () => clientService.getClient(clientId!),
    enabled: Boolean(clientId),
  });

  const {
    data: ordersData,
    isLoading: isOrdersLoading,
    isError: isOrdersError,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  } = useInfiniteQuery({
    queryKey: ["clients", "orders", clientId],
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      clientService.listClientOrders(clientId!, {
        page: pageParam,
        page_size: 25,
      }),
    getNextPageParam: getNextPaginatedPage,
    enabled: Boolean(clientId),
  });

  const updateMutation = useMutation({
    mutationFn: (payload: { name?: string; is_archived?: boolean; archive_reason?: string }) =>
      clientService.updateClient(clientId!, payload),
    onSuccess: (updated) => {
      void queryClient.invalidateQueries({ queryKey: ["clients"] });
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
      void queryClient.invalidateQueries({ queryKey: ["production"] });
      void queryClient.invalidateQueries({ queryKey: ["global-search"] });
      addToast({
        title: "Client Updated",
        description: `Updated record for '${updated.name}'.`,
        variant: "success",
      });
      setIsRenameOpen(false);
      setRenameError(null);
    },
    onError: (err) => {
      const msg = err instanceof ApiClientError ? err.message : "Unable to update client.";
      if (isRenameOpen) {
        setRenameError(msg);
      } else {
        addToast({
          title: "Client Update Failed",
          description: msg,
          variant: "error",
        });
      }
    },
  });

  const orders: OrderListItem[] = React.useMemo(
    () => ordersData?.pages.flatMap((p) => p?.results ?? []) ?? [],
    [ordersData],
  );
  const totalOrdersCount = ordersData?.pages[0]?.count ?? orders.length;

  if (isClientLoading) {
    return (
      <div className="py-12 text-center">
        <Spinner label="Loading client profile..." />
      </div>
    );
  }

  if (isClientError || !client) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Client Not Found</CardTitle>
          <CardDescription>
            The requested client profile could not be found.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="outline" size="sm" onClick={() => navigate("/clients")}>
            <ArrowLeft className="h-3.5 w-3.5" />
            Return to Clients Directory
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="flex flex-col space-y-5 lg:h-[calc(100dvh-6.5rem-2px)] lg:overflow-hidden">
      <PageHeader
        backLink={{ to: "/clients", label: "Clients" }}
        title={client.name}
        badge={
          <Badge dot variant={client.is_archived ? "warning" : "success"}>
            {client.is_archived ? "Archived" : "Active"}
          </Badge>
        }
        subtitle={`Created ${formatDateTimeIST(client.created_at)} • Last order: ${
          client.last_order_date ? formatShortDate(client.last_order_date) : "None"
        }`}
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => {
                setRenameValue(client.name);
                setRenameError(null);
                setIsRenameOpen(true);
              }}
            >
              <Edit3 className="h-4 w-4" />
              Rename
            </Button>

            <Button
              variant="outline"
              disabled={updateMutation.isPending}
              onClick={() =>
                updateMutation.mutate({
                  is_archived: !client.is_archived,
                  archive_reason: !client.is_archived ? "Archived from client profile" : "",
                })
              }
            >
              {client.is_archived ? (
                <>
                  <ArchiveRestore className="h-4 w-4 text-emerald-700" />
                  Restore Client
                </>
              ) : (
                <>
                  <Archive className="h-4 w-4" />
                  Archive
                </>
              )}
            </Button>

            {!client.is_archived ? (
              <Button onClick={() => setIsNewOrderOpen(true)}>
                <FilePlus2 className="h-4 w-4" />
                New Order
              </Button>
            ) : null}
          </>
        }
      />

      {/* Order Summary Metrics */}
      <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 sm:gap-4">
        <Card>
          <CardContent className="p-4 sm:p-5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Total Orders
            </p>
            <p className="mt-2 text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
              {client.order_count}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 sm:p-5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Active Orders
            </p>
            <p className="mt-2 text-2xl font-semibold tracking-tight text-blue-600 tabular-nums">
              {client.active_order_count ??
                orders.filter(
                  (o) =>
                    o.stage_key !== "completed" &&
                    o.status !== "completed" &&
                    o.status !== "cancelled",
                ).length}
            </p>
          </CardContent>
        </Card>

        <Card className="col-span-2 sm:col-span-1">
          <CardContent className="p-4 sm:p-5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Completed Orders
            </p>
            <p className="mt-2 text-2xl font-semibold tracking-tight text-emerald-700 tabular-nums">
              {client.completed_order_count ??
                orders.filter((o) => o.stage_key === "completed" || o.status === "completed")
                  .length}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Order History Section */}
      <Card className="flex flex-col overflow-hidden lg:min-h-0 lg:flex-1">
        <CardHeader className="shrink-0 bg-slate-50/40 px-5 py-3.5">
          <CardTitle>Order History ({client.order_count})</CardTitle>
        </CardHeader>

        <CardContent className="flex flex-col p-0 lg:min-h-0 lg:flex-1">
          {isOrdersLoading ? (
            <div className="py-10 text-center">
              <Spinner label="Loading client order history..." />
            </div>
          ) : isOrdersError || !ordersData ? (
            <p className="py-8 text-center text-sm text-red-600">
              Unable to load client order history. Please refresh.
            </p>
          ) : (
            <>
              {orders.length === 0 ? (
                <div className="px-4 py-10 text-center">
                  <p className="text-sm font-medium text-slate-700">
                    No orders recorded for this client yet.
                  </p>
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
                      totalCount={totalOrdersCount}
                      loadedCount={orders.length}
                    />
                  }
                >
                  <TableHeader>
                    <TableRow>
                      <TableHead className="px-5">Order #</TableHead>
                      <TableHead className="px-3">Order Date</TableHead>
                      <TableHead className="px-3">Items Summary</TableHead>
                      <TableHead className="px-3">Stage</TableHead>
                      <TableHead className="px-5 text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {orders.map((order) => (
                    <TableRow key={order.id}>
                      <TableCell className="px-5">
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
                      <TableCell className="px-3 text-[13px] text-slate-700 whitespace-nowrap">
                        {formatShortDate(order.order_date)}
                      </TableCell>
                      <TableCell className="px-3 text-[13px] text-slate-600">
                        <div className="space-y-0.5 max-w-[260px]">
                          {order.items_summary.map((it) => (
                            <div key={it.id} className="flex items-center justify-between gap-3">
                              <span className="truncate font-medium text-slate-700">{it.item_name}</span>
                              <span className="shrink-0 text-xs text-slate-500 tabular-nums">
                                {it.ordered_quantity.toLocaleString("en-IN")}
                              </span>
                            </div>
                          ))}
                        </div>
                      </TableCell>
                      <TableCell className="px-3 whitespace-nowrap">
                        <Badge dot variant={getOrderStageBadgeVariant(order.stage_key, order.status)}>
                          {order.stage_label || order.status_label}
                        </Badge>
                      </TableCell>
                      <TableCell className="px-5 text-right whitespace-nowrap">
                        <Link
                          to={`/orders/${order.id}`}
                          className="inline-flex h-7 items-center rounded-[4px] border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-50"
                        >
                          View Order
                        </Link>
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

      {/* Rename Client Drawer */}
      <Drawer
        open={isRenameOpen}
        onOpenChange={(nextOpen) => {
          setIsRenameOpen(nextOpen);
          if (!nextOpen) {
            setRenameError(null);
          }
        }}
        title="Rename Client"
        size="sm"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setRenameError(null);
            if (!renameValue.trim()) {
              setRenameError("Client name cannot be empty.");
              return;
            }
            updateMutation.mutate({ name: renameValue.trim() });
          }}
          className="space-y-4"
        >
          {renameError ? (
            <div
              role="alert"
              className="rounded-[4px] border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700"
            >
              {renameError}
            </div>
          ) : null}
          <FormField id="rename-client-input" label="Client Name" required>
            <Input
              id="rename-client-input"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
            />
          </FormField>
          <div className="flex justify-end gap-2 border-t border-slate-100 pt-3.5">
            <Button type="button" variant="outline" onClick={() => setIsRenameOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={updateMutation.isPending}>
              Save Name
            </Button>
          </div>
        </form>
      </Drawer>

      <CreateOrderDrawer
        open={isNewOrderOpen}
        onOpenChange={setIsNewOrderOpen}
        preselectedClientId={client.id}
      />
    </div>
  );
}
