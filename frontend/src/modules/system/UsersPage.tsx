import * as React from "react";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, Shield } from "lucide-react";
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
import { formatDateTimeIST } from "@/lib/utils";
import type { UserRole } from "@/types/auth";

export function UsersPage(): React.ReactElement {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const addToast = useUiShellStore((state) => state.addToast);
  const isOwnerAdmin = Boolean(user?.is_owner_admin);

  const [isAddOpen, setIsAddOpen] = React.useState(false);
  const [fullName, setFullName] = React.useState("");
  const [username, setUsername] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [role, setRole] = React.useState<UserRole>("office_worker");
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
    setFullName("");
    setUsername("");
    setEmail("");
    setPassword("");
    setRole("office_worker");
    setFormError(null);
  };

  const createUserMutation = useMutation({
    mutationFn: () =>
      authService.createUser({
        full_name: fullName.trim(),
        username: username.trim(),
        email: email.trim() || undefined,
        password,
        role,
      }),
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: ["auth", "users"] });
      addToast({
        title: "User Added",
        description: `${created.full_name} (${created.role_label}) has been added.`,
        variant: "success",
      });
      setIsAddOpen(false);
      resetForm();
    },
    onError: (err) => {
      setFormError(err instanceof ApiClientError ? err.message : "Could not create user.");
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!fullName.trim()) {
      setFormError("Full name is required.");
      return;
    }
    if (!username.trim()) {
      setFormError("Username is required.");
      return;
    }
    if (password.length < 8) {
      setFormError("Password must be at least 8 characters.");
      return;
    }
    createUserMutation.mutate();
  };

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
            <Button
              size="sm"
              onClick={() => {
                resetForm();
                setIsAddOpen(true);
              }}
              data-testid="open-add-user-btn"
            >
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
                    <TableHead className="px-4">Full Name</TableHead>
                    <TableHead className="px-3">Username</TableHead>
                    <TableHead className="px-3">Email</TableHead>
                    <TableHead className="px-3">Role</TableHead>
                    <TableHead className="px-3">Status</TableHead>
                    <TableHead className="px-4">Last Sign In (IST)</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {accounts.map((account) => (
                    <TableRow key={account.id}>
                      <TableCell className="px-4 font-medium text-slate-900">
                        {account.full_name}
                      </TableCell>
                      <TableCell className="px-3 text-slate-600">{account.username}</TableCell>
                      <TableCell className="px-3 text-slate-600">{account.email || "—"}</TableCell>
                      <TableCell className="px-3">
                        <Badge variant={account.is_owner_admin ? "default" : "neutral"}>
                          <Shield className="h-3 w-3" />
                          {account.role_label}
                        </Badge>
                      </TableCell>
                      <TableCell className="px-3">
                        <Badge dot variant={account.is_active ? "success" : "destructive"}>
                          {account.is_active ? "Active" : "Inactive"}
                        </Badge>
                      </TableCell>
                      <TableCell className="px-4 text-xs text-slate-500">
                        {formatDateTimeIST(account.last_login)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}

      <Drawer
        open={isAddOpen}
        onOpenChange={(next) => {
          setIsAddOpen(next);
          if (!next) resetForm();
        }}
        title="Add New User"
        size="sm"
      >
        <form onSubmit={handleSubmit} className="space-y-3.5" noValidate>
          {formError ? (
            <div
              className="rounded-[4px] border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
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

          <FormField id="new-user-username" label="Username" required>
            <Input
              id="new-user-username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="e.g. rajesh"
            />
          </FormField>

          <FormField id="new-user-email" label="Email (Optional)">
            <Input
              id="new-user-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="e.g. rajesh@adarshidcards.local"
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

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => setIsAddOpen(false)}
              disabled={createUserMutation.isPending}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={createUserMutation.isPending}
              data-testid="submit-add-user-btn"
            >
              {createUserMutation.isPending ? "Saving..." : "Save User"}
            </Button>
          </div>
        </form>
      </Drawer>
    </div>
  );
}
