/**
 * Workflow-centered navigation structure for Pro Office (Adarsh ID Cards).
 *
 * Primary Navigation:
 * - Orders (/orders), Clients (/clients), Labour (/labour)
 *
 * Secondary Navigation:
 * - ADMINISTRATION: Users, Logs, Settings
 */
import {
  Activity,
  Building2,
  FileSpreadsheet,
  HardHat,
  MonitorCheck,
  Package,
  Users,
} from "lucide-react";
import type { AuthUser } from "@/types/auth";
import type { NavigationItem, NavigationSection } from "@/types/navigation";

export const NAVIGATION_ITEMS: NavigationItem[] = [
  {
    id: "orders",
    label: "Orders",
    path: "/orders",
    matchPaths: ["/orders", "/dashboard"],
    icon: FileSpreadsheet,
    section: "OPERATIONS",
    description: "Orders workspace, production stages, labour fitting, and dispatch.",
  },
  {
    id: "clients",
    label: "Clients",
    path: "/clients",
    matchPaths: ["/clients"],
    icon: Building2,
    section: "OPERATIONS",
    description: "Client directory, profiles, and order history.",
    requiredPermission: "clients.manage",
  },
  {
    id: "labour",
    label: "Labour",
    path: "/labour",
    matchPaths: ["/labour"],
    icon: HardHat,
    section: "OPERATIONS",
    description: "Labour directory and work assigned to labourers.",
    requiredPermission: "labour.view",
  },
  {
    id: "employees",
    label: "Employee",
    path: "/employees",
    matchPaths: ["/employees"],
    icon: MonitorCheck,
    section: "OPERATIONS",
    description: "Employee activity tracking & productive hours via Kumaran eTRK agent.",
    requiredPermission: "employees.view",
  },
  {
    id: "items",
    label: "Items",
    path: "/items",
    matchPaths: ["/items"],
    icon: Package,
    section: "OPERATIONS",
    description: "Unique item options connected with orders and labour fitting.",
    requiredPermission: "catalog.manage",
  },
  {
    id: "users",
    label: "Users",
    path: "/system/users",
    matchPaths: ["/system/users"],
    icon: Users,
    section: "ADMINISTRATION",
    description: "Internal staff accounts and role access controls.",
    requiredPermission: "users.view",
    ownerAdminOnly: true,
  },
  {
    id: "activity-logs",
    label: "Logs",
    path: "/system/activity-logs",
    matchPaths: ["/system/activity-logs"],
    icon: Activity,
    section: "ADMINISTRATION",
    description: "System audit trail and sign-in activity.",
    requiredPermission: "audit_logs.view",
  },
];

export function canAccessNavigationItem(item: NavigationItem, user: AuthUser | null): boolean {
  if (!user) return false;
  if (user.is_owner_admin) return true;
  if (item.ownerAdminOnly) return false;
  if (item.requiredPermission && !user.permissions.includes(item.requiredPermission)) {
    return false;
  }
  return true;
}

export function getVisibleNavigationSections(user: AuthUser | null): NavigationSection[] {
  const visible = NAVIGATION_ITEMS.filter((item) => canAccessNavigationItem(item, user));
  return (["TODAY", "OPERATIONS", "ADMINISTRATION"] as const)
    .map((title) => ({
      title,
      items: visible.filter((item) => item.section === title),
    }))
    .filter((section) => section.items.length > 0);
}

export function isNavigationItemActive(item: NavigationItem, pathname: string): boolean {
  const prefixes = item.matchPaths && item.matchPaths.length > 0 ? item.matchPaths : [item.path];
  return prefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}
