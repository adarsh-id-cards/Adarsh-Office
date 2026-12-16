import * as React from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowRight,
  Check,
  Clock,
  Edit3,
  HardHat,
  Layers,
  PackagePlus,
  Phone,
  Plus,
  Trash2,
} from "lucide-react";
import { GiveMaterialDrawer, type MaterialPrefill } from "@/modules/labour/GiveMaterialDrawer";
import { labourService } from "@/services/labourService";
import { productionService } from "@/services/productionService";
import { ApiClientError } from "@/services/apiClient";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useUiShellStore } from "@/hooks/useToastStore";
import { formatDateTimeIST, formatElapsedDuration } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Drawer } from "@/components/ui/drawer";
import { Input, SearchInput } from "@/components/ui/input";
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
import type { LabourerActiveJobSummary, LabourerRecord } from "@/types/labour";

function getJobStageLabel(job: { printing_status: string; making_status: string }): {
  label: string;
  variant: "default" | "success" | "warning" | "neutral";
} {
  if (job.making_status === "completed") {
    return { label: "Done", variant: "success" };
  }
  if (job.printing_status !== "completed") {
    return {
      label: job.printing_status === "not_started" ? "In Queue (Print)" : "In Printing",
      variant: "warning",
    };
  }
  return { label: "At Fitting", variant: "default" };
}

