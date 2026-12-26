import * as React from "react";
import { NavLink, useLocation } from "react-router-dom";
import { X } from "lucide-react";
import adarshLogo from "@/assets/adarsh-logo.png";
import {
  getVisibleNavigationSections,
  isNavigationItemActive,
} from "@/app/router/navigationConfig";
import { useAuth } from "@/hooks/useAuth";
import { useUiShellStore } from "@/hooks/useToastStore";
import { cn } from "@/lib/utils";

export function SidebarNav(): React.ReactElement {
  const location = useLocation();
  const { user } = useAuth();
  const { isMobileSidebarOpen, setMobileSidebarOpen, isSidebarCollapsed } = useUiShellStore();

  const sections = React.useMemo(() => getVisibleNavigationSections(user), [user]);
  const primarySections = sections.filter((s) => s.title !== "ADMINISTRATION");
  const adminSection = sections.find((s) => s.title === "ADMINISTRATION");

  const renderSectionItems = (items: (typeof sections)[number]["items"], isNarrow: boolean) => (
    <ul className="space-y-0.5">
      {items.map((item) => {
        const Icon = item.icon;
        const active = isNavigationItemActive(item, location.pathname);

        return (
          <li key={item.id}>
            <NavLink
              to={item.path}
              onClick={() => setMobileSidebarOpen(false)}
              title={isNarrow ? item.label : undefined}
              className={cn(
                "group flex h-[34px] items-center rounded-[3px] border text-[13px] leading-[18px] font-medium transition-all duration-200 focus-visible:outline-none overflow-hidden",
                isNarrow ? "px-0 justify-center" : "px-[10px]",
                active
                  ? "border-[#CBD5E1] bg-[#F1F5F9] font-medium text-[#0F172A]"
                  : "border-transparent text-slate-800 hover:bg-[#E2E8F0]/70 hover:text-[#0F172A]",
              )}
            >
              <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                <Icon
                  className={cn(
                    "h-4 w-4 transition-colors duration-150",
                    active ? "text-[#E31E24]" : "text-slate-600 group-hover:text-[#0F172A]",
                  )}
                />
              </span>
              <span
                className={cn(
                  "truncate transition-all duration-200 ease-out overflow-hidden whitespace-nowrap",
                  isNarrow ? "max-w-0 opacity-0 ml-0" : "max-w-[125px] opacity-100 ml-2.5",
                )}
              >
                {item.label}
              </span>
            </NavLink>
          </li>
        );
      })}
    </ul>
  );

  const renderNavContent = (isDrawer: boolean) => {
    const isNarrow = isSidebarCollapsed && !isDrawer;
    return (
      <div className="flex h-full flex-col border-r border-[#CBD5E1] bg-[#FFFFFF] text-[#0F172A] select-none">
        {/* Brand Header */}
        <div
          className={cn(
            "flex h-[46px] shrink-0 items-center border-b border-[#CBD5E1] bg-[#FFFFFF] overflow-hidden transition-all duration-200",
            isNarrow ? "justify-center px-0" : "justify-between px-3",
          )}
        >
          <div className="flex min-w-0 items-center">
            <img
              src={adarshLogo}
              alt="Adarsh Pro Office"
              className="h-[26px] w-[26px] shrink-0 object-contain"
            />
            <div
              className={cn(
                "min-w-0 transition-all duration-200 ease-out overflow-hidden whitespace-nowrap",
                isNarrow ? "max-w-0 opacity-0 ml-0" : "max-w-[132px] opacity-100 ml-2",
              )}
            >
              <p className="truncate normal-case text-[15px] font-medium leading-tight tracking-[-0.015em] text-[#111827]">
                Adarsh Pro Office
              </p>
            </div>
          </div>
          {isDrawer ? (
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(false)}
              className="rounded-[3px] p-1 text-slate-500 transition-colors hover:bg-[#F3F4F6] hover:text-[#111827] lg:hidden"
              aria-label="Close navigation menu"
            >
              <X className="h-4 w-4" />
            </button>
          ) : null}
        </div>

        {/* Primary Workflow Navigation */}
        <nav
          className="flex-1 space-y-2.5 overflow-y-auto overflow-x-hidden px-2 py-2.5"
          aria-label="Primary Sidebar Navigation"
        >
          {primarySections.map((section, idx) => (
            <div key={section.title} className={idx > 0 ? "border-t border-[#CBD5E1] pt-2.5" : ""}>
              <div
                className={cn(
                  "overflow-hidden transition-all duration-200",
                  isNarrow ? "max-h-0 opacity-0 mb-0" : "max-h-6 opacity-100 mb-1",
                )}
              >
                <p className="px-2.5 text-[11px] font-medium uppercase tracking-wider text-slate-600 whitespace-nowrap">
                  {section.title === "TODAY" ? "Workspace" : "Operations"}
                </p>
              </div>
              {renderSectionItems(section.items, isNarrow)}
            </div>
          ))}
        </nav>

        {/* Compact Secondary Navigation: Administration */}
        {adminSection ? (
          <div className="shrink-0 border-t border-[#CBD5E1] bg-[#FFFFFF] px-2 py-2.5">
            <div
              className={cn(
                "overflow-hidden transition-all duration-200",
                isNarrow ? "max-h-0 opacity-0 mb-0" : "max-h-6 opacity-100 mb-1",
              )}
            >
              <p className="px-2.5 text-[11px] font-medium uppercase tracking-wider text-slate-600 whitespace-nowrap">
                Administration
              </p>
            </div>
            {renderSectionItems(adminSection.items, isNarrow)}
          </div>
        ) : null}
      </div>
    );
  };

  React.useEffect(() => {
    if (!isMobileSidebarOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMobileSidebarOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isMobileSidebarOpen, setMobileSidebarOpen]);

  return (
    <>
      <aside
        className={cn(
          "hidden h-full shrink-0 transition-[width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] lg:block",
          isSidebarCollapsed ? "w-[56px]" : "w-[172px]",
        )}
      >
        {renderNavContent(false)}
      </aside>

      {isMobileSidebarOpen ? (
        <div
          className="fixed inset-0 z-40 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
        >
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileSidebarOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 flex w-[210px] max-w-[82vw] flex-col bg-[#FFFFFF] shadow-2xl">
            {renderNavContent(true)}
          </div>
        </div>
      ) : null}
    </>
  );
}
