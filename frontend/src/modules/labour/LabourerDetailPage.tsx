import * as React from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  Clock,
  Edit3,
  HardHat,
  Layers,
  PackagePlus,
  Phone,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { GiveMaterialDrawer, type MaterialPrefill } from "@/modules/labour/GiveMaterialDrawer";
import { labourService } from "@/services/labourService";
import { productionService } from "@/services/productionService";
import { ApiClientError } from "@/services/apiClient";
import { useUiShellStore } from "@/hooks/useToastStore";
import { cn, formatDateTimeIST, formatElapsedDuration } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Drawer } from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { FormField } from "@/components/forms/FormField";
import { ConfirmDeleteDialog } from "@/components/shared/ConfirmDeleteDialog";
import type { LabourMakingAssignmentRecord, LabourMaterialTransactionRecord } from "@/types/labour";

function getAssignmentStage(a: LabourMakingAssignmentRecord): {
  label: string;
  variant: "default" | "success" | "warning" | "neutral";
} {
  if (a.making_status === "completed") {
    if (a.dispatched_quantity >= a.ordered_quantity) {
      return { label: "Done & Dispatched", variant: "success" };
    }
    return { label: "Fitting Done", variant: "success" };
  }
  if (a.printing_status !== "completed") {
    return {
      label: a.printing_status === "not_started" ? "In Queue (Print)" : "In Printing",
      variant: "warning",
    };
  }
  return { label: "At Fitting", variant: "default" };
}

