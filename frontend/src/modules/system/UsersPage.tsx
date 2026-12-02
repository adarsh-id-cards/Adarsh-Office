import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Shield } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { authService } from "@/services/authService";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/shared/PageHeader";
import { Pagination } from "@/components/ui/pagination";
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

export function UsersPage(): React.ReactElement {
  const { user } = useAuth();
  const isOwnerAdmin = Boolean(user?.is_owner_admin);
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(20);

  const { data, isLoading, isError } = useQuery({
    queryKey: ["auth", "users", page, pageSize],
    queryFn: () => authService.listUsers({ page, page_size: pageSize }),
    enabled: isOwnerAdmin,
  });

  React.useEffect(() => {
    if (!data || data.count === 0) return;
    const maxPage = Math.max(1, Math.ceil(data.count / pageSize));
    if (page > maxPage) {
      setPage(maxPage);
    }
  }, [data, page, pageSize]);

  return (
    <div className="flex flex-col space-y-5 lg:h-[calc(100dvh-6.5rem-2px)] lg:overflow-hidden">
      <PageHeader
        title="Internal Users & Roles"
        description="Owner / Admin and Office Worker accounts."
      />

      {!isOwnerAdmin ? (
        <Card>
          <CardHeader>
            <CardTitle>Owner / Admin Access Required</CardTitle>
            <CardDescription>
              Your account is signed in with the <strong>{user?.role_label}</strong> role. Viewing
              the full internal staff directory is restricted to Owner / Admin accounts.
            </CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <Card className="flex flex-col overflow-hidden lg:min-h-0 lg:flex-1">
          <CardHeader className="shrink-0 px-5 py-3.5">
            <CardTitle>Registered Internal Accounts</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col p-0 lg:min-h-0 lg:flex-1">
            {isLoading ? (
              <div className="py-10 text-center">
                <Spinner label="Loading user accounts..." />
              </div>
            ) : isError || !data ? (
              <p className="p-5 text-xs text-red-600">Unable to load user directory.</p>
            ) : (
              <>
                <Table
                  embedded
                  stickyHeader
                  wrapperClassName="lg:min-h-0 lg:flex-1 overflow-y-auto"
                >
                  <TableHeader>
                    <TableRow>
                      <TableHead className="px-5">Full Name</TableHead>
                      <TableHead className="px-3">Username</TableHead>
                      <TableHead className="px-3">Email</TableHead>
                      <TableHead className="px-3">Role</TableHead>
                      <TableHead className="px-3">Status</TableHead>
                      <TableHead className="px-5">Last Sign In (IST)</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.results.map((account) => (
                      <TableRow key={account.id}>
                        <TableCell className="px-5 font-medium text-slate-900">
                          {account.full_name}
                        </TableCell>
                        <TableCell className="px-3 text-slate-600">{account.username}</TableCell>
                        <TableCell className="px-3 text-slate-600">{account.email}</TableCell>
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
                        <TableCell className="px-5 text-xs text-slate-500">
                          {formatDateTimeIST(account.last_login)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                {data.count > 0 ? (
                  <Pagination
                    page={page}
                    pageSize={pageSize}
                    totalCount={data.count}
                    onPageChange={setPage}
                    onPageSizeChange={(newSize) => {
                      setPageSize(newSize);
                      setPage(1);
                    }}
                  />
                ) : null}
              </>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
