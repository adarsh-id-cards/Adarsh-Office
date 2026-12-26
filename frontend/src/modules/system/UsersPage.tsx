import * as React from "react";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Building2,
  ListChecks,
  Package,
  Pencil,
  Plus,
  Shield,
  ShieldCheck,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { authService } from "@/services/authService";
import { ApiClientError } from "@/services/apiClient";
import { useUiShellStore } from "@/hooks/useToastStore";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Drawer } from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { FormField } from "@/components/forms/FormField";
import {
  InfiniteScrollSentinel,
  getNextPaginatedPage,
} from "@/components/shared/InfiniteScrollSentinel";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn, formatDateTimeIST } from "@/lib/utils";
import type { AuthUser, UserRole } from "@/types/auth";

type PermKey =
  | "can_access_id_card"
  | "can_access_lanyard"
  | "can_create_orders"
  | "can_delete_orders"
  | "can_update_stage"
  | "can_dispatch_orders"
  | "can_manage_labour"
  | "can_manage_clients"
  | "can_manage_items"
  | "can_manage_employees";

type PermState = Record<PermKey, boolean>;

const DEFAULT_MANAGER_PERMS: PermState = {
  can_access_id_card: true,
  can_access_lanyard: true,
  can_create_orders: true,
  can_delete_orders: false,
  can_update_stage: true,
  can_dispatch_orders: false,
  can_manage_labour: true,
  can_manage_clients: true,
  can_manage_items: true,
  can_manage_employees: false,
};

const ALL_TRUE_PERMS: PermState = {
  can_access_id_card: true,
  can_access_lanyard: true,
  can_create_orders: true,
  can_delete_orders: true,
  can_update_stage: true,
  can_dispatch_orders: true,
  can_manage_labour: true,
  can_manage_clients: true,
  can_manage_items: true,
  can_manage_employees: true,
};

const PERMISSION_CATEGORIES: Array<{
  id: string;
  title: string;
  icon: React.ComponentType<{ className?: string }>;
  items: Array<{ key: PermKey; label: string; hint?: string }>;
}> = [
  {
    id: "products",
    title: "Product Access",
    icon: Package,
    items: [
      { key: "can_access_id_card", label: "ID Card Products" },
      { key: "can_access_lanyard", label: "Lanyard Products" },
    ],
  },
  {
    id: "workflow",
    title: "Order Workflow Steps",
    icon: ListChecks,
    items: [
      { key: "can_create_orders", label: "Create Orders" },
      { key: "can_delete_orders", label: "Delete Orders" },
      { key: "can_update_stage", label: "Update Production Stage" },
      { key: "can_dispatch_orders", label: "Final Dispatch" },
    ],
  },
  {
    id: "modules",
    title: "Modules & Management",
    icon: Building2,
    items: [
      { key: "can_manage_labour", label: "Labour Access" },
      { key: "can_manage_clients", label: "Manage Clients" },
      { key: "can_manage_items", label: "Manage Items Catalog" },
      { key: "can_manage_employees", label: "Employee eTRK Tracking" },
    ],
  },
];

const ALL_PERM_KEYS: PermKey[] = PERMISSION_CATEGORIES.flatMap((c) => c.items.map((i) => i.key));

/** Pro Panel-style sliding toggle switch */
function PanelToggle({
  checked,
  onChange,
  id,
  ariaLabel,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  id?: string;
  ariaLabel?: string;
}): React.ReactElement {
  return (
    <button
      type="button"
      role="switch"
      id={id}
      aria-checked={checked}
      aria-label={ariaLabel}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex h-[20px] w-[36px] shrink-0 cursor-pointer items-center rounded-[3px] border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900",
        checked ? "border-[#c4161c] bg-[#e31e24]" : "border-slate-300 bg-slate-200",
      )}
    >
      <span
        className={cn(
          "pointer-events-none block h-[14px] w-[14px] rounded-[2px] bg-white shadow-sm transition-transform duration-150",
          checked ? "translate-x-[18px]" : "translate-x-[2px]",
        )}
      />
    </button>
  );
}

