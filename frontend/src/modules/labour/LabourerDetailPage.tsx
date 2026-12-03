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
  Phone,
  RotateCcw,
} from "lucide-react";
import { labourService } from "@/services/labourService";
import { productionService } from "@/services/productionService";
import { ApiClientError } from "@/services/apiClient";
import { useUiShellStore } from "@/hooks/useToastStore";
import { cn, formatDateTimeIST, formatElapsedDuration } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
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
import type { LabourMakingAssignmentRecord } from "@/types/labour";

function getAssignmentStage(a: LabourMakingAssignmentRecord): {
  label: string;
  variant: "default" | "success" | "warning" | "neutral";
} {
  if (a.making_status === "completed") {
    if (a.dispatched_quantity >= a.ordered_quantity) {
      return { label: "Done & Dispatched", variant: "success" };
    }
    return { label: "Making Done", variant: "success" };
  }
  if (a.printing_status !== "completed") {
    return {
      label: a.printing_status === "not_started" ? "In Queue (Print)" : "In Printing",
      variant: "warning",
    };
  }
  return { label: "In Making", variant: "default" };
}

export function LabourerDetailPage(): React.ReactElement {
  const { labourerId } = useParams<{ labourerId: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const addToast = useUiShellStore((s) => s.addToast);

  const [jobFilter, setJobFilter] = React.useState<"all" | "active" | "completed">("all");
  const [isEditOpen, setIsEditOpen] = React.useState(false);
  const [name, setName] = React.useState("");
  const [contactNumber, setContactNumber] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [formError, setFormError] = React.useState<string | null>(null);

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

  const updateMutation = useMutation({
    mutationFn: (payload: { name?: string; contact_number?: string; notes?: string }) =>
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
  const activeMaterials = labourer.active_materials_summary || [];

  return (
    <div className="flex flex-col space-y-4 lg:h-[calc(100dvh-6.5rem-2px)] lg:overflow-hidden">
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

        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setName(labourer.name);
            setContactNumber(labourer.contact_number || "");
            setNotes(labourer.notes || "");
            setFormError(null);
            setIsEditOpen(true);
          }}
        >
          <Edit3 className="h-3.5 w-3.5" />
          Edit Details
        </Button>
      </div>

      {/* Materials Needed for Active Orders */}
      {activeMaterials.length > 0 ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-amber-950">
            <Layers className="h-3.5 w-3.5 text-amber-700" />
            Total Materials Needed (Active Orders):
          </span>
          {activeMaterials.map((m) => (
            <span
              key={m.key}
              className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-white px-2 py-0.5 font-medium text-slate-800 tabular-nums"
            >
              <strong className="text-amber-900">{m.quantity.toLocaleString("en-IN")}</strong>{" "}
              {m.name}
            </span>
          ))}
        </div>
      ) : null}

      {/* Assigned Orders & Time Table */}
      <Card className="flex flex-col overflow-hidden lg:min-h-0 lg:flex-1">
        <CardHeader className="shrink-0 border-b border-slate-100 pb-3">
          <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
            <div>
              <CardTitle className="text-base">Orders Assigned to {labourer.name}</CardTitle>
              <CardDescription>
                Shows each order, required materials, current stage, and elapsed time.
              </CardDescription>
            </div>
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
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
                    "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                    jobFilter === f.key
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600 hover:text-slate-900",
                  )}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col p-0 lg:min-h-0 lg:flex-1">
          {isJobsLoading ? (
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
                          to={`/orders/${a.order_id}`}
                          className="font-mono text-xs font-semibold text-blue-700 hover:underline"
                        >
                          {a.order_number}
                        </Link>
                        <p className="text-xs text-slate-600">{a.client_name}</p>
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
                              title={!isPrinted ? "Finish printing first" : "Mark Making Done"}
                              onClick={() =>
                                toggleJobDoneMutation.mutate({ assignment: a, done: true })
                              }
                            >
                              <Check className="h-3 w-3" />
                              <span>Mark Done</span>
                            </Button>
                          )}
                          <Link
                            to={`/orders/${a.order_id}`}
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
          )}
        </CardContent>
      </Card>

      {/* Edit Dialog */}
      <Dialog open={isEditOpen} onOpenChange={setIsEditOpen} title={`Edit ${labourer.name}`}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setFormError(null);
            updateMutation.mutate({
              name: name.trim(),
              contact_number: contactNumber.trim(),
              notes: notes.trim(),
            });
          }}
          className="space-y-4"
        >
          {formError ? (
            <div className="flex items-start gap-2 rounded-[8px] border border-red-200 bg-red-50 p-2.5 text-[13px] text-red-700">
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

          <FormField id="edit-labourer-notes" label="Notes">
            <Input
              id="edit-labourer-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </FormField>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setIsEditOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={updateMutation.isPending || !name.trim()}>
              {updateMutation.isPending ? "Saving..." : "Save Changes"}
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
