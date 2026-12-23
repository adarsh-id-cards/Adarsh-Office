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
import { envConfig } from "@/lib/env";

export function SidebarNav(): React.ReactElement {
  const location = useLocation();
  const { user } = useAuth();
  const { isMobileSidebarOpen, setMobileSidebarOpen } = useUiShellStore();

  const sections = React.useMemo(() => getVisibleNavigationSections(user), [user]);
  const primarySections = sections.filter((s) => s.title !== "ADMINISTRATION");
  const adminSection = sections.find((s) => s.title === "ADMINISTRATION");

  const renderSectionItems = (items: (typeof sections)[number]["items"]) => (
    <ul className="space-y-1">
      {items.map((item) => {
        const Icon = item.icon;
        const active = isNavigationItemActive(item, location.pathname);

        return (
          <li key={item.id}>
            <NavLink
              to={item.path}
              onClick={() => setMobileSidebarOpen(false)}
              className={cn(
                "group flex h-9 items-center gap-2 rounded-[4px] px-2.5 text-[0.8125rem] font-medium transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80",
                active
                  ? "bg-white font-semibold text-neutral-950 shadow-sm"
                  : "text-neutral-300 hover:bg-white/10 hover:text-white",
              )}
            >
              <Icon
                className={cn(
                  "h-4 w-4 shrink-0 transition-colors duration-150",
                  active ? "text-neutral-950" : "text-neutral-400 group-hover:text-white",
                )}
              />
              <span className="truncate">{item.label}</span>
            </NavLink>
          </li>
        );
      })}
    </ul>
  );

  const renderNavContent = () => (
    <div className="flex h-full flex-col border-r border-neutral-800 bg-neutral-950 text-white">
      {/* Brand Header */}
      <div className="flex h-12 items-center justify-between border-b border-white/10 px-3">
        <div className="flex items-center gap-2 min-w-0">
          <img
            src={adarshLogo}
            alt="Adarsh ID Cards logo"
            className="h-8 w-8 shrink-0 rounded-[6px] object-contain shadow-sm"
          />
          <div className="min-w-0">
            <p className="truncate text-[0.78125rem] font-bold leading-tight tracking-tight text-white">
              PRO OFFICE
            </p>
            <p className="truncate text-[0.65625rem] font-medium text-neutral-400">{envConfig.companyName}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileSidebarOpen(false)}
          className="rounded-[4px] p-1 text-neutral-400 transition-colors hover:bg-white/10 hover:text-white lg:hidden"
          aria-label="Close navigation menu"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Primary Workflow Navigation */}
      <nav
        className="flex-1 space-y-4 overflow-y-auto px-2 py-3"
        aria-label="Primary Sidebar Navigation"
      >
        {primarySections.map((section) => (
          <div key={section.title}>
            <p className="mb-1.5 px-2.5 text-[0.65625rem] font-semibold uppercase tracking-wider text-neutral-500">
              {section.title === "TODAY" ? "Workspace" : "Operations"}
            </p>
            {renderSectionItems(section.items)}
          </div>
        ))}
      </nav>

      {/* Compact Secondary Navigation: Administration */}
      {adminSection ? (
        <div className="border-t border-white/10 bg-white/[0.03] px-2.5 py-3">
          <p className="mb-1.5 px-2.5 text-[0.65625rem] font-semibold uppercase tracking-wider text-neutral-500">
            Administration
          </p>
          {renderSectionItems(adminSection.items)}
        </div>
      ) : null}
    </div>
  );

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
      <aside className="hidden w-[8.75rem] shrink-0 xl:w-[9.5rem] lg:block">{renderNavContent()}</aside>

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
          <div className="relative z-10 flex w-64 max-w-[82vw] flex-col bg-neutral-950">
            {renderNavContent()}
          </div>
        </div>
      ) : null}
    </>
  );
}
