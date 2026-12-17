import * as React from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Building2,
  FileSpreadsheet,
  KeyRound,
  LogOut,
  Menu,
  Search,
  Settings,
  Shield,
  UserPlus,
  X,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useUiShellStore } from "@/hooks/useToastStore";
import { ApiClientError } from "@/services/apiClient";
import { clientService } from "@/services/clientService";
import { orderService } from "@/services/orderService";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { Input, SearchInput } from "@/components/ui/input";
import { FormField } from "@/components/forms/FormField";
import { ChangePasswordDialog } from "@/components/forms/ChangePasswordDialog";
import { cn, getOrderStageBadgeVariant } from "@/lib/utils";

export function TopHeader(): React.ReactElement {
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user, logout, hasPermission } = useAuth();
  const { toggleMobileSidebar, addToast } = useUiShellStore();

  const [isMenuOpen, setIsMenuOpen] = React.useState(false);
  const [isSearchOpen, setIsSearchOpen] = React.useState(false);
  const [isMobileSearchOpen, setIsMobileSearchOpen] = React.useState(false);
  const [searchText, setSearchText] = React.useState("");
  const debouncedSearch = useDebouncedValue(searchText.trim(), 220);
  const [isPasswordDialogOpen, setIsPasswordDialogOpen] = React.useState(false);
  const [isAddClientOpen, setIsAddClientOpen] = React.useState(false);
  const [newClientName, setNewClientName] = React.useState("");
  const [clientError, setClientError] = React.useState<string | null>(null);

  const menuRef = React.useRef<HTMLDivElement>(null);
  const searchRef = React.useRef<HTMLDivElement>(null);
  const searchInputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (menuRef.current && !menuRef.current.contains(target)) setIsMenuOpen(false);
      if (searchRef.current && !searchRef.current.contains(target)) {
        setIsSearchOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsMenuOpen(false);
        setIsSearchOpen(false);
        setIsMobileSearchOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  const searchEnabled = Boolean(user && debouncedSearch.length >= 2);
  const canViewOrders = hasPermission("orders.view");
  const canViewClients = hasPermission("clients.view");
  const canManageClients = hasPermission("clients.manage");

  const createClientMutation = useMutation({
    mutationFn: (name: string) => clientService.createClient({ name }),
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: ["clients"] });
      addToast({
        title: "Client Created",
        description: `'${created.name}' has been added.`,
        variant: "success",
      });
      setIsAddClientOpen(false);
      setNewClientName("");
      setClientError(null);
    },
    onError: (err) => {
      setClientError(err instanceof ApiClientError ? err.message : "Could not create client.");
    },
  });
  const {
    data: searchOrders,
    isFetching: isOrdersSearching,
    isError: isOrdersSearchError,
  } = useQuery({
    queryKey: ["global-search", "orders", debouncedSearch],
    queryFn: () => orderService.listOrders({ search: debouncedSearch, page_size: 4 }),
    enabled: searchEnabled && canViewOrders,
  });
  const {
    data: searchClients,
    isFetching: isClientsSearching,
    isError: isClientsSearchError,
  } = useQuery({
    queryKey: ["global-search", "clients", debouncedSearch],
    queryFn: () => clientService.listClients({ search: debouncedSearch, page_size: 4 }),
    enabled: searchEnabled && canViewClients,
  });
  const isSearchFetching = isOrdersSearching || isClientsSearching;
  const isSearchError = isOrdersSearchError || isClientsSearchError;

  const handleLogout = async () => {
    setIsMenuOpen(false);
    try {
      await logout();
      addToast({
        title: "Signed Out",
        description: "You have been signed out of Pro Office.",
        variant: "default",
      });
      navigate("/login", { replace: true });
    } catch {
      addToast({
        title: "Sign Out Error",
        description: "Could not complete sign out. Please refresh the page.",
        variant: "error",
      });
    }
  };

  const orderHits = searchOrders?.results || [];
  const clientHits = searchClients?.results || [];
  const totalSearchHits = orderHits.length + clientHits.length;

  return (
    <>
      <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b border-slate-200/80 bg-white/95 px-4 backdrop-blur-sm sm:px-5">
        {/* Left: Mobile Menu + Global Search */}
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <button
            type="button"
            onClick={toggleMobileSidebar}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[4px] border border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-slate-900 lg:hidden"
            aria-label="Open navigation menu"
          >
            <Menu className="h-4 w-4" />
          </button>

          <div
            className={
              isMobileSearchOpen
                ? "relative block w-full max-w-md"
                : "relative hidden w-full max-w-md md:block"
            }
            ref={searchRef}
          >
            <SearchInput
              ref={searchInputRef}
              value={searchText}
              onFocus={() => setIsSearchOpen(true)}
              onChange={(e) => {
                setSearchText(e.target.value);
                setIsSearchOpen(true);
              }}
              onClear={() => {
                setSearchText("");
                setIsSearchOpen(false);
                if (location.pathname === "/dashboard") {
                  navigate("/dashboard", { replace: true, state: { clearOrderSearch: Date.now() } });
                }
              }}
              placeholder="Search orders, clients..."
              className="border-slate-200 bg-slate-50/70 focus:bg-white"
              aria-label="Global search"
              data-testid="global-search-input"
            />
            {isSearchOpen && debouncedSearch.length >= 2 ? (
              <div
                className="absolute left-0 z-30 mt-2 w-[460px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-[6px] border border-slate-200 bg-white shadow-xl"
                data-testid="global-search-results"
              >
                <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/80 px-3 py-2">
                  <span className="truncate text-[11.5px] font-medium text-slate-500">
                    Search results for{" "}
                    <strong className="font-semibold text-slate-800">&ldquo;{debouncedSearch}&rdquo;</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchText("");
                      setIsSearchOpen(false);
                      if (location.pathname === "/dashboard") {
                        navigate("/dashboard", {
                          replace: true,
                          state: { clearOrderSearch: Date.now() },
                        });
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-[4px] border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                    data-testid="global-search-clear-btn"
                  >
                    <X className="h-3 w-3" />
                    Clear
                  </button>
                </div>

                {isSearchFetching && totalSearchHits === 0 ? (
                  <p className="px-4 py-6 text-center text-[13px] text-slate-500">
                    Searching orders &amp; clients...
                  </p>
                ) : isSearchError && totalSearchHits === 0 ? (
                  <p className="px-4 py-6 text-center text-[13px] text-red-600">
                    Search temporarily unavailable.
                  </p>
                ) : totalSearchHits === 0 ? (
                  <p className="px-4 py-6 text-center text-[13px] text-slate-500">
                    No matching orders or clients found.
                  </p>
                ) : (
                  <div className="max-h-[380px] divide-y divide-slate-100 overflow-y-auto p-1.5 text-[13px]">
                    {orderHits.length > 0 ? (
                      <div className="py-1">
                        <p className="px-2.5 pb-1.5 pt-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
                          Orders ({orderHits.length})
                        </p>
                        <div className="space-y-1">
                          {orderHits.map((o) => {
                            const itemsText = (o.items_summary || [])
                              .map((it) => `${it.item_name} (${it.ordered_quantity.toLocaleString("en-IN")})`)
                              .join(" · ");
                            const badgeVariant = getOrderStageBadgeVariant(o.stage_key, o.status);
                            return (
                              <Link
                                key={o.id}
                                to={`/dashboard?search=${encodeURIComponent(o.order_number)}`}
                                onClick={() => {
                                  setIsSearchOpen(false);
                                  setSearchText("");
                                }}
                                className="flex items-center justify-between gap-3 rounded-[4px] px-2.5 py-2 transition-colors hover:bg-slate-50"
                              >
                                <div className="min-w-0 flex-1 space-y-0.5">
                                  <div className="flex items-center gap-2">
                                    <FileSpreadsheet className="h-4 w-4 shrink-0 text-blue-600" />
                                    <span className="font-semibold text-blue-700 tabular-nums">
                                      {o.order_number}
                                    </span>
                                    <span className="truncate font-medium text-slate-900">
                                      {o.client_name}
                                    </span>
                                  </div>
                                  {itemsText ? (
                                    <p className="truncate pl-6 text-[11.5px] text-slate-500">
                                      {itemsText}
                                    </p>
                                  ) : null}
                                </div>
                                <Badge
                                  dot
                                  variant={badgeVariant}
                                  className={cn("shrink-0 px-2.5 py-1 text-[11.5px]")}
                                >
                                  {o.stage_label || o.status_label}
                                </Badge>
                              </Link>
                            );
                          })}
                        </div>
                      </div>
                    ) : null}

                    {clientHits.length > 0 ? (
                      <div className="py-1.5">
                        <p className="px-2.5 pb-1.5 pt-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
                          Clients ({clientHits.length})
                        </p>
                        <div className="space-y-1">
                          {clientHits.map((c) => (
                            <Link
                              key={c.id}
                              to={`/clients/${c.id}`}
                              onClick={() => {
                                setIsSearchOpen(false);
                                setSearchText("");
                              }}
                              className="flex items-center justify-between gap-3 rounded-[4px] px-2.5 py-2 text-slate-900 transition-colors hover:bg-slate-50"
                            >
                              <div className="flex min-w-0 items-center gap-2.5">
                                <Building2 className="h-4 w-4 shrink-0 text-slate-500" />
                                <span className="truncate font-medium">{c.name}</span>
                              </div>
                              <span className="shrink-0 rounded-[4px] border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600 tabular-nums">
                                {c.order_count} {c.order_count === 1 ? "order" : "orders"}
                              </span>
                            </Link>
                          ))}
                        </div>
                      </div>
                    ) : null}
                  </div>
                )}
              </div>
            ) : null}
          </div>
        </div>

        {/* Right: Mobile Search Toggle + Profile */}
        <div className="flex items-center gap-2">
          {canManageClients ? (
            <Button
              size="sm"
              onClick={() => {
                setNewClientName("");
                setClientError(null);
                setIsAddClientOpen(true);
              }}
              data-testid="navbar-add-client-btn"
            >
              <UserPlus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Add Client</span>
            </Button>
          ) : null}

          <button
            type="button"
            onClick={() => {
              setIsMobileSearchOpen((prev) => {
                const next = !prev;
                if (next) {
                  window.setTimeout(() => searchInputRef.current?.focus(), 0);
                } else {
                  setIsSearchOpen(false);
                }
                return next;
              });
            }}
            className="inline-flex h-9 w-9 items-center justify-center rounded-[4px] border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600 md:hidden"
            aria-label={isMobileSearchOpen ? "Close search" : "Open search"}
            data-testid="mobile-search-toggle"
          >
            {isMobileSearchOpen ? <X className="h-4 w-4" /> : <Search className="h-4 w-4" />}
          </button>

          {user ? (
            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => setIsMenuOpen((prev) => !prev)}
                className="flex h-9 items-center gap-2.5 rounded-[4px] border border-slate-200 bg-white px-2.5 text-left text-[13px] transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                aria-expanded={isMenuOpen}
                aria-haspopup="menu"
                data-testid="user-profile-menu-trigger"
              >
                <div className="flex h-6 w-6 items-center justify-center rounded-[4px] bg-blue-100 text-xs font-semibold text-blue-800">
                  {user.full_name.charAt(0).toUpperCase()}
                </div>
                <div className="hidden sm:block">
                  <p className="font-semibold leading-tight text-slate-900">{user.full_name}</p>
                  <p className="text-[11px] leading-tight text-slate-500">{user.role_label}</p>
                </div>
              </button>

              {isMenuOpen ? (
                <div
                  className="absolute right-0 mt-1.5 w-60 rounded-[6px] border border-slate-200 bg-white p-1.5 shadow-lg"
                  role="menu"
                >
                  <div className="border-b border-slate-100 px-3 py-2">
                    <p className="text-[13px] font-semibold text-slate-900">{user.full_name}</p>
                    <p className="truncate text-xs text-slate-500">{user.email}</p>
                    <div className="mt-2">
                      <Badge variant={user.is_owner_admin ? "default" : "neutral"}>
                        <Shield className="h-3 w-3" />
                        {user.role_label}
                      </Badge>
                    </div>
                  </div>

                  <div className="py-1">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setIsMenuOpen(false);
                        navigate("/system/settings");
                      }}
                      className="flex w-full items-center gap-2 rounded-[4px] px-3 py-2 text-[13px] text-slate-700 hover:bg-slate-100"
                    >
                      <Settings className="h-4 w-4 text-slate-500" />
                      Settings
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setIsMenuOpen(false);
                        setIsPasswordDialogOpen(true);
                      }}
                      className="flex w-full items-center gap-2 rounded-[4px] px-3 py-2 text-[13px] text-slate-700 hover:bg-slate-100"
                    >
                      <KeyRound className="h-4 w-4 text-slate-500" />
                      Change Password
                    </button>
                  </div>

                  <div className="border-t border-slate-100 pt-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={handleLogout}
                      className="w-full justify-start text-red-700 hover:bg-red-50 hover:text-red-800"
                      data-testid="logout-button"
                    >
                      <LogOut className="h-4 w-4" />
                      Sign Out
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </header>

      <ChangePasswordDialog
        open={isPasswordDialogOpen}
        onOpenChange={setIsPasswordDialogOpen}
      />

      <Drawer
        open={isAddClientOpen}
        onOpenChange={(open) => {
          setIsAddClientOpen(open);
          if (!open) setClientError(null);
        }}
        title="Add New Client"
        size="sm"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setClientError(null);
            const trimmed = newClientName.trim();
            if (!trimmed) {
              setClientError("Client name is required.");
              return;
            }
            createClientMutation.mutate(trimmed);
          }}
          className="space-y-4"
          noValidate
        >
          {clientError ? (
            <div
              className="rounded-[4px] border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
              role="alert"
            >
              {clientError}
            </div>
          ) : null}

          <FormField id="navbar-new-client-name" label="Client Name" required>
            <Input
              id="navbar-new-client-name"
              value={newClientName}
              onChange={(e) => setNewClientName(e.target.value)}
              placeholder="e.g. ABC Public School"
              autoFocus
            />
          </FormField>

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-3.5">
            <Button
              type="button"
              variant="outline"
              onClick={() => setIsAddClientOpen(false)}
              disabled={createClientMutation.isPending}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={createClientMutation.isPending}>
              {createClientMutation.isPending ? "Saving..." : "Save Client"}
            </Button>
          </div>
        </form>
      </Drawer>
    </>
  );
}
