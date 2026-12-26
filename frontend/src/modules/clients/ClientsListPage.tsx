import * as React from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { keepPreviousData, useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  Building2,
  Edit3,
  Plus,
  Trash2,
} from "lucide-react";
import { clientService } from "@/services/clientService";
import { ApiClientError } from "@/services/apiClient";
import { useAuth } from "@/hooks/useAuth";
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
import { ConfirmDeleteDialog } from "@/components/shared/ConfirmDeleteDialog";
import {
  InfiniteScrollSentinel,
  getNextPaginatedPage,
} from "@/components/shared/InfiniteScrollSentinel";
import { OverflowChipsPopover } from "@/components/shared/OverflowChipsPopover";
import { formatDateTimeIST, formatShortDate } from "@/lib/utils";
import type { ClientRecord } from "@/types/clients";

export function ClientsListPage(): React.ReactElement {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { hasPermission } = useAuth();
  const addToast = useUiShellStore((state) => state.addToast);
  const canManageClients = hasPermission("clients.manage");

  const [searchQuery, setSearchQuery] = React.useState("");
  const debouncedSearch = useDebouncedValue(searchQuery, 220);

  // Add / Rename client drawer state
  const [isFormOpen, setIsFormOpen] = React.useState(false);
  const [editingClient, setEditingClient] = React.useState<ClientRecord | null>(null);
  const [clientNameInput, setClientNameInput] = React.useState("");
  const [formError, setFormError] = React.useState<string | null>(null);

  // Remove / archive confirmation modal state
  const [removingClient, setRemovingClient] = React.useState<ClientRecord | null>(null);
  const [removeError, setRemoveError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (searchParams.get("action") === "new") {
      setEditingClient(null);
      setClientNameInput("");
      setFormError(null);
      setIsFormOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete("action");
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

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

  const openCreateDrawer = (initialName = "") => {
    setEditingClient(null);
    setClientNameInput(initialName);
    setFormError(null);
    setIsFormOpen(true);
  };

  const openRenameDrawer = (client: ClientRecord) => {
    setEditingClient(client);
    setClientNameInput(client.name);
    setFormError(null);
    setIsFormOpen(true);
  };

  const saveMutation = useMutation({
    mutationFn: (name: string) =>
      editingClient
        ? clientService.updateClient(editingClient.id, { name })
        : clientService.createClient({ name }),
    onSuccess: (saved) => {
      const wasEdit = Boolean(editingClient);
      void queryClient.invalidateQueries({ queryKey: ["clients"] });
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
      addToast({
        title: wasEdit ? "Client Renamed" : "Client Created",
        description: wasEdit
          ? `Renamed client to '${saved.name}'.`
          : `'${saved.name}' has been added to the client directory.`,
        variant: "success",
      });
      setIsFormOpen(false);
      setEditingClient(null);
      setClientNameInput("");
      setFormError(null);
    },
    onError: (err) => {
      if (err instanceof ApiClientError) {
        setFormError(err.message);
      } else {
        setFormError("Could not save client. Please try again.");
      }
    },
  });

  const archiveMutation = useMutation({
    mutationFn: (clientId: string) =>
      clientService.updateClient(clientId, {
        is_archived: true,
        archive_reason: "Removed from Clients directory",
      }),
    onSuccess: (archived) => {
      setRemovingClient(null);
      setRemoveError(null);
      void queryClient.invalidateQueries({ queryKey: ["clients"] });
      addToast({
        title: "Client Removed",
        description: `'${archived.name}' has been removed from the active clients list.`,
        variant: "success",
      });
    },
    onError: (err) => {
      setRemoveError(err instanceof ApiClientError ? err.message : "Could not remove client.");
    },
  });

  const handleFormSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);
    const trimmed = clientNameInput.trim();
    if (!trimmed) {
      setFormError("Client name is required.");
      return;
    }
    saveMutation.mutate(trimmed);
  };

  return (
    <div className="flex flex-col space-y-2.5 lg:h-[calc(100dvh-4.25rem)] lg:overflow-hidden">
      {/* Unified Toolbar + Directory Table */}
      <Card className="flex flex-col overflow-hidden lg:min-h-0 lg:flex-1">
        <CardHeader className="shrink-0 bg-slate-50/40 px-3.5 py-2.5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            {/* Left: Search */}
            <div className="w-full sm:w-72 lg:w-80">
              <SearchInput
                placeholder="Search by client name..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onClear={() => setSearchQuery("")}
                aria-label="Search clients by name"
                className="bg-white"
              />
            </div>

            {/* Right: Add Client */}
            {canManageClients ? (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Button
                  onClick={() => openCreateDrawer("")}
                  data-testid="open-create-client-dialog"
                >
                  <Plus className="h-4 w-4" />
                  Add Client
                </Button>
              </div>
            ) : null}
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
          ) : clients.length === 0 ? (
            <div className="px-4 py-12 text-center">
              <Building2 className="mx-auto h-7 w-7 text-slate-300" />
              <p className="mt-2 text-sm font-medium text-slate-800">No matching clients found</p>
              <p className="mt-1 text-[13px] text-slate-600">
                {searchQuery
                  ? `No client matched "${searchQuery}".`
                  : "Add a client or create one when placing an order."}
              </p>
              {canManageClients ? (
                <div className="mt-4 flex justify-center gap-2">
                  <Button size="sm" onClick={() => openCreateDrawer(searchQuery.trim())}>
                    <Plus className="h-3.5 w-3.5" />
                    Create Client{searchQuery.trim() ? ` "${searchQuery.trim()}"` : ""}
                  </Button>
                </div>
              ) : null}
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
              <TableHeader className="border-b border-slate-800 bg-[#111827]">
                <TableRow className="border-b border-slate-800 hover:bg-transparent">
                  <TableHead className="border-r border-slate-700/70 px-3 text-left text-white">
                    Client Name
                  </TableHead>
                  <TableHead className="border-r border-slate-700/70 px-3 text-left text-white">
                    Recent Orders
                  </TableHead>
                  <TableHead className="w-[1%] min-w-[74px] max-w-[100px] whitespace-nowrap border-r border-slate-700/70 px-2.5 text-center text-white">
                    Orders
                  </TableHead>
                  <TableHead className="hidden w-[1%] min-w-[104px] max-w-[140px] whitespace-nowrap border-r border-slate-700/70 px-3 text-left text-white sm:table-cell">
                    Last Order
                  </TableHead>
                  <TableHead className="hidden w-[1%] min-w-[104px] max-w-[140px] whitespace-nowrap border-r border-slate-700/70 px-3 text-left text-white md:table-cell">
                    Created
                  </TableHead>
                  <TableHead className="w-[1%] min-w-[84px] max-w-[120px] whitespace-nowrap px-3 text-right text-white">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {clients.map((client) => (
                  <TableRow
                    key={client.id}
                    onClick={() => navigate(`/clients/${client.id}`)}
                    className="cursor-pointer border-b border-slate-200 bg-white even:bg-slate-50/55 transition-colors hover:bg-blue-50/45"
                  >
                    <TableCell className="border-r border-slate-200/80 px-3 py-1 text-left">
                      <Link
                        to={`/clients/${client.id}`}
                        onClick={(e) => e.stopPropagation()}
                        className="block max-w-[14rem] xl:max-w-[20rem] whitespace-normal break-words font-semibold leading-snug text-slate-900 hover:text-blue-700 hover:underline"
                        title={client.name}
                      >
                        {client.name}
                      </Link>
                    </TableCell>
                    <TableCell className="border-r border-slate-200/80 px-3 py-1 text-left">
                      {client.recent_orders && client.recent_orders.length > 0 ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {client.recent_orders.slice(0, 3).map((ord) => (
                            <Link
                              key={ord.id}
                              to={`/orders?search=${encodeURIComponent(ord.order_number)}`}
                              onClick={(e) => e.stopPropagation()}
                              className="rounded-[4px] border border-slate-300 bg-white px-2 py-0.5 text-[0.71875rem] font-semibold text-blue-700 tabular-nums transition-colors hover:border-blue-400 hover:bg-blue-50"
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
                    <TableCell className="border-r border-slate-200/80 px-2.5 py-1 text-center text-[0.8125rem] tabular-nums whitespace-nowrap">
                      <span className="inline-flex h-[24px] min-h-[24px] min-w-[26px] items-center justify-center rounded-[3px] border border-[#475569] bg-[#f1f5f9] px-1.5 text-[11px] font-medium leading-none text-[#0f172a]">
                        {client.order_count}
                      </span>
                    </TableCell>
                    <TableCell className="hidden border-r border-slate-200/80 px-3 py-1 text-left text-[0.78125rem] text-slate-700 whitespace-nowrap sm:table-cell">
                      {client.last_order_date ? formatShortDate(client.last_order_date) : "—"}
                    </TableCell>
                    <TableCell className="hidden border-r border-slate-200/80 px-3 py-1 text-left text-[0.78125rem] text-slate-500 whitespace-nowrap md:table-cell">
                      {formatDateTimeIST(client.created_at)}
                    </TableCell>
                    <TableCell
                      className="px-3 py-1 text-right whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center gap-1.5">
                        <Link
                          to={`/clients/${client.id}`}
                          className="inline-flex h-7 items-center gap-1 rounded-[4px] border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-800 transition-colors hover:border-blue-400 hover:bg-blue-50 hover:text-blue-700"
                        >
                          <span>Open</span>
                          <ArrowRight className="h-3 w-3" />
                        </Link>
                        {canManageClients ? (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-7 w-7 border-slate-300 !p-0 text-slate-700 hover:border-blue-400 hover:bg-blue-50 hover:text-blue-700"
                              title={`Rename ${client.name}`}
                              aria-label={`Rename ${client.name}`}
                              data-testid={`rename-client-btn-${client.id}`}
                              onClick={() => openRenameDrawer(client)}
                            >
                              <Edit3 className="h-3.5 w-3.5 shrink-0" />
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-7 w-7 border-slate-300 !p-0 text-slate-700 hover:border-red-300 hover:bg-red-50 hover:text-red-700"
                              title={`Remove ${client.name}`}
                              aria-label={`Remove ${client.name}`}
                              data-testid={`remove-client-btn-${client.id}`}
                              onClick={() => {
                                setRemoveError(null);
                                setRemovingClient(client);
                              }}
                            >
                              <Trash2 className="h-3.5 w-3.5 shrink-0" />
                            </Button>
                          </>
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Add / Rename Client Drawer */}
      <Drawer
        open={isFormOpen}
        onOpenChange={(nextOpen) => {
          setIsFormOpen(nextOpen);
          if (!nextOpen) {
            setFormError(null);
            setEditingClient(null);
          }
        }}
        title={editingClient ? "Rename Client" : "Add New Client"}
        size="sm"
      >
        <form onSubmit={handleFormSubmit} className="space-y-4" noValidate>
          {formError ? (
            <div
              className="rounded-[4px] border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700"
              role="alert"
            >
              {formError}
            </div>
          ) : null}

          <FormField id="client-name-field" label="Client Name" required>
            <Input
              id="client-name-field"
              value={clientNameInput}
              onChange={(e) => setClientNameInput(e.target.value)}
              placeholder="e.g. ABC Public School"
              autoFocus
            />
          </FormField>

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-3.5">
            <Button
              type="button"
              variant="outline"
              onClick={() => setIsFormOpen(false)}
              disabled={saveMutation.isPending}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={saveMutation.isPending}>
              {saveMutation.isPending
                ? "Saving..."
                : editingClient
                  ? "Save Name"
                  : "Save Client"}
            </Button>
          </div>
        </form>
      </Drawer>

      {/* Remove Client Confirmation Modal */}
      <ConfirmDeleteDialog
        open={Boolean(removingClient)}
        onOpenChange={(open) => {
          if (!open) {
            setRemovingClient(null);
            setRemoveError(null);
          }
        }}
        title="Remove Client"
        description="Remove this client from the active Clients list?"
        targetName={removingClient?.name}
        details={
          removingClient
            ? [
                { label: "Total Orders", value: `${removingClient.order_count}` },
                ...(removingClient.last_order_date
                  ? [{ label: "Last Order", value: formatShortDate(removingClient.last_order_date) }]
                  : []),
              ]
            : undefined
        }
        warningNote="Past orders stay saved, but this client will be hidden from active lists."
        confirmLabel="Remove Client"
        pendingLabel="Removing..."
        isPending={archiveMutation.isPending}
        errorMessage={removeError}
        onConfirm={() => {
          if (removingClient) {
            setRemoveError(null);
            archiveMutation.mutate(removingClient.id);
          }
        }}
        testId="remove-client-confirm-dialog"
      />
    </div>
  );
}