export function LabourPage(): React.ReactElement {
  const queryClient = useQueryClient();
  const addToast = useUiShellStore((s) => s.addToast);

  const [search, setSearch] = React.useState("");
  const debouncedSearch = useDebouncedValue(search, 220);

  // Add / Edit Labourer modal state
  const [isFormOpen, setIsFormOpen] = React.useState(false);
  const [editingLabourer, setEditingLabourer] = React.useState<LabourerRecord | null>(null);
  const [name, setName] = React.useState("");
  const [contactNumber, setContactNumber] = React.useState("");
  const [formError, setFormError] = React.useState<string | null>(null);

  // Confirm remove modal state
  const [removingLabourer, setRemovingLabourer] = React.useState<LabourerRecord | null>(null);
  // Give Material drawer state
  const [materialTarget, setMaterialTarget] = React.useState<{
    labourer: LabourerRecord;
    prefill?: MaterialPrefill;
  } | null>(null);

  const {
    data: labourersData,
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["labourers", { search: debouncedSearch }],
    queryFn: () =>
      labourService.listLabourers({
        search: debouncedSearch.trim() || undefined,
      }),
  });

  const invalidateAll = () => {
    void queryClient.refetchQueries({ queryKey: ["labourers"] }, { cancelRefetch: true });
    void queryClient.invalidateQueries({ queryKey: ["labour"] });
    void queryClient.invalidateQueries({ queryKey: ["orders"] });
    void queryClient.invalidateQueries({ queryKey: ["production"] });
  };

  const openCreateDialog = () => {
    setEditingLabourer(null);
    setName("");
    setContactNumber("");
    setFormError(null);
    setIsFormOpen(true);
  };

  const openEditDialog = (lab: LabourerRecord) => {
    setEditingLabourer(lab);
    setName(lab.name);
    setContactNumber(lab.contact_number || "");
    setFormError(null);
    setIsFormOpen(true);
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (editingLabourer) {
        return labourService.updateLabourer(editingLabourer.id, {
          name: name.trim(),
          contact_number: contactNumber.trim(),
        });
      }
      return labourService.createLabourer({
        name: name.trim(),
        contact_number: contactNumber.trim(),
        is_active: true,
      });
    },
    onSuccess: async (saved) => {
      setIsFormOpen(false);
      const wasEditing = Boolean(editingLabourer);
      setEditingLabourer(null);
      setName("");
      setContactNumber("");
      setFormError(null);
      await queryClient.cancelQueries({ queryKey: ["labourers"] });
      queryClient.setQueriesData<{ count?: number; results?: LabourerRecord[] }>(
        { queryKey: ["labourers"] },
        (old) => {
          if (!old || !Array.isArray(old.results)) return old;
          const exists = old.results.some((r) => r.id === saved.id);
          const nextResults = exists
            ? old.results.map((r) => (r.id === saved.id ? saved : r))
            : [...old.results, saved].sort((a, b) => a.name.localeCompare(b.name));
          return { count: nextResults.length, results: nextResults };
        },
      );
      void queryClient.invalidateQueries({ queryKey: ["labourers"] });
      invalidateAll();
      addToast({
        title: wasEditing ? "Labourer Updated" : "Labourer Added",
        description: `${saved.name} saved.`,
        variant: "success",
      });
    },
    onError: (err) => {
      setFormError(err instanceof ApiClientError ? err.message : "Failed to save labourer.");
    },
  });

  const archiveMutation = useMutation({
    mutationFn: (id: string) =>
      labourService.updateLabourer(id, {
        is_archived: true,
        archive_reason: "Removed from Labour directory",
      }),
    onSuccess: () => {
      setRemovingLabourer(null);
      invalidateAll();
      addToast({ title: "Labourer Removed", variant: "success" });
    },
    onError: (err) => {
      addToast({
        title: "Could Not Remove Labourer",
        description: err instanceof Error ? err.message : "Error removing labourer.",
        variant: "error",
      });
    },
  });

  const markAssignmentDoneMutation = useMutation({
    mutationFn: (assignmentId: string) =>
      productionService.updateMakingAssignmentStatus(assignmentId, "completed"),
    onSuccess: () => {
      invalidateAll();
      addToast({ title: "Marked Making Done", variant: "success" });
    },
    onError: (err) => {
      addToast({
        title: "Could Not Update Status",
        description: err instanceof Error ? err.message : "Error updating making status.",
        variant: "error",
      });
    },
  });

  const labourers = labourersData?.results || [];

  return (
    <div className="flex flex-col space-y-3 lg:h-[calc(100dvh-5.25rem)] lg:overflow-hidden">
      <Card className="flex flex-col overflow-hidden lg:min-h-0 lg:flex-1">
        <CardHeader className="shrink-0 bg-slate-50/40 px-4 py-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            {/* Left: Search */}
            <div className="w-full sm:w-72 lg:w-80">
              <SearchInput
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onClear={() => setSearch("")}
                placeholder="Search labourer..."
                aria-label="Search labourers"
                className="bg-white"
              />
            </div>

            {/* Right: Add Labourer */}
            <div className="flex items-center gap-2 shrink-0">
              <Button onClick={openCreateDialog} data-testid="add-labourer-btn">
                <Plus className="h-4 w-4" />
                Add Labourer
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="flex flex-col p-0 lg:min-h-0 lg:flex-1">
          {isLoading ? (
            <div className="py-10 text-center">
              <Spinner label="Loading labourers..." />
            </div>
          ) : isError ? (
            <div className="py-10 text-center">
              <p className="text-sm text-red-600">Unable to load labourers.</p>
              <Button variant="outline" size="sm" className="mt-3" onClick={() => void refetch()}>
                Retry
              </Button>
            </div>
          ) : labourers.length === 0 ? (
            <div className="py-12 text-center">
              <HardHat className="mx-auto h-8 w-8 text-slate-300" />
              <p className="mt-2 text-sm font-medium text-slate-700">No labourers added yet</p>
              <p className="mt-1 text-xs text-slate-500">
                Add your labourers here so you can assign orders to them from the Orders page.
              </p>
              <Button size="sm" className="mt-4" onClick={openCreateDialog}>
                <Plus className="h-3.5 w-3.5" />
                Add Labourer
              </Button>
            </div>
          ) : (
            <Table
              embedded
              stickyHeader
              wrapperClassName="lg:min-h-0 lg:flex-1 overflow-y-auto"
            >
              <TableHeader>
                <TableRow>
                  <TableHead className="px-4">Labourer</TableHead>
                  <TableHead className="px-3">Active Orders, Stage &amp; Time</TableHead>
                  <TableHead className="px-3">Raw Materials (Has / To Give)</TableHead>
                  <TableHead className="px-3 text-right">Done</TableHead>
                  <TableHead className="px-4 text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {labourers.map((lab) => {
                  const activeJobs: LabourerActiveJobSummary[] = lab.active_jobs || [];
                  const balances = (lab.material_balances || []).filter(
                    (b) =>
                      !b.name.trim().toLowerCase().startsWith("printed lanyards") &&
                      (b.required_quantity > 0 || b.on_hand_quantity > 0),
                  );
                  const legacyMaterials = (lab.active_materials_summary || []).filter(
                    (m) => !m.name.trim().toLowerCase().startsWith("printed lanyards"),
                  );
                  return (
                    <TableRow key={lab.id}>
                      <TableCell className="px-4 align-top">
                        <Link
                          to={`/labour/${lab.id}`}
                          className="text-sm font-semibold text-blue-700 hover:underline"
                        >
                          {lab.name}
                        </Link>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                          {lab.contact_number ? (
                            <span className="inline-flex items-center gap-1">
                              <Phone className="h-3 w-3 text-slate-400" />
                              {lab.contact_number}
                            </span>
                          ) : null}
                          {lab.notes ? <span>&middot; {lab.notes}</span> : null}
                        </div>
                      </TableCell>

                      <TableCell className="px-3 align-top">
                        {activeJobs.length === 0 ? (
                          <span className="text-xs text-slate-400">Free — no active orders</span>
                        ) : (
                          <div className="space-y-1.5">
                            {activeJobs.map((aj) => {
                              const stage = getJobStageLabel(aj);
                              const isPrinted = aj.printing_status === "completed";
                              const elapsed = formatElapsedDuration(
                                aj.making_assigned_at || aj.updated_at,
                              );
                              const isSplit = aj.assigned_quantity < aj.ordered_quantity;
                              return (
                                <div
                                  key={aj.assignment_id}
                                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200/80 bg-slate-50/70 px-2.5 py-1.5 text-xs"
                                >
                                  <div className="min-w-0">
                                    <Link
                                      to={`/dashboard?search=${encodeURIComponent(aj.order_number)}`}
                                      className="font-mono font-semibold text-blue-700 hover:underline"
                                    >
                                      {aj.order_number}
                                    </Link>
                                    <span className="mx-1.5 text-slate-400">&middot;</span>
                                    <span className="font-medium text-slate-800">
                                      {aj.item_name}
                                    </span>
                                    <span className="ml-1.5 text-slate-500 tabular-nums">
                                      (
                                      {isSplit
                                        ? `${aj.assigned_quantity.toLocaleString("en-IN")} / ${aj.ordered_quantity.toLocaleString("en-IN")} pcs`
                                        : `${aj.assigned_quantity.toLocaleString("en-IN")} pcs`}
                                      )
                                    </span>
                                  </div>
                                  <div className="flex shrink-0 items-center gap-1.5">
                                    <Badge variant={stage.variant}>{stage.label}</Badge>
                                    <span
                                      className="inline-flex items-center gap-1 text-[11px] text-slate-500 tabular-nums"
                                      title={`Assigned: ${formatDateTimeIST(aj.making_assigned_at || aj.updated_at)}`}
                                    >
                                      <Clock className="h-3 w-3 text-slate-400" />
                                      {elapsed}
                                    </span>
                                    {isPrinted ? (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          markAssignmentDoneMutation.mutate(aj.assignment_id)
                                        }
                                        disabled={markAssignmentDoneMutation.isPending}
                                        className="inline-flex items-center gap-0.5 rounded-[4px] border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                                      >
                                        <Check className="h-3 w-3" />
                                        Received
                                      </button>
                                    ) : null}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </TableCell>

                      <TableCell className="px-3 align-top">
                        {balances.length > 0 ? (
                          <div className="flex flex-wrap gap-1.5">
                            {balances.map((b) =>
                              b.more_to_give_quantity > 0 ? (
                                <button
                                  key={b.key}
                                  type="button"
                                  onClick={() =>
                                    setMaterialTarget({
                                      labourer: lab,
                                      prefill: {
                                        materialName: b.name,
                                        unit: b.unit,
                                        quantity: b.more_to_give_quantity,
                                        transactionType: "given",
                                      },
                                    })
                                  }
                                  title={`Has ${b.on_hand_quantity} / ${b.required_quantity} ${b.unit} — Click to give ${b.more_to_give_quantity}`}
                                  className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] text-amber-950 tabular-nums transition hover:border-amber-500 hover:bg-amber-100"
                                >
                                  <Layers className="h-3 w-3 text-amber-700" />
                                  <span className="font-semibold text-amber-900">
                                    Need +{b.more_to_give_quantity.toLocaleString("en-IN")} {b.unit}
                                  </span>
                                  <span className="text-amber-800">{b.name}</span>
                                  {b.on_hand_quantity > 0 ? (
                                    <span className="text-[10px] text-amber-700">
                                      (has {b.on_hand_quantity.toLocaleString("en-IN")})
                                    </span>
                                  ) : null}
                                </button>
                              ) : (
                                <span
                                  key={b.key}
                                  className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50/70 px-2 py-0.5 text-[11px] text-emerald-900 tabular-nums"
                                >
                                  <Layers className="h-3 w-3 text-emerald-600" />
                                  <span className="font-semibold">
                                    Has {b.on_hand_quantity.toLocaleString("en-IN")} {b.unit}
                                  </span>
                                  <span>{b.name}</span>
                                  {b.is_custom ? (
                                    <span className="text-[10px] text-emerald-700">(custom)</span>
                                  ) : null}
                                </span>
                              ),
                            )}
                          </div>
                        ) : legacyMaterials.length === 0 ? (
                          <span className="text-xs text-slate-400">—</span>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {legacyMaterials.map((m) => (
                              <span
                                key={m.key}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-700 tabular-nums"
                              >
                                <Layers className="h-3 w-3 text-slate-400" />
                                <span className="font-semibold text-slate-900">
                                  {m.quantity.toLocaleString("en-IN")}
                                </span>
                                <span>{m.name}</span>
                              </span>
                            ))}
                          </div>
                        )}
                      </TableCell>

                      <TableCell className="px-3 align-top text-right text-xs font-medium text-slate-600 tabular-nums">
                        {lab.completed_jobs_count}
                      </TableCell>

                      <TableCell className="px-4 align-top text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 gap-1 px-2 text-xs text-blue-700 hover:border-blue-300 hover:bg-blue-50"
                            title="Give / Record Raw Material"
                            data-testid={`give-material-btn-${lab.id}`}
                            onClick={() => setMaterialTarget({ labourer: lab })}
                          >
                            <PackagePlus className="h-3 w-3" />
                            <span>Give</span>
                          </Button>
                          <Link
                            to={`/labour/${lab.id}`}
                            className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <span>Open</span>
                            <ArrowRight className="h-3 w-3" />
                          </Link>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-2 text-xs"
                            title="Edit Labourer"
                            onClick={() => openEditDialog(lab)}
                          >
                            <Edit3 className="h-3 w-3" />
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-2 text-xs text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                            title="Remove Labourer"
                            onClick={() => setRemovingLabourer(lab)}
                          >
                            <Trash2 className="h-3 w-3" />
                          </Button>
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

      {/* Add / Edit Labourer Drawer */}
      <Drawer
        open={isFormOpen}
        onOpenChange={setIsFormOpen}
        title={editingLabourer ? `Edit ${editingLabourer.name}` : "Add New Labourer"}
        size="sm"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setFormError(null);
            saveMutation.mutate();
          }}
          className="space-y-4"
        >
          {formError ? (
            <div className="flex items-start gap-2 rounded-[4px] border border-red-200 bg-red-50 p-2.5 text-[13px] text-red-700">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{formError}</span>
            </div>
          ) : null}

          <FormField id="labourer-name" label="Labourer Name" required>
            <Input
              id="labourer-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Ramesh Kumar"
              required
            />
          </FormField>

          <FormField id="labourer-contact" label="Phone Number">
            <Input
              id="labourer-contact"
              value={contactNumber}
              onChange={(e) => setContactNumber(e.target.value)}
              placeholder="e.g. 9876543210"
            />
          </FormField>

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-3.5">
            <Button type="button" variant="outline" onClick={() => setIsFormOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={saveMutation.isPending || !name.trim()}
              data-testid="submit-create-labourer-btn"
            >
              {saveMutation.isPending ? "Saving..." : "Save Labourer"}
            </Button>
          </div>
        </form>
      </Drawer>

      {/* Remove Labourer Confirmation Dialog */}
      <Dialog
        open={Boolean(removingLabourer)}
        onOpenChange={(open) => {
          if (!open) setRemovingLabourer(null);
        }}
        title="Remove Labourer"
        description={
          removingLabourer
            ? `Remove "${removingLabourer.name}" from the Labour list? Past order history is preserved.`
            : undefined
        }
      >
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={() => setRemovingLabourer(null)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={archiveMutation.isPending}
            onClick={() => removingLabourer && archiveMutation.mutate(removingLabourer.id)}
          >
            {archiveMutation.isPending ? "Removing..." : "Remove"}
          </Button>
        </div>
      </Dialog>

      <GiveMaterialDrawer
        open={Boolean(materialTarget)}
        onOpenChange={(open) => {
          if (!open) setMaterialTarget(null);
        }}
        labourer={materialTarget?.labourer || null}
        prefill={materialTarget?.prefill}
      />
    </div>
  );
}