export function UsersPage(): React.ReactElement {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const addToast = useUiShellStore((state) => state.addToast);
  const isOwnerAdmin = Boolean(user?.is_owner_admin);

  const [isDrawerOpen, setIsDrawerOpen] = React.useState(false);
  const [editingUser, setEditingUser] = React.useState<AuthUser | null>(null);
  const [fullName, setFullName] = React.useState("");
  const [username, setUsername] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [role, setRole] = React.useState<UserRole>("office_worker");
  const [perms, setPerms] = React.useState<PermState>({ ...DEFAULT_MANAGER_PERMS });
  const [formError, setFormError] = React.useState<string | null>(null);

  const {
    data,
    isLoading,
    isError,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  } = useInfiniteQuery({
    queryKey: ["auth", "users"],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => authService.listUsers({ page: pageParam, page_size: 25 }),
    getNextPageParam: getNextPaginatedPage,
    enabled: isOwnerAdmin,
  });

  const accounts = React.useMemo(
    () => data?.pages.flatMap((p) => p?.results ?? []) ?? [],
    [data],
  );
  const totalCount = data?.pages[0]?.count ?? accounts.length;

  const resetForm = () => {
    setEditingUser(null);
    setFullName("");
    setUsername("");
    setEmail("");
    setPassword("");
    setRole("office_worker");
    setPerms({ ...DEFAULT_MANAGER_PERMS });
    setFormError(null);
  };

  const openAddDrawer = () => {
    resetForm();
    setIsDrawerOpen(true);
  };

  const openEditDrawer = (account: AuthUser) => {
    setEditingUser(account);
    setFullName(account.full_name);
    setUsername(account.username);
    setEmail(account.email || "");
    setPassword("");
    setRole(account.role);
    setPerms({
      can_access_id_card: account.can_access_id_card ?? true,
      can_access_lanyard: account.can_access_lanyard ?? true,
      can_create_orders: account.can_create_orders ?? true,
      can_delete_orders: account.can_delete_orders ?? false,
      can_update_stage: account.can_update_stage ?? true,
      can_dispatch_orders: account.can_dispatch_orders ?? false,
      can_manage_labour: account.can_manage_labour ?? true,
      can_manage_clients: account.can_manage_clients ?? true,
      can_manage_items: account.can_manage_items ?? true,
      can_manage_employees: account.can_manage_employees ?? false,
    });
    setFormError(null);
    setIsDrawerOpen(true);
  };

  const setPermValue = (key: PermKey, value: boolean) => {
    setPerms((prev) => ({ ...prev, [key]: value }));
  };

  const setCategoryValues = (keys: PermKey[], value: boolean) => {
    setPerms((prev) => {
      const next = { ...prev };
      for (const k of keys) next[k] = value;
      return next;
    });
  };

  const allChecked = ALL_PERM_KEYS.every((k) => perms[k]);

  const createUserMutation = useMutation({
    mutationFn: () =>
      authService.createUser({
        full_name: fullName.trim(),
        username: username.trim(),
        email: email.trim() || undefined,
        password,
        role,
        ...(role === "owner_admin" ? ALL_TRUE_PERMS : perms),
      }),
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: ["auth", "users"] });
      addToast({
        title: "User Added",
        description: `${created.full_name} (${created.role_label}) has been added.`,
        variant: "success",
      });
      setIsDrawerOpen(false);
      resetForm();
    },
    onError: (err) => {
      setFormError(err instanceof ApiClientError ? err.message : "Could not create user.");
    },
  });

  const updateUserMutation = useMutation({
    mutationFn: () => {
      if (!editingUser) throw new Error("No user selected");
      return authService.updateUser(editingUser.id, {
        full_name: fullName.trim(),
        email: email.trim(),
        role,
        ...(role === "owner_admin" ? ALL_TRUE_PERMS : perms),
      });
    },
    onSuccess: (updated) => {
      void queryClient.invalidateQueries({ queryKey: ["auth", "users"] });
      addToast({
        title: "User Updated",
        description: `Updated permissions for ${updated.full_name}.`,
        variant: "success",
      });
      setIsDrawerOpen(false);
      resetForm();
    },
    onError: (err) => {
      setFormError(err instanceof ApiClientError ? err.message : "Could not update user.");
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!fullName.trim()) {
      setFormError("Full name is required.");
      return;
    }
    if (!editingUser) {
      if (!username.trim()) {
        setFormError("Username is required.");
        return;
      }
      if (password.length < 8) {
        setFormError("Password must be at least 8 characters.");
        return;
      }
    }
    if (role === "office_worker" && !perms.can_access_id_card && !perms.can_access_lanyard) {
      setFormError("Enable at least one product category (ID Card or Lanyard) for a Manager.");
      return;
    }
    if (editingUser) {
      updateUserMutation.mutate();
    } else {
      createUserMutation.mutate();
    }
  };

  const isSaving = createUserMutation.isPending || updateUserMutation.isPending;

  return (
    <div className="flex flex-col space-y-2.5 lg:h-[calc(100dvh-4.25rem)] lg:overflow-hidden">
      {!isOwnerAdmin ? (
        <Card>
          <CardHeader>
            <CardTitle>Owner / Admin Access Required</CardTitle>
            <CardDescription>
              Your account is signed in with the <strong>{user?.role_label}</strong> role. Viewing
              and managing internal users is restricted to Admin accounts.
            </CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <Card className="flex flex-col overflow-hidden lg:min-h-0 lg:flex-1">
          <CardHeader className="flex flex-row items-center justify-between gap-3 border-b border-slate-100 px-4 py-2.5">
            <span className="text-xs font-medium text-slate-500 tabular-nums">
              {totalCount} {totalCount === 1 ? "user" : "users"}
            </span>
            <Button size="sm" onClick={openAddDrawer} data-testid="open-add-user-btn">
              <Plus className="h-3.5 w-3.5" />
              Add User
            </Button>
          </CardHeader>

          <CardContent className="flex flex-col p-0 lg:min-h-0 lg:flex-1">
            {isLoading ? (
              <div className="py-10 text-center">
                <Spinner label="Loading user accounts..." />
              </div>
            ) : isError || !data ? (
              <p className="p-4 text-xs text-red-600">Unable to load user directory.</p>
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
                    loadedCount={accounts.length}
                  />
                }
              >
                <TableHeader>
                  <TableRow>
                    <TableHead className="px-3">Full Name</TableHead>
                    <TableHead className="w-[1%] min-w-[110px] max-w-[150px] px-3">Username</TableHead>
                    <TableHead className="px-3">Email</TableHead>
                    <TableHead className="w-[1%] min-w-[110px] max-w-[140px] px-3 text-center">Role</TableHead>
                    <TableHead className="w-[1%] min-w-[180px] max-w-[260px] px-3 text-center">Permissions</TableHead>
                    <TableHead className="w-[1%] min-w-[84px] max-w-[110px] px-3 text-center">Status</TableHead>
                    <TableHead className="w-[1%] min-w-[138px] max-w-[175px] px-3">Last Sign In</TableHead>
                    <TableHead className="w-[1%] min-w-[70px] max-w-[92px] px-3 text-center">Edit</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {accounts.map((account) => {
                    const idAccess = account.can_access_id_card ?? true;
                    const lanyardAccess = account.can_access_lanyard ?? true;
                    const dispatchAccess = account.can_dispatch_orders ?? false;
                    return (
                      <TableRow key={account.id}>
                        <TableCell className="px-3 font-medium text-slate-900">
                          {account.full_name}
                        </TableCell>
                        <TableCell className="px-3 text-slate-600 whitespace-nowrap">
                          {account.username}
                        </TableCell>
                        <TableCell className="px-3 text-slate-600">{account.email || "—"}</TableCell>
                        <TableCell className="px-3 text-center">
                          <Badge variant={account.is_owner_admin ? "default" : "neutral"}>
                            <Shield className="h-3 w-3" />
                            {account.role_label}
                          </Badge>
                        </TableCell>
                        <TableCell className="px-3 text-center">
                          {account.is_owner_admin ? (
                            <Badge variant="default">All Access</Badge>
                          ) : account.role === "office_worker" ? (
                            <div className="inline-flex items-center gap-1 whitespace-nowrap">
                              {idAccess ? <Badge variant="info">ID Card</Badge> : null}
                              {lanyardAccess ? <Badge variant="warning">Lanyard</Badge> : null}
                              {dispatchAccess ? <Badge variant="success">Dispatch</Badge> : null}
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </TableCell>
                        <TableCell className="px-3 text-center">
                          <Badge dot variant={account.is_active ? "success" : "destructive"}>
                            {account.is_active ? "Active" : "Inactive"}
                          </Badge>
                        </TableCell>
                        <TableCell className="px-3 text-xs text-slate-500 whitespace-nowrap">
                          {formatDateTimeIST(account.last_login)}
                        </TableCell>
                        <TableCell className="px-3 text-center">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-[26px] px-2 text-[11px]"
                            onClick={() => openEditDrawer(account)}
                            data-testid={`edit-user-${account.username}`}
                          >
                            <Pencil className="h-3 w-3" />
                            Edit
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}

      <Drawer
        open={isDrawerOpen}
        onOpenChange={(next) => {
          setIsDrawerOpen(next);
          if (!next) resetForm();
        }}
        title={editingUser ? `Edit User — ${editingUser.full_name}` : "Add New User"}
        size="md"
      >
        <form onSubmit={handleSubmit} className="space-y-3.5" noValidate>
          {formError ? (
            <div
              className="rounded-[3px] border border-red-600 bg-red-50 px-3 py-2 text-xs font-medium normal-case text-red-800"
              role="alert"
            >
              {formError}
            </div>
          ) : null}

          <FormField id="new-user-fullname" label="Full Name" required>
            <Input
              id="new-user-fullname"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="e.g. Rajesh Kumar"
              autoFocus
            />
          </FormField>

          {!editingUser ? (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <FormField id="new-user-username" label="Username" required>
                  <Input
                    id="new-user-username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="e.g. rajesh"
                  />
                </FormField>
                <FormField id="new-user-password" label="Password" required>
                  <Input
                    id="new-user-password"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimum 8 characters"
                  />
                </FormField>
              </div>
            </>
          ) : null}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField id="new-user-email" label="Email (Optional)">
              <Input
                id="new-user-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="e.g. rajesh@adarshidcards.local"
              />
            </FormField>

            <FormField id="new-user-role" label="Role" required>
              <Select
                id="new-user-role"
                value={role}
                onChange={(e) => setRole(e.target.value as UserRole)}
              >
                <option value="owner_admin">Admin</option>
                <option value="office_worker">Manager</option>
                <option value="labour">Labour</option>
              </Select>
            </FormField>
          </div>

          {role === "office_worker" ? (
            <div className="space-y-2.5" data-testid="manager-permissions-panel">
              {/* Pro Panel-style Dark Header with Master Toggle */}
              <div className="flex h-[38px] items-center justify-between rounded-[3px] bg-[#111827] px-3 text-white">
                <span className="inline-flex items-center gap-2 text-[12px] font-medium uppercase tracking-[0.04em]">
                  <ShieldCheck className="h-4 w-4 text-white" />
                  User Permission
                </span>
                <PanelToggle
                  id="perm-master-toggle"
                  checked={allChecked}
                  onChange={(next) => setCategoryValues(ALL_PERM_KEYS, next)}
                  ariaLabel="Toggle all Manager permissions"
                />
              </div>

              {PERMISSION_CATEGORIES.map((category) => {
                const Icon = category.icon;
                const keys = category.items.map((i) => i.key);
                const catAllChecked = keys.every((k) => perms[k]);
                return (
                  <div
                    key={category.id}
                    className="overflow-hidden rounded-[3px] border border-[#CBD5E1] bg-white"
                  >
                    <div className="flex h-[34px] items-center justify-between border-b border-[#CBD5E1] bg-[#f8fafc] px-3">
                      <span className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.04em] text-slate-800">
                        <Icon className="h-3.5 w-3.5 text-slate-600" />
                        {category.title}
                      </span>
                      <PanelToggle
                        checked={catAllChecked}
                        onChange={(next) => setCategoryValues(keys, next)}
                        ariaLabel={`Toggle all ${category.title}`}
                      />
                    </div>
                    <div className="grid grid-cols-1 gap-2 p-2.5 sm:grid-cols-2">
                      {category.items.map((item) => (
                        <div
                          key={item.key}
                          className="flex items-center gap-2.5 rounded-[3px] border border-[#e2e8f0] bg-white px-2.5 py-2"
                        >
                          <PanelToggle
                            id={`perm-${item.key}`}
                            checked={perms[item.key]}
                            onChange={(next) => setPermValue(item.key, next)}
                            ariaLabel={item.label}
                          />
                          <label
                            htmlFor={`perm-${item.key}`}
                            className="cursor-pointer select-none text-[12px] font-semibold normal-case text-slate-800"
                          >
                            {item.label}
                          </label>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : role === "owner_admin" ? (
            <div className="rounded-[3px] border border-[#2563eb] bg-[#eff6ff] px-3 py-2 text-[11px] font-semibold normal-case text-[#1e3a8a]">
              Admin accounts automatically have full access to all products, workflow steps, dispatch, and modules.
            </div>
          ) : null}

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => setIsDrawerOpen(false)}
              disabled={isSaving}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={isSaving} data-testid="submit-add-user-btn">
              {isSaving ? "Saving..." : editingUser ? "Save Changes" : "Save User"}
            </Button>
          </div>
        </form>
      </Drawer>
    </div>
  );
}
