import * as React from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  KeyRound,
  LogOut,
  Menu,
  Settings,
  Shield,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useUiShellStore } from "@/hooks/useToastStore";
import { orderService } from "@/services/orderService";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ChangePasswordDialog } from "@/components/forms/ChangePasswordDialog";

export function TopHeader(): React.ReactElement {
  const navigate = useNavigate();
  const { user, logout, hasPermission } = useAuth();
  const { toggleMobileSidebar, addToast } = useUiShellStore();

  const [isMenuOpen, setIsMenuOpen] = React.useState(false);
  const [isPasswordDialogOpen, setIsPasswordDialogOpen] = React.useState(false);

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

  const { data: pendingSummary } = useQuery({
    queryKey: ["orders", "pending-summary"],
    queryFn: () => orderService.getPendingSummary(),
    enabled: Boolean(user && canViewOrders),
    staleTime: 30_000,
  });

  const officeTotals = React.useMemo(() => {
    const byAudience = pendingSummary?.office_ready_totals?.by_audience;
    if (pendingSummary?.office_ready_totals) {
      return {
        total: pendingSummary.office_ready_totals.total,
        idCards: pendingSummary.office_ready_totals.id_cards,
        lanyards: pendingSummary.office_ready_totals.lanyards,
        staff: byAudience?.staff?.total ?? 0,
        students: byAudience?.student?.total ?? 0,
        others: byAudience?.other?.total ?? 0,
      };
    }
    return {
      total: pendingSummary?.total_remaining_quantity ?? 0,
      idCards: pendingSummary?.total_id_card_remaining ?? 0,
      lanyards: pendingSummary?.total_lanyard_remaining ?? 0,
      staff: 0,
      students: 0,
      others: 0,
    };
  }, [pendingSummary]);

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
      <header className="sticky top-0 z-20 flex h-12 items-center justify-between gap-3 border-b border-slate-200/80 bg-white/95 px-3 backdrop-blur-sm sm:px-4">
        {/* Left: Mobile Menu + Global In Office Remaining Summary */}
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <button
            type="button"
            onClick={toggleMobileSidebar}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px] border border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-slate-900 lg:hidden"
            aria-label="Open navigation menu"
          >
            <Menu className="h-4 w-4" />
          </button>

          {user && canViewOrders ? (
            <Link
              to="/orders?inOffice=1"
              title={`In Office — Students: ${officeTotals.students}, Staff: ${officeTotals.staff}, Others: ${officeTotals.others}`}
              className="inline-flex h-8 max-w-full items-center gap-1.5 overflow-hidden rounded-[4px] border border-slate-300 bg-slate-50 px-2.5 text-xs text-slate-700 tabular-nums transition-colors hover:border-slate-400 hover:bg-slate-100 sm:gap-2 sm:px-3"
              data-testid="navbar-in-office-totals"
            >
              <span className="hidden font-medium text-slate-600 sm:inline">In Office:</span>
              <span className="whitespace-nowrap font-semibold text-slate-900">
                {officeTotals.total.toLocaleString("en-IN")} left
              </span>
              <span className="hidden text-slate-300 sm:inline">&bull;</span>
              <span className="hidden items-center gap-1 whitespace-nowrap sm:inline-flex">
                <span className="h-1.5 w-1.5 rounded-[2px] bg-indigo-500" />
                ID {officeTotals.idCards.toLocaleString("en-IN")}
              </span>
              <span className="hidden items-center gap-1 whitespace-nowrap sm:inline-flex">
                <span className="h-1.5 w-1.5 rounded-[2px] bg-violet-500" />
                Lanyards {officeTotals.lanyards.toLocaleString("en-IN")}
              </span>
              {officeTotals.students > 0 || officeTotals.staff > 0 || officeTotals.others > 0 ? (
                <>
                  <span className="hidden text-slate-300 xl:inline">&bull;</span>
                  {officeTotals.students > 0 ? (
                    <span className="hidden rounded-[3px] bg-sky-100 px-1.5 py-0.5 text-[10.5px] font-semibold text-sky-900 xl:inline">
                      Students {officeTotals.students.toLocaleString("en-IN")}
                    </span>
                  ) : null}
                  {officeTotals.staff > 0 ? (
                    <span className="hidden rounded-[3px] bg-amber-100 px-1.5 py-0.5 text-[10.5px] font-semibold text-amber-900 xl:inline">
                      Staff {officeTotals.staff.toLocaleString("en-IN")}
                    </span>
                  ) : null}
                  {officeTotals.others > 0 ? (
                    <span className="hidden rounded-[3px] bg-slate-200 px-1.5 py-0.5 text-[10.5px] font-semibold text-slate-800 xl:inline">
                      Others {officeTotals.others.toLocaleString("en-IN")}
                    </span>
                  ) : null}
                </>
              ) : null}
            </Link>
          ) : null}
        </div>

        {/* Right: User Profile Menu */}
        <div className="flex items-center gap-2">
          {user ? (
            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => setIsMenuOpen((prev) => !prev)}
                className="flex h-8 items-center gap-2 rounded-[4px] border border-slate-200 bg-white px-2 text-left text-[0.8125rem] transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                aria-expanded={isMenuOpen}
                aria-haspopup="menu"
                data-testid="user-profile-menu-trigger"
              >
                <div className="flex h-6 w-6 items-center justify-center rounded-[4px] bg-blue-100 text-xs font-semibold text-blue-800">
                  {user.full_name.charAt(0).toUpperCase()}
                </div>
                <div className="hidden sm:block">
                  <p className="font-semibold leading-tight text-slate-900">{user.full_name}</p>
                  <p className="text-[0.6875rem] leading-tight text-slate-500">{user.role_label}</p>
                </div>
              </button>

              {isMenuOpen ? (
                <div
                  className="absolute right-0 mt-1.5 w-60 rounded-[6px] border border-slate-200 bg-white p-1.5 shadow-lg"
                  role="menu"
                >
                  <div className="border-b border-slate-100 px-3 py-2">
                    <p className="text-[0.8125rem] font-semibold text-slate-900">{user.full_name}</p>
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
                      className="flex w-full items-center gap-2 rounded-[4px] px-3 py-2 text-[0.8125rem] text-slate-700 hover:bg-slate-100"
                    >
                      <Settings className="h-4 w-4 text-slate-500" />
                      Account &amp; Health
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setIsMenuOpen(false);
                        setIsPasswordDialogOpen(true);
                      }}
                      className="flex w-full items-center gap-2 rounded-[4px] px-3 py-2 text-[0.8125rem] text-slate-700 hover:bg-slate-100"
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
    </>
  );
}
