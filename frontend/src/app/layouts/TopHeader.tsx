import * as React from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  KeyRound,
  LogOut,
  Menu,
  Settings,
  Shield,
  UserPlus,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useUiShellStore } from "@/hooks/useToastStore";
import { ApiClientError } from "@/services/apiClient";
import { clientService } from "@/services/clientService";
import { orderService } from "@/services/orderService";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/forms/FormField";
import { ChangePasswordDialog } from "@/components/forms/ChangePasswordDialog";
import { getOrderOfficeRemaining } from "@/modules/orders/OrdersWorkflowCard";

export function TopHeader(): React.ReactElement {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user, logout, hasPermission } = useAuth();
  const { toggleMobileSidebar, addToast } = useUiShellStore();

  const [isMenuOpen, setIsMenuOpen] = React.useState(false);
  const [isPasswordDialogOpen, setIsPasswordDialogOpen] = React.useState(false);
  const [isAddClientOpen, setIsAddClientOpen] = React.useState(false);
  const [newClientName, setNewClientName] = React.useState("");
  const [clientError, setClientError] = React.useState<string | null>(null);

  const menuRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (menuRef.current && !menuRef.current.contains(target)) setIsMenuOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  const canViewOrders = hasPermission("orders.view");
  const canManageClients = hasPermission("clients.manage");

  const { data: ordersData } = useQuery({
    queryKey: ["orders", "dashboard-recent"],
    queryFn: async () =>
      (await orderService.listOrders({ page_size: 100 })) ?? { count: 0, results: [] },
    enabled: Boolean(user && canViewOrders),
    staleTime: 30_000,
  });

  const officeTotals = React.useMemo(() => {
    const list = ordersData?.results || [];
    return list.reduce(
      (acc, order) => {
        const office = getOrderOfficeRemaining(order);
        if (!office.eligible) return acc;
        return {
          total: acc.total + office.total,
          idCards: acc.idCards + office.idCards,
          lanyards: acc.lanyards + office.lanyards,
        };
      },
      { total: 0, idCards: 0, lanyards: 0 },
    );
  }, [ordersData]);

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

  return (
    <>
      <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b border-slate-200/80 bg-white/95 px-4 backdrop-blur-sm sm:px-5">
        {/* Left: Mobile Menu + Global In Office Remaining Summary */}
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <button
            type="button"
            onClick={toggleMobileSidebar}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[4px] border border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-slate-900 lg:hidden"
            aria-label="Open navigation menu"
          >
            <Menu className="h-4 w-4" />
          </button>

          {user && canViewOrders ? (
            <Link
              to="/dashboard?inOffice=1"
              title="Remaining stock in office ready to dispatch"
              className="inline-flex h-8 max-w-full flex-wrap items-center gap-2 rounded-[4px] border border-slate-200 bg-slate-50 px-3 text-xs text-slate-600 tabular-nums transition-colors hover:border-slate-300 hover:bg-slate-100/80"
              data-testid="navbar-in-office-totals"
            >
              <span className="font-medium text-slate-500">In Office:</span>
              <span className="font-semibold text-slate-900">
                {officeTotals.total.toLocaleString("en-IN")} left
              </span>
              <span className="text-slate-300">&bull;</span>
              <span className="inline-flex items-center gap-1">
                <span className="h-1.5 w-1.5 rounded-[2px] bg-indigo-500" />
                ID {officeTotals.idCards.toLocaleString("en-IN")}
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-1.5 w-1.5 rounded-[2px] bg-violet-500" />
                Lanyards {officeTotals.lanyards.toLocaleString("en-IN")}
              </span>
            </Link>
          ) : null}
        </div>

        {/* Right: Add Client + Profile */}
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
