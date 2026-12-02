import * as React from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  Edit3,
  FilePlus2,
  RefreshCw,
} from "lucide-react";
import { clientService } from "@/services/clientService";
import { ApiClientError } from "@/services/apiClient";
import { useUiShellStore } from "@/hooks/useToastStore";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Pagination } from "@/components/ui/pagination";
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
import { PageHeader } from "@/components/shared/PageHeader";
import { formatDateTimeIST, formatShortDate } from "@/lib/utils";
import type { OrderListItem, OrderStatus } from "@/types/orders";

function getStatusBadgeVariant(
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

export function ClientDetailPage(): React.ReactElement {
  const { clientId } = useParams<{ clientId: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const addToast = useUiShellStore((state) => state.addToast);

  const [activeTab, setActiveTab] = React.useState<"all" | "original" | "replacement">("all");
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(20);
  const [isRenameOpen, setIsRenameOpen] = React.useState(false);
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
  } = useQuery({
    queryKey: ["clients", "orders", clientId, activeTab, page, pageSize],
    queryFn: () =>
      clientService.listClientOrders(clientId!, {
        order_type: activeTab === "all" ? undefined : activeTab,
        page,
        page_size: pageSize,
      }),
    enabled: Boolean(clientId),
  });

  React.useEffect(() => {
    if (!ordersData || ordersData.count === 0) return;
    const maxPage = Math.max(1, Math.ceil(ordersData.count / pageSize));
    if (page > maxPage) {
      setPage(maxPage);
    }
  }, [ordersData, page, pageSize]);

  const updateMutation = useMutation({
    mutationFn: (payload: { name?: string; is_archived?: boolean; archive_reason?: string }) =>
      clientService.updateClient(clientId!, payload),
    onSuccess: (updated) => {
      void queryClient.invalidateQueries({ queryKey: ["clients"] });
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

  const orders: OrderListItem[] = ordersData?.results || [];

  return (
    <div className="space-y-5">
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
              <>
                <Button
                  variant="secondary"
                  onClick={() => navigate(`/orders/replacements/new?clientId=${client.id}`)}
                >
                  <RefreshCw className="h-4 w-4" />
                  New Replacement
                </Button>
                <Button onClick={() => navigate(`/orders/new?clientId=${client.id}`)}>
                  <FilePlus2 className="h-4 w-4" />
                  New Original Order
                </Button>
              </>
            ) : null}
          </>
        }
      />

      {/* Quantity & Order Summary Metrics */}
      <div className="grid grid-cols-2 gap-3.5 sm:gap-4 lg:grid-cols-4">
        <Card>
          <CardContent className="p-4 sm:p-5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Total Associated Orders
            </p>
            <p className="mt-2 text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
              {client.order_count}
            </p>
            <p className="mt-1 text-xs text-slate-500 tabular-nums">
              {client.original_order_count} Original &bull; {client.replacement_order_count} Replacement
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 sm:p-5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Original Ordered Qty
            </p>
            <p className="mt-2 text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
              {client.total_original_ordered_quantity.toLocaleString("en-IN")}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 sm:p-5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Replacement Ordered Qty
            </p>
            <p className="mt-2 text-2xl font-semibold tracking-tight text-amber-700 tabular-nums">
              {client.total_replacement_ordered_quantity.toLocaleString("en-IN")}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 sm:p-5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Total Dispatched Qty
            </p>
            <p className="mt-2 text-2xl font-semibold tracking-tight text-emerald-700 tabular-nums">
              {client.total_dispatched_quantity.toLocaleString("en-IN")}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Order History Section */}
      <Card className="overflow-hidden">
        <CardHeader className="bg-slate-50/40 px-5 py-3.5">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <CardTitle>Order History</CardTitle>

            <div className="inline-flex flex-wrap items-center self-start rounded-lg bg-slate-100 p-0.5 sm:self-auto">
              {(
                [
                  { id: "all", label: `All Orders (${client.order_count})` },
                  { id: "original", label: `Original (${client.original_order_count})` },
                  { id: "replacement", label: `Replacements (${client.replacement_order_count})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(tab.id);
                    setPage(1);
                  }}
                  className={`rounded-md px-3 py-1 text-[13px] font-medium transition-all ${
                    activeTab === tab.id
                      ? "bg-white text-slate-900 shadow-sm"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-0">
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
                    No {activeTab === "all" ? "" : activeTab} orders recorded for this client yet.
                  </p>
                </div>
              ) : (
                <Table embedded>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="px-5">Order #</TableHead>
                      <TableHead className="px-3">Type</TableHead>
                      <TableHead className="px-3">Order Date</TableHead>
                      <TableHead className="px-3">Items Summary</TableHead>
                      <TableHead className="px-3 text-right">Ordered Qty</TableHead>
                      <TableHead className="px-3 text-right">Dispatched Qty</TableHead>
                      <TableHead className="px-3">Status</TableHead>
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
                            Ref:{" "}
                            <Link
                              to={`/orders/${order.original_order}`}
                              className="font-medium text-blue-600 hover:underline"
                            >
                              {order.original_order_number}
                            </Link>
                          </div>
                        ) : null}
                      </TableCell>
                      <TableCell className="px-3 text-[13px] text-slate-600 whitespace-nowrap">
                        {order.order_type_label}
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
                      <TableCell className="px-3 text-right font-medium text-slate-800 tabular-nums">
                        {order.total_ordered_quantity.toLocaleString("en-IN")}
                      </TableCell>
                      <TableCell className="px-3 text-right text-slate-600 tabular-nums">
                        {order.total_dispatched_quantity.toLocaleString("en-IN")}
                      </TableCell>
                      <TableCell className="px-3 whitespace-nowrap">
                        <Badge dot variant={getStatusBadgeVariant(order.status)}>
                          {order.status_label}
                        </Badge>
                      </TableCell>
                      <TableCell className="px-5 text-right whitespace-nowrap">
                        <Link
                          to={`/orders/${order.id}`}
                          className="inline-flex h-7 items-center rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-50"
                        >
                          View Order
                        </Link>
                      </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}

              {(ordersData.count ?? 0) > 0 ? (
                <Pagination
                  totalCount={ordersData.count}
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

      {/* Rename Client Dialog */}
      <Dialog
        open={isRenameOpen}
        onOpenChange={(nextOpen) => {
          setIsRenameOpen(nextOpen);
          if (!nextOpen) {
            setRenameError(null);
          }
        }}
        title="Rename Client"
        description="Update the display name for this client."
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
            <div className="rounded-[8px] border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700">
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
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setIsRenameOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={updateMutation.isPending}>
              Save Name
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