export function LabourerDetailPage(): React.ReactElement {
  const { labourerId } = useParams<{ labourerId: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const addToast = useUiShellStore((s) => s.addToast);

  const [activeTab, setActiveTab] = React.useState<"orders" | "materials">("orders");
  const [jobFilter, setJobFilter] = React.useState<"all" | "active" | "completed">("all");
  const [isEditOpen, setIsEditOpen] = React.useState(false);
  const [materialDrawerOpen, setMaterialDrawerOpen] = React.useState(false);
  const [materialPrefill, setMaterialPrefill] = React.useState<MaterialPrefill | undefined>();
  const [name, setName] = React.useState("");
  const [contactNumber, setContactNumber] = React.useState("");
  const [formError, setFormError] = React.useState<string | null>(null);
  const [deletingMaterialTx, setDeletingMaterialTx] =
    React.useState<LabourMaterialTransactionRecord | null>(null);
  const [deleteMaterialError, setDeleteMaterialError] = React.useState<string | null>(null);

  const { data: labourer, isLoading, isError } = useQuery({
    queryKey: ["labourers", "detail", labourerId],
    queryFn: () => labourService.getLabourer(labourerId!),
    enabled: Boolean(labourerId),
  });

  const { data: jobsData, isLoading: isJobsLoading } = useQuery({
    queryKey: ["labourers", "jobs", labourerId, jobFilter],
    queryFn: () => labourService.getLabourerJobs(labourerId!, { status: jobFilter }),
    enabled: Boolean(labourerId),
  });

  const { data: materialsLedger, isLoading: isMaterialsLoading } = useQuery({
    queryKey: ["labourers", "materials", labourerId],
    queryFn: () => labourService.getLabourerMaterials(labourerId!),
    enabled: Boolean(labourerId),
  });

  const deleteMaterialTxMutation = useMutation({
    mutationFn: (txId: string) => labourService.deleteLabourerMaterial(labourerId!, txId),
    onSuccess: () => {
      setDeletingMaterialTx(null);
      setDeleteMaterialError(null);
      void queryClient.invalidateQueries({ queryKey: ["labourers"] });
      void queryClient.invalidateQueries({ queryKey: ["labour"] });
      addToast({ title: "Material Entry Removed", variant: "success" });
    },
    onError: (err) => {
      setDeleteMaterialError(
        err instanceof ApiClientError ? err.message : "Error removing entry.",
      );
    },
  });

  const updateMutation = useMutation({
    mutationFn: (payload: { name?: string; contact_number?: string }) =>
      labourService.updateLabourer(labourerId!, payload),
    onSuccess: () => {
      setIsEditOpen(false);
      setFormError(null);
      void queryClient.invalidateQueries({ queryKey: ["labourers"] });
      addToast({ title: "Labourer Updated", variant: "success" });
    },
    onError: (err) => {
      setFormError(err instanceof ApiClientError ? err.message : "Failed to update labourer.");
    },
  });

  const toggleJobDoneMutation = useMutation({
    mutationFn: async ({
      assignment,
      done,
    }: {
      assignment: LabourMakingAssignmentRecord;
      done: boolean;
    }) =>
      productionService.updateMakingAssignmentStatus(
        assignment.assignment_id,
        done ? "completed" : "in_progress",
      ),
    onSuccess: (_res, vars) => {
      void queryClient.invalidateQueries({ queryKey: ["labourers"] });
      void queryClient.invalidateQueries({ queryKey: ["labour"] });
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
      void queryClient.invalidateQueries({ queryKey: ["production"] });
      addToast({
        title: vars.done ? "Marked Making Done" : "Marked Making In Progress",
        variant: "success",
      });
    },
    onError: (err) => {
      addToast({
        title: "Could Not Update Status",
        description: err instanceof Error ? err.message : "Error updating making status.",
        variant: "error",
      });
    },
  });

  if (isLoading) {
    return (
      <div className="py-16 text-center">
        <Spinner label="Loading labourer..." />
      </div>
    );
  }

  if (isError || !labourer) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Labourer Not Found</CardTitle>
          <CardDescription>The requested labourer could not be loaded.</CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="outline" size="sm" onClick={() => navigate("/labour")}>
            <ArrowLeft className="h-3.5 w-3.5" />
            Return to Labour
          </Button>
        </CardContent>
      </Card>
    );
  }

  const jobs = jobsData?.results || [];
  const materialBalances = materialsLedger?.balances || labourer.material_balances || [];
  const materialTransactions = materialsLedger?.transactions || [];

  const openGiveMaterial = (prefill?: MaterialPrefill) => {
    setMaterialPrefill(prefill);
    setMaterialDrawerOpen(true);
  };

  return (
    <div className="flex flex-col space-y-3 lg:h-[calc(100dvh-4.25rem)] lg:overflow-hidden">
      <div className="flex shrink-0 flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div>
          <Link
            to="/labour"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Labour
          </Link>
          <div className="mt-1.5 flex flex-wrap items-center gap-2.5">
            <HardHat className="h-6 w-6 text-amber-600" />
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
              {labourer.name}
            </h1>
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-500">
            {labourer.contact_number ? (
              <span className="inline-flex items-center gap-1 text-slate-700">
                <Phone className="h-3.5 w-3.5 text-slate-400" />
                {labourer.contact_number}
              </span>
            ) : null}
            {labourer.notes ? <span>{labourer.notes}</span> : null}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            onClick={() => openGiveMaterial({ transactionType: "given" })}
            data-testid="open-give-material-drawer-btn"
          >
            <PackagePlus className="h-3.5 w-3.5" />
            Give / Record Material
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setName(labourer.name);
              setContactNumber(labourer.contact_number || "");
              setFormError(null);
              setIsEditOpen(true);
            }}
          >
            <Edit3 className="h-3.5 w-3.5" />
            Edit Details
          </Button>
        </div>
      </div>

      {/* Live Raw Material Balance Summary Bar (Has vs Still To Give) */}
      {materialBalances.length > 0 ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
            <Layers className="h-3.5 w-3.5 text-amber-700" />
            Raw Materials:
          </span>
          {materialBalances
            .filter(
              (b) =>
                !b.name.trim().toLowerCase().startsWith("printed lanyards") &&
                (b.required_quantity > 0 || b.on_hand_quantity > 0),
            )
            .map((b) =>
            b.more_to_give_quantity > 0 ? (
              <button
                key={b.key}
                type="button"
                onClick={() =>
                  openGiveMaterial({
                    materialName: b.name,
                    unit: b.unit,
                    quantity: b.more_to_give_quantity,
                    transactionType: "given",
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 font-medium text-amber-950 tabular-nums transition hover:border-amber-500 hover:bg-amber-100"
              >
                <span>{b.name}:</span>
                <span className="text-slate-700">
                  Has {b.on_hand_quantity.toLocaleString("en-IN")}
                </span>
                <span className="font-bold text-amber-900">
                  · Give +{b.more_to_give_quantity.toLocaleString("en-IN")} {b.unit}
                </span>
              </button>
            ) : (
              <span
                key={b.key}
                className="inline-flex items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50/80 px-2.5 py-1 font-medium text-emerald-900 tabular-nums"
              >
                <span>{b.name}:</span>
                <strong className="text-emerald-800">
                  Has {b.on_hand_quantity.toLocaleString("en-IN")} {b.unit}
                </strong>
                {b.required_quantity > 0 ? (
                  <span className="text-[11px] text-emerald-700">
                    (covers {b.required_quantity.toLocaleString("en-IN")})
                  </span>
                ) : (
                  <span className="text-[11px] text-emerald-700">(on hand)</span>
                )}
              </span>
            ),
          )}
        </div>
      ) : null}

      {/* Main Card: Switch between Assigned Orders and Raw Material Stock & Log */}
      <Card className="flex flex-col overflow-hidden lg:min-h-0 lg:flex-1">
        <CardHeader className="shrink-0 border-b border-slate-100 pb-3">
          <div className="flex flex-col justify-between gap-2.5 sm:flex-row sm:items-center">
            <div className="inline-flex h-9 items-center rounded-[4px] border border-slate-200 bg-slate-100 p-0.5">
              <button
                type="button"
                onClick={() => setActiveTab("orders")}
                className={cn(
                  "inline-flex h-full items-center rounded-[3px] px-3 text-xs font-semibold transition-colors",
                  activeTab === "orders"
                    ? "bg-white text-slate-900 shadow-sm"
                    : "text-slate-600 hover:text-slate-900",
                )}
                data-testid="labourer-tab-orders"
              >
                Assigned Orders ({jobs.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("materials")}
                className={cn(
                  "inline-flex h-full items-center rounded-[3px] px-3 text-xs font-semibold transition-colors",
                  activeTab === "materials"
                    ? "bg-white text-slate-900 shadow-sm"
                    : "text-slate-600 hover:text-slate-900",
                )}
                data-testid="labourer-tab-materials"
              >
                Raw Material Stock &amp; Log ({materialBalances.length})
              </button>
            </div>

            {activeTab === "orders" ? (
              <div className="inline-flex h-9 items-center rounded-[4px] border border-slate-200 bg-slate-100 p-0.5">
                {(
                  [
                    { key: "all", label: "All" },
                    { key: "active", label: "Active" },
                    { key: "completed", label: "Done" },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => setJobFilter(f.key)}
                    className={cn(
                      "inline-flex h-full items-center rounded-[3px] px-3 text-xs font-medium transition-colors",
                      jobFilter === f.key
                        ? "bg-white text-slate-900 shadow-sm"
                        : "text-slate-600 hover:text-slate-900",
                    )}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            ) : (
              <Button
                size="sm"
                variant="outline"
                onClick={() => openGiveMaterial({ transactionType: "given" })}
                className="h-8 text-xs"
              >
                <PackagePlus className="h-3.5 w-3.5" />
                Give / Adjust Material
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="flex flex-col p-0 lg:min-h-0 lg:flex-1">
          {activeTab === "orders" ? (
            isJobsLoading ? (
              <div className="py-10 text-center">
                <Spinner label="Loading assigned orders..." />
              </div>
            ) : jobs.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-500">
                No orders assigned to {labourer.name} yet. Assign them from any order&apos;s{" "}
                <strong>2. Making</strong> column.
              </div>
            ) : (
              <Table
                embedded
                stickyHeader
                wrapperClassName="lg:min-h-0 lg:flex-1 overflow-y-auto"
              >
              <TableHeader>
                <TableRow>
                  <TableHead className="px-4">Order &amp; Client</TableHead>
                  <TableHead className="px-3">Item &amp; Specs</TableHead>
                  <TableHead className="px-3">Materials Required</TableHead>
                  <TableHead className="px-3">Stage</TableHead>
                  <TableHead className="px-3">Time With Labour</TableHead>
                  <TableHead className="px-4 text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {jobs.map((a) => {
                  const isDone = a.making_status === "completed";
                  const isPrinted = a.printing_status === "completed";
                  const stage = getAssignmentStage(a);
                  const startIso = a.making_assigned_at || a.updated_at;
                  const elapsed = formatElapsedDuration(
                    startIso,
                    isDone ? a.making_completed_at : null,
                  );
                  const materials = a.required_materials || [];
                  const isSplit = a.assigned_quantity < a.ordered_quantity;

                  return (
                    <TableRow key={a.assignment_id}>
                      <TableCell className="px-4 align-top">
                        <Link
                          to={`/orders?search=${encodeURIComponent(a.order_number)}`}
                          className="font-mono text-xs font-semibold text-blue-700 hover:underline"
                        >
                          {a.order_number}
                        </Link>
                        <p className="max-w-[13rem] whitespace-normal break-words text-xs leading-snug text-slate-600">
                          {a.client_name}
                        </p>
                      </TableCell>
                      <TableCell className="px-3 align-top">
                        <p className="text-xs font-semibold text-slate-900">
                          {a.item_name}{" "}
                          <span className="font-normal text-slate-500 tabular-nums">
                            (
                            {isSplit
                              ? `${a.assigned_quantity.toLocaleString("en-IN")} / ${a.ordered_quantity.toLocaleString("en-IN")} pcs`
                              : `${a.assigned_quantity.toLocaleString("en-IN")} pcs`}
                            )
                          </span>
                        </p>
                        <p className="text-[11px] text-slate-500">{a.spec_summary}</p>
                      </TableCell>
                      <TableCell className="px-3 align-top">
                        {materials.length === 0 ? (
                          <span className="text-xs text-slate-400">—</span>
                        ) : (
                          <div className="flex flex-wrap gap-1">
                            {materials.map((m) => (
                              <span
                                key={m.key}
                                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] text-slate-700 tabular-nums"
                              >
                                <strong className="text-slate-900">
                                  {m.quantity.toLocaleString("en-IN")}
                                </strong>{" "}
                                {m.name}
                              </span>
                            ))}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="px-3 align-top">
                        <Badge variant={stage.variant}>{stage.label}</Badge>
                      </TableCell>
                      <TableCell className="px-3 align-top text-xs tabular-nums">
                        <div className="inline-flex items-center gap-1 font-semibold text-slate-800">
                          <Clock className="h-3 w-3 text-slate-400" />
                          <span>{isDone ? `Took ${elapsed}` : `${elapsed} ongoing`}</span>
                        </div>
                        <p className="text-[11px] text-slate-400">
                          Given: {formatDateTimeIST(startIso)}
                        </p>
                        {isDone && a.making_completed_at ? (
                          <p className="text-[11px] text-emerald-700">
                            Done: {formatDateTimeIST(a.making_completed_at)}
                          </p>
                        ) : null}
                      </TableCell>
                      <TableCell className="px-4 align-top text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {isDone ? (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 gap-1 px-2 text-xs"
                              disabled={
                                toggleJobDoneMutation.isPending || a.dispatched_quantity > 0
                              }
                              onClick={() =>
                                toggleJobDoneMutation.mutate({ assignment: a, done: false })
                              }
                            >
                              <RotateCcw className="h-3 w-3" />
                              <span>Undo</span>
                            </Button>
                          ) : (
                            <Button
                              size="sm"
                              className="h-7 gap-1 px-2.5 text-xs"
                              disabled={toggleJobDoneMutation.isPending || !isPrinted}
                              title={!isPrinted ? "Finish printing first" : "Mark Fitting Received"}
                              onClick={() =>
                                toggleJobDoneMutation.mutate({ assignment: a, done: true })
                              }
                            >
                              <Check className="h-3 w-3" />
                              <span>Mark Received</span>
                            </Button>
                          )}
                          <Link
                            to={`/orders?search=${encodeURIComponent(a.order_number)}`}
                            className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-slate-200 px-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <span>Order</span>
                            <ArrowRight className="h-3 w-3" />
                          </Link>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            )
          ) : isMaterialsLoading ? (
            <div className="py-10 text-center">
              <Spinner label="Loading raw material stock and records..." />
            </div>
          ) : (
            <div className="divide-y divide-slate-200 overflow-y-auto lg:min-h-0 lg:flex-1">
              {/* Stock & Requirements Balance Table */}
              <div>
                <div className="bg-slate-50/70 px-4 py-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Material Balance (What {labourer.name} Has vs Needs)
                </div>
                {materialBalances.length === 0 ? (
                  <div className="px-4 py-8 text-center text-xs text-slate-500">
                    No raw material balances yet. Click <strong>Give / Record Material</strong> to log materials given to {labourer.name}.
                  </div>
                ) : (
                  <Table embedded>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="px-4">Raw Material</TableHead>
                        <TableHead className="px-3 text-right">Has (With Labour)</TableHead>
                        <TableHead className="px-3 text-right">Needed (Active Orders)</TableHead>
                        <TableHead className="px-3 text-right">Still To Give</TableHead>
                        <TableHead className="px-4 text-right">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {materialBalances
            .filter(
              (b) =>
                !b.name.trim().toLowerCase().startsWith("printed lanyards") &&
                (b.required_quantity > 0 || b.on_hand_quantity > 0),
            )
            .map((b) => (
                        <TableRow key={b.key}>
                          <TableCell className="px-4">
                            <span className="font-medium text-slate-900">{b.name}</span>
                            {b.is_custom ? (
                              <Badge variant="neutral" className="ml-2 text-[10px]">
                                Custom
                              </Badge>
                            ) : null}
                            <p className="text-[11px] text-slate-400 tabular-nums">
                              Total Given: {b.total_given_quantity.toLocaleString("en-IN")} {b.unit}
                              {b.total_used_quantity > 0
                                ? ` · Used: ${b.total_used_quantity.toLocaleString("en-IN")}`
                                : ""}
                              {b.total_returned_quantity > 0
                                ? ` · Returned: ${b.total_returned_quantity.toLocaleString("en-IN")}`
                                : ""}
                            </p>
                          </TableCell>
                          <TableCell className="px-3 text-right font-semibold text-slate-900 tabular-nums">
                            {b.on_hand_quantity.toLocaleString("en-IN")} {b.unit}
                          </TableCell>
                          <TableCell className="px-3 text-right text-slate-700 tabular-nums">
                            {b.required_quantity > 0
                              ? `${b.required_quantity.toLocaleString("en-IN")} ${b.unit}`
                              : "—"}
                          </TableCell>
                          <TableCell className="px-3 text-right tabular-nums">
                            {b.more_to_give_quantity > 0 ? (
                              <Badge variant="warning">
                                +{b.more_to_give_quantity.toLocaleString("en-IN")} {b.unit}
                              </Badge>
                            ) : b.extra_on_hand_quantity > 0 ? (
                              <Badge variant="success">
                                Covered (+{b.extra_on_hand_quantity.toLocaleString("en-IN")} extra)
                              </Badge>
                            ) : (
                              <Badge variant="success">Covered</Badge>
                            )}
                          </TableCell>
                          <TableCell className="px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <Button
                                size="sm"
                                variant={b.more_to_give_quantity > 0 ? "default" : "outline"}
                                className="h-7 px-2.5 text-xs"
                                onClick={() =>
                                  openGiveMaterial({
                                    materialName: b.name,
                                    unit: b.unit,
                                    quantity:
                                      b.more_to_give_quantity > 0 ? b.more_to_give_quantity : undefined,
                                    transactionType: "given",
                                  })
                                }
                              >
                                {b.more_to_give_quantity > 0
                                  ? `+ Give ${b.more_to_give_quantity.toLocaleString("en-IN")}`
                                  : "+ Give"}
                              </Button>
                              {b.on_hand_quantity > 0 ? (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-7 px-2 text-xs"
                                  onClick={() =>
                                    openGiveMaterial({
                                      materialName: b.name,
                                      unit: b.unit,
                                      quantity: b.on_hand_quantity,
                                      transactionType: "returned",
                                    })
                                  }
                                >
                                  − Return
                                </Button>
                              ) : null}
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </div>

              {/* Material Transaction History */}
              <div>
                <div className="bg-slate-50/70 px-4 py-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Material Given &amp; Usage Log ({materialTransactions.length})
                </div>
                {materialTransactions.length === 0 ? (
                  <div className="px-4 py-8 text-center text-xs text-slate-500">
                    No material handover records yet.
                  </div>
                ) : (
                  <Table embedded>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="px-4">Date &amp; Time</TableHead>
                        <TableHead className="px-3">Type</TableHead>
                        <TableHead className="px-3">Material</TableHead>
                        <TableHead className="px-3 text-right">Quantity</TableHead>
                        <TableHead className="px-3">Notes / Order</TableHead>
                        <TableHead className="px-4 text-right">Action</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {materialTransactions.map((tx) => (
                        <TableRow key={tx.id}>
                          <TableCell className="px-4 text-xs text-slate-600 whitespace-nowrap">
                            {formatDateTimeIST(tx.recorded_at)}
                            {tx.created_by_username ? (
                              <span className="block text-[11px] text-slate-400">
                                by {tx.created_by_username}
                              </span>
                            ) : null}
                          </TableCell>
                          <TableCell className="px-3 whitespace-nowrap">
                            <Badge
                              variant={
                                tx.transaction_type === "given"
                                  ? "default"
                                  : tx.transaction_type === "returned"
                                    ? "neutral"
                                    : "success"
                              }
                            >
                              {tx.transaction_type_label}
                            </Badge>
                          </TableCell>
                          <TableCell className="px-3 font-medium text-slate-900">
                            {tx.material_name}
                          </TableCell>
                          <TableCell className="px-3 text-right font-semibold tabular-nums whitespace-nowrap">
                            <span
                              className={
                                tx.transaction_type === "given"
                                  ? "text-blue-700"
                                  : "text-slate-700"
                              }
                            >
                              {tx.transaction_type === "given" ? "+" : "−"}
                              {tx.quantity.toLocaleString("en-IN")} {tx.unit}
                            </span>
                          </TableCell>
                          <TableCell className="px-3 text-xs text-slate-600">
                            {tx.order_number ? (
                              <span className="font-mono font-semibold text-blue-700">
                                {tx.order_number}
                                {tx.item_name ? ` · ${tx.item_name}` : ""}
                              </span>
                            ) : null}
                            {tx.notes ? (
                              <span className={tx.order_number ? "block text-slate-500" : ""}>
                                {tx.notes}
                              </span>
                            ) : !tx.order_number ? (
                              "—"
                            ) : null}
                          </TableCell>
                          <TableCell className="px-4 text-right">
                            {tx.transaction_type !== "used" ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setDeleteMaterialError(null);
                                  setDeletingMaterialTx(tx);
                                }}
                                disabled={deleteMaterialTxMutation.isPending}
                                title="Delete record"
                                aria-label={`Delete material entry ${tx.material_name}`}
                                data-testid={`delete-material-tx-btn-${tx.id}`}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-red-50 hover:text-red-600"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            ) : null}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <GiveMaterialDrawer
        open={materialDrawerOpen}
        onOpenChange={setMaterialDrawerOpen}
        labourer={labourer}
        prefill={materialPrefill}
      />

      {/* Confirm Delete Material Entry Modal */}
      <ConfirmDeleteDialog
        open={Boolean(deletingMaterialTx)}
        onOpenChange={(open) => {
          if (!open) {
            setDeletingMaterialTx(null);
            setDeleteMaterialError(null);
          }
        }}
        title="Delete Material Entry"
        description="Are you sure you want to delete this raw material ledger record? This will adjust the labourer's current material balance."
        details={
          deletingMaterialTx
            ? [
                { label: "Labourer", value: labourer.name },
                { label: "Material", value: deletingMaterialTx.material_name },
                {
                  label: "Entry Type",
                  value: deletingMaterialTx.transaction_type_label,
                },
                {
                  label: "Quantity",
                  value: `${deletingMaterialTx.quantity.toLocaleString("en-IN")} ${deletingMaterialTx.unit}`,
                },
                {
                  label: "Recorded",
                  value: formatDateTimeIST(deletingMaterialTx.recorded_at),
                },
                ...(deletingMaterialTx.order_number
                  ? [{ label: "Order", value: deletingMaterialTx.order_number }]
                  : []),
              ]
            : undefined
        }
        confirmLabel="Delete Entry"
        pendingLabel="Deleting..."
        isPending={deleteMaterialTxMutation.isPending}
        errorMessage={deleteMaterialError}
        onConfirm={() => {
          if (deletingMaterialTx) {
            setDeleteMaterialError(null);
            deleteMaterialTxMutation.mutate(deletingMaterialTx.id);
          }
        }}
        testId="delete-material-tx-confirm-dialog"
      />

      {/* Edit Drawer */}
      <Drawer open={isEditOpen} onOpenChange={setIsEditOpen} title={`Edit ${labourer.name}`} size="sm">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setFormError(null);
            updateMutation.mutate({
              name: name.trim(),
              contact_number: contactNumber.trim(),
            });
          }}
          className="space-y-4"
        >
          {formError ? (
            <div className="flex items-start gap-2 rounded-[4px] border border-red-200 bg-red-50 p-2.5 text-[13px] text-red-700">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{formError}</span>
            </div>
          ) : null}

          <FormField id="edit-labourer-name" label="Labourer Name" required>
            <Input
              id="edit-labourer-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </FormField>

          <FormField id="edit-labourer-contact" label="Phone Number">
            <Input
              id="edit-labourer-contact"
              value={contactNumber}
              onChange={(e) => setContactNumber(e.target.value)}
            />
          </FormField>

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-3.5">
            <Button type="button" variant="outline" onClick={() => setIsEditOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={updateMutation.isPending || !name.trim()}>
              {updateMutation.isPending ? "Saving..." : "Save Changes"}
            </Button>
          </div>
        </form>
      </Drawer>
    </div>
  );
}
