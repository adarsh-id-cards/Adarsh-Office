import * as React from "react";
import { useNavigate, useParams } from "react-router-dom";
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Edit3,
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
import { FormField } from "@/components/forms/FormField";
import {
  InfiniteScrollSentinel,
  getNextPaginatedPage,
} from "@/components/shared/InfiniteScrollSentinel";
import { PageHeader } from "@/components/shared/PageHeader";
import { OrdersWorkflowCard } from "@/modules/orders/OrdersWorkflowCard";
import { formatDateTimeIST, formatShortDate } from "@/lib/utils";
import type { OrderListItem } from "@/types/orders";

export function ClientDetailPage(): React.ReactElement {
  const { clientId } = useParams<{ clientId: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const addToast = useUiShellStore((state) => state.addToast);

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
    isFetching: isOrdersFetching,
    isError: isOrdersError,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
    refetch: refetchOrders,
  } = useInfiniteQuery({
    queryKey: ["clients", "orders", clientId],
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      clientService.listClientOrders(clientId!, {
        page: pageParam,
        page_size: 100,
      }),
    getNextPageParam: getNextPaginatedPage,
    placeholderData: keepPreviousData,
    enabled: Boolean(clientId),
  });

  const updateMutation = useMutation({
    mutationFn: (payload: { name?: string; is_archived?: boolean; archive_reason?: string }) =>
      clientService.updateClient(clientId!, payload),
    onSuccess: (updated) => {
      void queryClient.invalidateQueries({ queryKey: ["clients"] });
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
      void queryClient.invalidateQueries({ queryKey: ["production"] });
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
    <div className="flex flex-col space-y-2.5 lg:h-[calc(100dvh-4.25rem)] lg:overflow-hidden">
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

      {/* Order History Section (shared Orders table without Client column) */}
      <OrdersWorkflowCard
        title="Order History"
        orders={orders}
        totalCount={totalOrdersCount}
        isLoading={isOrdersLoading}
        isFetching={isOrdersFetching && !isOrdersLoading && !isFetchingNextPage}
        isError={isOrdersError}
        errorMessage="Unable to load client order history. Please refresh."
        onRetry={() => void refetchOrders()}
        showClientColumn={false}
        showInOfficeSummary
        preselectedClientId={client.id}
        testId="client-orders-history-panel"
        tableFooter={
          <InfiniteScrollSentinel
            hasNextPage={Boolean(hasNextPage)}
            isFetchingNextPage={isFetchingNextPage}
            onLoadMore={() => void fetchNextPage()}
            totalCount={totalOrdersCount}
            loadedCount={orders.length}
          />
        }
      />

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
    </div>
  );
}
