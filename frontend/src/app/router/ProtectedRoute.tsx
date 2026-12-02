import * as React from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { canAccessNavigationItem, NAVIGATION_ITEMS } from "@/app/router/navigationConfig";
import { GlobalLoadingScreen } from "@/components/shared/GlobalLoadingScreen";

export function ProtectedRoute(): React.ReactElement {
  const { isAuthenticated, isLoading, user } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return <GlobalLoadingScreen message="Verifying Pro Office session..." />;
  }

  if (!isAuthenticated) {
    const targetPath = `${location.pathname}${location.search}`;
    return <Navigate to="/login" state={{ from: targetPath }} replace />;
  }

  const matchedNavItem = NAVIGATION_ITEMS.find((item) => {
    const prefixes = item.matchPaths || [item.path];
    return prefixes.some(
      (prefix) => location.pathname === prefix || location.pathname.startsWith(`${prefix}/`),
    );
  });

  if (matchedNavItem && !canAccessNavigationItem(matchedNavItem, user)) {
    return <Navigate to="/dashboard" replace />;
  }

  return <Outlet />;
}
