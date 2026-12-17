import * as React from "react";
import { Outlet } from "react-router-dom";
import { SidebarNav } from "@/app/layouts/SidebarNav";
import { TopHeader } from "@/app/layouts/TopHeader";

export function AppShellLayout(): React.ReactElement {
  return (
    <div className="flex h-dvh w-full overflow-hidden bg-[#f4f6f9] text-slate-900">
      <SidebarNav />
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <TopHeader />
        <main className="min-w-0 flex-1 overflow-x-hidden overflow-y-auto p-2.5 sm:p-3.5">
          <div className="w-full min-w-0">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
