import * as React from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { keepPreviousData, useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Building2,
  Plus,
} from "lucide-react";
import { clientService } from "@/services/clientService";
import { ApiClientError } from "@/services/apiClient";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useUiShellStore } from "@/hooks/useToastStore";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Drawer } from "@/components/ui/drawer";
import { Input, SearchInput } from "@/components/ui/input";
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
import { OverflowChipsPopover } from "@/components/shared/OverflowChipsPopover";
import { formatDateTimeIST, formatShortDate } from "@/lib/utils";

export function ClientsListPage(): React.ReactElement {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const addToast = useUiShellStore((state) => state.addToast);

  const [searchQuery, setSearchQuery] = React.useState("");
  const debouncedSearch = useDebouncedValue(searchQuery, 220);

  // Create client drawer state
  const [isCreateOpen, setIsCreateOpen] = React.useState(false);

  React.useEffect(() => {
    if (searchParams.get("action") === "new") {
      setIsCreateOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete("action");
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);
  const [newClientName, setNewClientName] = React.useState("");
  const [createError, setCreateError] = React.useState<string | null>(null);

  const {
    data,
    isLoading,
    isFetching,
    isError,
    refetch,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  } = useInfiniteQuery({
    queryKey: ["clients", "list", { search: debouncedSearch }],
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      clientService.listClients({
        search: debouncedSearch.trim() || undefined,
        is_archived: false,
        page: pageParam,
        page_size: 25,
      }),
    getNextPageParam: getNextPaginatedPage,
    placeholderData: keepPreviousData,
  });

  const clients = React.useMemo(
    () => data?.pages.flatMap((p) => p?.results ?? []) ?? [],
    [data],
  );
  const totalCount = data?.pages[0]?.count ?? clients.length;

  const createMutation = useMutation({
    mutationFn: (name: string) => clientService.createClient({ name }),
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: ["clients"] });
      addToast({
        title: "Client Created",
        description: `'${created.name}' has been added to the client directory.`,
        variant: "success",
      });
      setIsCreateOpen(false);
      setNewClientName("");
      setCreateError(null);
    },
    onError: (err) => {
      if (err instanceof ApiClientError) {
        setCreateError(err.message);
      } else {
        setCreateError("Could not create client. Please try again.");
      }
    },
  });

  const handleCreateSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    setCreateError(null);
    const trimmed = newClientName.trim();
    if (!trimmed) {
      setCreateError("Client name is required.");
      return;
    }
    createMutation.mutate(trimmed);
  };

  return (
    <div className="flex flex-col space-y-2.5 lg:h-[calc(100dvh-4.25rem)] lg:overflow-hidden">
      {/* Unified Toolbar + Directory Table */}
      <Card className="flex flex-col overflow-hidden lg:min-h-0 lg:flex-1">
        <CardHeader className="shrink-0 bg-slate-50/40 px-3.5 py-2.5">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            {/* Left: Search */}
            <div className="w-full sm:w-72 lg:w-80">
              <SearchInput
                placeholder="Search by client name..."
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                }}
                onClear={() => {
                  setSearchQuery("");
                }}
                aria-label="Search clients by name"
                className="bg-white"
              />
            </div>

            {/* Right: Add Client */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button
                onClick={() => {
                  setNewClientName("");
                  setCreateError(null);
                  setIsCreateOpen(true);
                }}
                data-testid="open-create-client-dialog"
              >
                <Plus className="h-4 w-4" />
                Add Client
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
            <div className="py-12 text-center">
              <Spinner label="Loading clients directory..." />
            </div>
          ) : isError || !data ? (
            <div className="py-10 text-center">
              <p className="text-sm text-red-600">Unable to load clients directory.</p>
              <Button variant="outline" size="sm" className="mt-3" onClick={() => void refetch()}>
                Retry
              </Button>
            </div>
          ) : (
            <>
              {clients.length === 0 ? (
                <div className="px-4 py-12 text-center">
                  <Building2 className="mx-auto h-7 w-7 text-slate-300" />
                  <p className="mt-2 text-sm font-medium text-slate-800">No matching clients found</p>
                  <p className="mt-1 text-[13px] text-slate-500">
                    {searchQuery
                      ? `No client matched "${searchQuery}".`
                      : "Add a client or create one during order entry."}
                  </p>
                  <div className="mt-4 flex justify-center gap-2">
                    <Button
                      size="sm"
                      onClick={() => {
                        setNewClientName(searchQuery.trim());
                        setCreateError(null);
                        setIsCreateOpen(true);
                      }}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Create Client{searchQuery.trim() ? ` "${searchQuery.trim()}"` : ""}
                    </Button>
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
                      loadedCount={clients.length}
                    />
                  }
                >
                  <TableHeader>
                    <TableRow>
                      <TableHead className="px-3 xl:px-4 text-left">Client Name</TableHead>
                      <TableHead className="px-2.5 xl:px-3 text-left">Order #</TableHead>
                      <TableHead className="px-2.5 xl:px-3 text-left">Orders</TableHead>
                      <TableHead className="px-2.5 xl:px-3 text-left">Last Order</TableHead>
                      <TableHead className="px-2.5 xl:px-3 text-left">Created</TableHead>
                      <TableHead className="px-3 xl:px-4 text-center">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {clients.map((client) => (
                    <TableRow
                      key={client.id}
                      onClick={() => navigate(`/clients/${client.id}`)}
                      className="cursor-pointer transition-colors hover:bg-slate-50/90"
                    >
                      <TableCell className="px-2.5 xl:px-3.5 text-left">
                        <Link
                          to={`/clients/${client.id}`}
                          onClick={(e) => e.stopPropagation()}
                          className="block max-w-[15rem] xl:max-w-[20rem] whitespace-normal break-words font-semibold leading-snug text-slate-900 hover:text-blue-600 hover:underline"
                          title={client.name}
                        >
                          {client.name}
                        </Link>
                      </TableCell>
                      <TableCell className="px-2.5 xl:px-3 text-left">
                        {client.recent_orders && client.recent_orders.length > 0 ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            {client.recent_orders.slice(0, 3).map((ord) => (
                              <Link
                                key={ord.id}
                                to={`/orders?search=${encodeURIComponent(ord.order_number)}`}
                                onClick={(e) => e.stopPropagation()}
                                className="rounded-[4px] border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[0.71875rem] font-semibold text-blue-600 tabular-nums hover:border-blue-300 hover:bg-blue-50"
                              >
                                {ord.order_number}
                              </Link>
                            ))}
                            {client.recent_orders.length > 3 || client.order_count > 3 ? (
                              <OverflowChipsPopover
                                remainingCount={Math.max(
                                  client.recent_orders.length - 3,
                                  client.order_count - 3,
                                )}
                                title={`More Orders (${Math.max(
                                  client.recent_orders.length - 3,
                                  client.order_count - 3,
                                )})`}
                                triggerLabel={`Show more orders for ${client.name}`}
                                testId={`client-orders-more-${client.id}`}
                              >
                                {(close) => (
                                  <>
                                    {client.recent_orders!.slice(3).map((ord) => (
                                      <Link
                                        key={ord.id}
                                        to={`/orders?search=${encodeURIComponent(ord.order_number)}`}
                                        onClick={() => close()}
                                        className="flex items-center justify-between rounded-[4px] border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-blue-600 tabular-nums hover:border-blue-300 hover:bg-blue-50"
                                      >
                                        <span>{ord.order_number}</span>
                                        <span className="text-[11px] font-normal text-slate-500">
                                          Open order
                                        </span>
                                      </Link>
                                    ))}
                                    {client.order_count > client.recent_orders!.length ? (
                                      <Link
                                        to={`/clients/${client.id}`}
                                        onClick={() => close()}
                                        className="rounded-[4px] border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-center text-xs font-medium text-blue-700 hover:bg-blue-100"
                                      >
                                        View all {client.order_count} orders in Profile
                                      </Link>
                                    ) : null}
                                  </>
                                )}
                              </OverflowChipsPopover>
                            ) : null}
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </TableCell>
                      <TableCell className="px-2.5 xl:px-3 text-left text-[0.8125rem] tabular-nums whitespace-nowrap">
                        <span className="font-semibold text-slate-900">{client.order_count}</span>
                      </TableCell>
                      <TableCell className="px-2.5 xl:px-3 text-left text-[0.78125rem] text-slate-600 whitespace-nowrap">
                        {client.last_order_date ? formatShortDate(client.last_order_date) : "—"}
                      </TableCell>
                      <TableCell className="px-2.5 xl:px-3 text-left text-[0.78125rem] text-slate-500 whitespace-nowrap">
                        {formatDateTimeIST(client.created_at)}
                      </TableCell>
                      <TableCell
                        className="px-3 xl:px-4 text-center whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Link
                          to={`/clients/${client.id}`}
                          className="inline-flex h-7 items-center rounded-[4px] border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-50"
                        >
                          Profile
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

      {/* Add Client Drawer */}
      <Drawer
        open={isCreateOpen}
        onOpenChange={(nextOpen) => {
          setIsCreateOpen(nextOpen);
          if (!nextOpen) {
            setCreateError(null);
          }
        }}
        title="Add New Client"
        size="sm"
      >
        <form onSubmit={handleCreateSubmit} className="space-y-4" noValidate>
          {createError ? (
            <div
              className="rounded-[4px] border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700"
              role="alert"
            >
              {createError}
            </div>
          ) : null}

          <FormField id="new-client-name" label="Client Name" required>
            <Input
              id="new-client-name"
              value={newClientName}
              onChange={(e) => setNewClientName(e.target.value)}
              placeholder="e.g. ABC Public School"
              autoFocus
            />
          </FormField>

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-3.5">
            <Button
              variant="outline"
              onClick={() => setIsCreateOpen(false)}
              disabled={createMutation.isPending}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={createMutation.isPending}>
              {createMutation.isPending ? "Saving..." : "Save Client"}
            </Button>
          </div>
        </form>
      </Drawer>
    </div>
  );
}
