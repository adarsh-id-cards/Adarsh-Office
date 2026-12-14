import * as React from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  ArchiveRestore,
  Building2,
  Plus,
} from "lucide-react";
import { clientService } from "@/services/clientService";
import { ApiClientError } from "@/services/apiClient";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useUiShellStore } from "@/hooks/useToastStore";
import { Badge } from "@/components/ui/badge";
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
import { formatDateTimeIST, formatShortDate } from "@/lib/utils";
import { CreateOrderDrawer } from "@/modules/orders/CreateOrderDrawer";
import type { ClientRecord } from "@/types/clients";

export function ClientsListPage(): React.ReactElement {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const addToast = useUiShellStore((state) => state.addToast);

  const [searchQuery, setSearchQuery] = React.useState("");
  const debouncedSearch = useDebouncedValue(searchQuery, 220);
  const [archiveFilter, setArchiveFilter] = React.useState<"active" | "all" | "archived">("active");

  // Create client drawer state
  const [isCreateOpen, setIsCreateOpen] = React.useState(false);
  const [orderDrawerClientId, setOrderDrawerClientId] = React.useState<string | null>(null);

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
    isError,
    refetch,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  } = useInfiniteQuery({
    queryKey: ["clients", "list", { search: debouncedSearch, archiveFilter }],
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      clientService.listClients({
        search: debouncedSearch.trim() || undefined,
        include_archived: archiveFilter === "all" ? true : undefined,
        is_archived:
          archiveFilter === "archived" ? true : archiveFilter === "active" ? false : undefined,
        page: pageParam,
        page_size: 25,
      }),
    getNextPageParam: getNextPaginatedPage,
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

  const archiveMutation = useMutation({
    mutationFn: ({ client, archive }: { client: ClientRecord; archive: boolean }) =>
      clientService.updateClient(client.id, {
        is_archived: archive,
        archive_reason: archive ? "Archived from client directory" : "",
      }),
    onSuccess: (updated) => {
      void queryClient.invalidateQueries({ queryKey: ["clients"] });
      addToast({
        title: updated.is_archived ? "Client Archived" : "Client Restored",
        description: `'${updated.name}' is now ${updated.is_archived ? "archived" : "active"}.`,
        variant: "default",
      });
    },
    onError: (err) => {
      addToast({
        title: "Client Update Failed",
        description:
          err instanceof Error ? err.message : "Could not update client archive status.",
        variant: "error",
      });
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
    <div className="flex flex-col space-y-4 lg:h-[calc(100dvh-6rem-2px)] lg:overflow-hidden">
      {/* Unified Toolbar + Directory Table */}
      <Card className="flex flex-col overflow-hidden lg:min-h-0 lg:flex-1">
        <CardHeader className="shrink-0 bg-slate-50/40 px-4 py-3">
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

            {/* Right: Filter Tabs + Add Client */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <div className="inline-flex h-9 items-center rounded-[4px] border border-slate-200 bg-slate-100 p-0.5">
                {(["active", "all", "archived"] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => {
                      setArchiveFilter(mode);
                    }}
                    className={`inline-flex h-full items-center justify-center rounded-[3px] px-3 text-[12.5px] font-medium transition-colors whitespace-nowrap ${
                      archiveFilter === mode
                        ? "bg-white text-slate-900 shadow-sm"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    {mode === "active"
                      ? "Active Clients"
                      : mode === "all"
                        ? "All Clients"
                        : "Archived"}
                  </button>
                ))}
              </div>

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

        <CardContent className="flex flex-col p-0 lg:min-h-0 lg:flex-1">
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
                      <TableHead className="px-5 text-left">Client Name</TableHead>
                      <TableHead className="px-3 text-left">Order #</TableHead>
                      <TableHead className="px-3 text-left">Orders</TableHead>
                      <TableHead className="px-3 text-left">Last Order</TableHead>
                      <TableHead className="px-3 text-left">Created</TableHead>
                      <TableHead className="px-3 text-center">Status</TableHead>
                      <TableHead className="px-5 text-center">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {clients.map((client) => (
                    <TableRow key={client.id}>
                      <TableCell className="px-5 text-left">
                        <Link
                          to={`/clients/${client.id}`}
                          className="font-semibold text-slate-900 hover:text-blue-600 hover:underline"
                        >
                          {client.name}
                        </Link>
                      </TableCell>
                      <TableCell className="px-3 text-left">
                        {client.recent_orders && client.recent_orders.length > 0 ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            {client.recent_orders.slice(0, 3).map((ord) => (
                              <Link
                                key={ord.id}
                                to={`/orders/${ord.id}`}
                                className="rounded-[4px] border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11.5px] font-semibold text-blue-600 tabular-nums hover:border-blue-300 hover:bg-blue-50"
                              >
                                {ord.order_number}
                              </Link>
                            ))}
                            {client.order_count > 3 ? (
                              <Link
                                to={`/clients/${client.id}`}
                                className="text-[11px] font-medium text-slate-500 hover:text-slate-700"
                              >
                                +{client.order_count - 3}
                              </Link>
                            ) : null}
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </TableCell>
                      <TableCell className="px-3 text-left text-[13px] tabular-nums whitespace-nowrap">
                        <span className="font-semibold text-slate-900">{client.order_count}</span>
                      </TableCell>
                      <TableCell className="px-3 text-left text-[12.5px] text-slate-600 whitespace-nowrap">
                        {client.last_order_date ? formatShortDate(client.last_order_date) : "—"}
                      </TableCell>
                      <TableCell className="px-3 text-left text-[12.5px] text-slate-500 whitespace-nowrap">
                        {formatDateTimeIST(client.created_at)}
                      </TableCell>
                      <TableCell className="px-3 text-center whitespace-nowrap">
                        <Badge dot variant={client.is_archived ? "warning" : "success"}>
                          {client.is_archived ? "Archived" : "Active"}
                        </Badge>
                      </TableCell>
                      <TableCell className="px-5 text-center whitespace-nowrap">
                        <div className="inline-flex items-center justify-center gap-1.5">
                          <Link
                            to={`/clients/${client.id}`}
                            className="inline-flex h-7 items-center rounded-[4px] border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-50"
                          >
                            Profile
                          </Link>
                          {!client.is_archived ? (
                            <button
                              type="button"
                              onClick={() => setOrderDrawerClientId(client.id)}
                              className="inline-flex h-7 items-center rounded-[4px] border border-blue-200 bg-blue-50/80 px-2.5 text-xs font-medium text-blue-700 transition-colors hover:bg-blue-100"
                            >
                              + Order
                            </button>
                          ) : null}
                          <button
                            type="button"
                            disabled={archiveMutation.isPending}
                            onClick={() =>
                              archiveMutation.mutate({
                                client,
                                archive: !client.is_archived,
                              })
                            }
                            className="inline-flex h-7 w-7 items-center justify-center rounded-[4px] border border-slate-200 bg-white text-slate-400 transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-slate-700 disabled:opacity-50"
                            title={client.is_archived ? "Restore Client" : "Archive Client"}
                            aria-label={client.is_archived ? `Restore ${client.name}` : `Archive ${client.name}`}
                          >
                            {client.is_archived ? (
                              <ArchiveRestore className="h-3.5 w-3.5 text-emerald-600" />
                            ) : (
                              <Archive className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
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

      <CreateOrderDrawer
        open={Boolean(orderDrawerClientId)}
        onOpenChange={(open) => {
          if (!open) setOrderDrawerClientId(null);
        }}
        preselectedClientId={orderDrawerClientId}
      />
    </div>
  );
}
