import * as React from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { ProtectedRoute } from "@/app/router/ProtectedRoute";
import { AppShellLayout } from "@/app/layouts/AppShellLayout";
import { SmallScreenNotice } from "@/components/shared/SmallScreenNotice";
import { LoginPage } from "@/modules/auth/LoginPage";
import { DashboardPage } from "@/modules/dashboard/DashboardPage";
import { ClientsListPage } from "@/modules/clients/ClientsListPage";
import { ClientDetailPage } from "@/modules/clients/ClientDetailPage";
import { OrderCreatePage } from "@/modules/orders/OrderCreatePage";
import { LabourPage } from "@/modules/labour/LabourPage";
import { LabourerDetailPage } from "@/modules/labour/LabourerDetailPage";
import { ProductionDashboardPage } from "@/modules/production/ProductionDashboardPage";
import { ProductionJobDetailPage } from "@/modules/production/ProductionJobDetailPage";
import { UsersPage } from "@/modules/system/UsersPage";
import { ActivityLogsPage } from "@/modules/system/ActivityLogsPage";
import { SettingsPage } from "@/modules/system/SettingsPage";

function RedirectToOrdersWithQuery(): React.ReactElement {
  const location = useLocation();
  return <Navigate to={`/orders${location.search}`} replace />;
}

export function AppRouter(): React.ReactElement {
  return (
    <>
      <SmallScreenNotice />
      <div className="hidden min-[1000px]:contents">
        <Routes>
      <Route path="/login" element={<LoginPage />} />

      <Route element={<ProtectedRoute />}>
        <Route element={<AppShellLayout />}>
          <Route index element={<Navigate to="/orders" replace />} />
          <Route path="/orders" element={<DashboardPage />} />
          <Route path="/dashboard" element={<RedirectToOrdersWithQuery />} />

          {/* Primary Module A: Clients */}
          <Route path="/clients" element={<ClientsListPage />} />
          <Route path="/clients/:clientId" element={<ClientDetailPage />} />

          {/* Order creation & legacy direct links */}
          <Route path="/orders/new" element={<OrderCreatePage />} />
          <Route path="/orders/replacements/new" element={<Navigate to="/orders/new" replace />} />
          <Route path="/orders/:orderId" element={<RedirectToOrdersWithQuery />} />

          {/* Primary Module C: Labour */}
          <Route path="/labour" element={<LabourPage />} />
          <Route path="/labour/:labourerId" element={<LabourerDetailPage />} />

          {/* Direct Production Permalinks */}
          <Route path="/production" element={<ProductionDashboardPage />} />
          <Route path="/production/jobs/:jobId" element={<ProductionJobDetailPage />} />

          {/* Secondary Navigation: Administration */}
          <Route path="/system/settings" element={<SettingsPage />} />
          <Route path="/system/users" element={<UsersPage />} />
          <Route path="/system/activity-logs" element={<ActivityLogsPage />} />
          <Route path="/system/logs" element={<Navigate to="/system/activity-logs" replace />} />

          {/* Fallback inside authenticated shell */}
          <Route path="*" element={<Navigate to="/orders" replace />} />
        </Route>
      </Route>
    </Routes>
      </div>
    </>
  );
}
