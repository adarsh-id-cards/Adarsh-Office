import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  CheckCircle2,
  Clock,
  Database,
  KeyRound,
  Server,
  ShieldCheck,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { systemService } from "@/services/systemService";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { ChangePasswordDialog } from "@/components/forms/ChangePasswordDialog";
import { formatDateTimeIST } from "@/lib/utils";

export function SettingsPage(): React.ReactElement {
  const { user } = useAuth();
  const [isPasswordDialogOpen, setIsPasswordDialogOpen] = React.useState(false);

  const {
    data: health,
    isLoading: isHealthLoading,
    isError: isHealthError,
  } = useQuery({
    queryKey: ["system", "health"],
    queryFn: () => systemService.getHealth(),
    refetchInterval: 60_000,
  });

  return (
    <div className="mx-auto max-w-4xl space-y-3.5">
      {/* Signed-In Account */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2 py-3">
          <CardTitle className="text-sm">Signed-In Account</CardTitle>
          <Button size="sm" variant="outline" onClick={() => setIsPasswordDialogOpen(true)}>
            <KeyRound className="h-3.5 w-3.5" />
            Change Password
          </Button>
        </CardHeader>
        <CardContent className="grid gap-3 text-xs sm:grid-cols-2">
          <div className="flex justify-between rounded-[4px] bg-slate-50/80 px-3 py-2">
            <span className="text-slate-500">Full Name</span>
            <span className="font-semibold text-slate-900">{user?.full_name}</span>
          </div>
          <div className="flex justify-between rounded-[4px] bg-slate-50/80 px-3 py-2">
            <span className="text-slate-500">Username</span>
            <span className="font-mono text-slate-800">{user?.username}</span>
          </div>
          <div className="flex justify-between rounded-[4px] bg-slate-50/80 px-3 py-2">
            <span className="text-slate-500">Email</span>
            <span className="text-slate-800">{user?.email || "—"}</span>
          </div>
          <div className="flex items-center justify-between rounded-[4px] bg-slate-50/80 px-3 py-2">
            <span className="text-slate-500">Role</span>
            <Badge variant={user?.is_owner_admin ? "default" : "neutral"}>
              <ShieldCheck className="h-3 w-3" />
              {user?.role_label}
            </Badge>
          </div>
        </CardContent>
      </Card>

      {/* Live System & Database Health */}
      <Card>
        <CardHeader className="flex flex-col justify-between gap-2 py-3 sm:flex-row sm:items-center">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Activity className="h-4 w-4 text-blue-700" />
            System &amp; Database Health
          </CardTitle>
          {isHealthLoading ? (
            <Spinner label="Checking health..." />
          ) : isHealthError || !health ? (
            <Badge variant="destructive">API Unreachable</Badge>
          ) : (
            <Badge variant={health.status === "healthy" ? "success" : "warning"}>
              <CheckCircle2 className="h-3 w-3" />
              System {health.status === "healthy" ? "Healthy" : "Degraded"}
            </Badge>
          )}
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="flex items-center justify-between rounded-[4px] bg-slate-50/80 px-3.5 py-2.5">
              <div className="flex items-center gap-2">
                <Server className="h-4 w-4 text-slate-400" />
                <span className="text-xs font-medium text-slate-800">API Service</span>
              </div>
              <Badge dot variant={health?.checks.application === "up" ? "success" : "neutral"}>
                {health?.checks.application || "checking"}
              </Badge>
            </div>

            <div className="flex items-center justify-between rounded-[4px] bg-slate-50/80 px-3.5 py-2.5">
              <div className="flex items-center gap-2">
                <Database className="h-4 w-4 text-slate-400" />
                <span className="text-xs font-medium text-slate-800">Database</span>
              </div>
              <Badge
                dot
                variant={
                  health?.checks.database === "connected"
                    ? "success"
                    : !health
                      ? "neutral"
                      : "destructive"
                }
              >
                {health?.checks.database || "checking"}
              </Badge>
            </div>

            <div className="flex items-center justify-between rounded-[4px] bg-slate-50/80 px-3.5 py-2.5">
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-slate-400" />
                <span className="text-xs font-medium text-slate-800">
                  {health ? formatDateTimeIST(health.timestamp) : "Pending..."}
                </span>
              </div>
              <Badge variant="neutral">{health?.timezone || "Asia/Kolkata"}</Badge>
            </div>
          </div>
        </CardContent>
      </Card>

      <ChangePasswordDialog
        open={isPasswordDialogOpen}
        onOpenChange={setIsPasswordDialogOpen}
      />
    </div>
  );
}
