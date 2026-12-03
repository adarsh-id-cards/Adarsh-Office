import * as React from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  Building2,
  Check,
  HardHat,
  Phone,
  Plus,
  Search,
  Split,
  Trash2,
} from "lucide-react";
import { labourService } from "@/services/labourService";
import { productionService } from "@/services/productionService";
import { ApiClientError } from "@/services/apiClient";
import { useUiShellStore } from "@/hooks/useToastStore";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { FormField } from "@/components/forms/FormField";
import type { OrderItemRecord } from "@/types/orders";
import type { MakingLocation, MakingStatus } from "@/types/production";

interface MakingAssignmentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  item: OrderItemRecord | null;
  initialMode?: MakingLocation;
}

interface SplitDraftRow {
  id?: string;
  location: "in_office" | "by_labour";
  labourer: string;
  quantity: number;
  status?: MakingStatus;
  notes: string;
}

export function MakingAssignmentDialog({
  open,
  onOpenChange,
  item,
  initialMode,
}: MakingAssignmentDialogProps): React.ReactElement | null {
  const queryClient = useQueryClient();
  const addToast = useUiShellStore((s) => s.addToast);

  const job = item?.production_job;
  const targetQty = job
    ? job.required_quantity > 0
      ? job.required_quantity
      : item?.ordered_quantity || 1
    : item?.ordered_quantity || 1;

  const [isSplitMode, setIsSplitMode] = React.useState(false);

  // Single-assignee state
  const [mode, setMode] = React.useState<"in_office" | "by_labour">("by_labour");
  const [selectedLabourerId, setSelectedLabourerId] = React.useState<string>("");
  const [notes, setNotes] = React.useState("");
  const [search, setSearch] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);

  // Split-assignee state (2, 3+ workers)
  const [splitRows, setSplitRows] = React.useState<SplitDraftRow[]>([]);

  // Quick-add labourer inline inside dialog
  const [showQuickAdd, setShowQuickAdd] = React.useState(false);
  const [newName, setNewName] = React.useState("");
  const [newPhone, setNewPhone] = React.useState("");

  React.useEffect(() => {
    if (!open || !job) return;
    const existing = job.making_assignments || [];
    const hasSplit = existing.length > 1;
    setIsSplitMode(hasSplit);

    const defaultMode: "in_office" | "by_labour" =
      initialMode === "in_office"
        ? "in_office"
        : initialMode === "by_labour"
          ? "by_labour"
          : job.making_location === "in_office"
            ? "in_office"
            : "by_labour";
    setMode(defaultMode);
    setSelectedLabourerId(job.making_labourer || "");
    setNotes(job.making_notes || "");
    setSearch("");
    setError(null);
    setShowQuickAdd(false);
    setNewName("");
    setNewPhone("");

    if (existing.length > 0) {
      setSplitRows(
        existing.map((a) => ({
          id: a.id,
          location: a.location,
          labourer: a.labourer || "",
          quantity: a.quantity,
          status: a.status,
          notes: a.notes || "",
        })),
      );
    } else {
      const half1 = Math.ceil(targetQty / 2);
      const half2 = Math.max(1, targetQty - half1);
      setSplitRows([
        { location: "by_labour", labourer: "", quantity: half1, notes: "" },
        ...(targetQty > 1
          ? [{ location: "by_labour" as const, labourer: "", quantity: half2, notes: "" }]
          : []),
      ]);
    }
  }, [open, job, initialMode, targetQty]);

  const { data: labourersData, isLoading: isLoadingLabourers } = useQuery({
    queryKey: ["labourers", "active-for-assign"],
    queryFn: () => labourService.listLabourers({ is_active: true }),
    enabled: open,
  });

  const quickCreateMutation = useMutation({
    mutationFn: () =>
      labourService.createLabourer({
        name: newName.trim(),
        contact_number: newPhone.trim(),
        is_active: true,
      }),
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: ["labourers"] });
      if (!isSplitMode) {
        setSelectedLabourerId(created.id);
      } else {
        setSplitRows((prev) => {
          const idx = prev.findIndex((r) => r.location === "by_labour" && !r.labourer);
          if (idx === -1) return prev;
          const next = [...prev];
          next[idx] = { ...next[idx]!, labourer: created.id };
          return next;
        });
      }
      setShowQuickAdd(false);
      setNewName("");
      setNewPhone("");
      addToast({
        title: "Labourer Added",
        description: `${created.name} added.`,
        variant: "success",
      });
    },
    onError: (err) => {
      setError(err instanceof ApiClientError ? err.message : "Could not create labourer.");
    },
  });

  const assignSingleMutation = useMutation({
    mutationFn: async ({ markDone }: { markDone: boolean }) => {
      if (!job) throw new Error("Missing production job");
      if (mode === "by_labour" && !selectedLabourerId) {
        throw new Error("Please select a labourer to assign this item to.");
      }

      const printingStartedOrDone =
        job.printing_status !== "not_started" ||
        (job.required_quantity === 0 && (item?.allocated_from_surplus_quantity ?? 0) > 0);

      const targetStatus = markDone
        ? "completed"
        : job.making_status === "completed"
          ? "completed"
          : printingStartedOrDone
            ? "in_progress"
            : "not_started";

      return productionService.updateMaking(job.id, {
        making_location: mode,
        making_labourer: mode === "by_labour" ? selectedLabourerId : null,
        making_status: targetStatus,
        making_notes: notes.trim(),
      });
    },
    onSuccess: (_res, vars) => {
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
      void queryClient.invalidateQueries({ queryKey: ["production"] });
      void queryClient.invalidateQueries({ queryKey: ["labourers"] });
      void queryClient.invalidateQueries({ queryKey: ["labour"] });
      addToast({
        title: vars.markDone
          ? "Assigned & Marked Making Done"
          : mode === "in_office"
            ? "Assigned to In Office"
            : "Assigned to Labourer",
        variant: "success",
      });
      onOpenChange(false);
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : "Could not save assignment.");
    },
  });

  const assignSplitMutation = useMutation({
    mutationFn: async () => {
      if (!job) throw new Error("Missing production job");
      if (splitRows.length === 0) {
        throw new Error("Add at least one person or Office.");
      }
      for (let i = 0; i < splitRows.length; i += 1) {
        const row = splitRows[i]!;
        if (!row.quantity || row.quantity < 1) {
          throw new Error(`Row ${i + 1}: quantity must be at least 1.`);
        }
        if (row.location === "by_labour" && !row.labourer) {
          throw new Error(`Row ${i + 1}: please choose a labourer.`);
        }
      }
      const total = splitRows.reduce((s, r) => s + r.quantity, 0);
      if (total > targetQty) {
        throw new Error(
          `Total assigned (${total.toLocaleString("en-IN")}) cannot exceed ${targetQty.toLocaleString("en-IN")} pcs.`,
        );
      }

      return productionService.setMakingAssignments(
        job.id,
        splitRows.map((r) => ({
          id: r.id,
          location: r.location,
          labourer: r.location === "by_labour" ? r.labourer : null,
          quantity: r.quantity,
          status: r.status,
          notes: r.notes.trim(),
        })),
      );
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
      void queryClient.invalidateQueries({ queryKey: ["production"] });
      void queryClient.invalidateQueries({ queryKey: ["labourers"] });
      void queryClient.invalidateQueries({ queryKey: ["labour"] });
      addToast({
        title: "Making Assignments Saved",
        description: `Divided across ${splitRows.length} worker(s).`,
        variant: "success",
      });
      onOpenChange(false);
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : "Could not save split assignments.");
    },
  });

  if (!item || !job) return null;

  const isCarriedOnly =
    job.required_quantity === 0 && (item.allocated_from_surplus_quantity ?? 0) > 0;
  const isPrintingDone =
    isCarriedOnly ||
    job.printing_status === "completed" ||
    (job.required_quantity > 0 && job.successful_printed_quantity >= job.required_quantity);

  const labourers = labourersData?.results || [];
  const filteredLabourers = labourers.filter((lab) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      lab.name.toLowerCase().includes(q) ||
      (lab.contact_number || "").toLowerCase().includes(q)
    );
  });

  const splitTotal = splitRows.reduce((acc, r) => acc + (Number(r.quantity) || 0), 0);
  const splitRemaining = targetQty - splitTotal;

  const switchToSplitMode = () => {
    setError(null);
    setIsSplitMode(true);
    if (splitRows.length < 2 && targetQty > 1) {
      const firstQty = Math.ceil(targetQty / 2);
      const secondQty = targetQty - firstQty;
      setSplitRows([
        {
          location: mode,
          labourer: mode === "by_labour" ? selectedLabourerId : "",
          quantity: firstQty,
          notes: "",
        },
        {
          location: "by_labour",
          labourer: "",
          quantity: secondQty,
          notes: "",
        },
      ]);
    }
  };

  const splitEqually = () => {
    if (splitRows.length === 0) return;
    const base = Math.floor(targetQty / splitRows.length);
    let rem = targetQty - base * splitRows.length;
    setSplitRows((prev) =>
      prev.map((row) => {
        const extra = rem > 0 ? 1 : 0;
        if (rem > 0) rem -= 1;
        return { ...row, quantity: Math.max(1, base + extra) };
      }),
    );
  };

  const addSplitRow = () => {
    const suggestedQty = Math.max(1, splitRemaining > 0 ? splitRemaining : 1);
    setSplitRows((prev) => [
      ...prev,
      { location: "by_labour", labourer: "", quantity: suggestedQty, notes: "" },
    ]);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Manage Making — ${item.item_name}`}
      description={`Assign ${targetQty.toLocaleString("en-IN")} pcs to Office, a single Labourer, or divide across 2, 3+ people.`}
      size="lg"
    >
      <div className="space-y-4">
        {error ? (
          <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-700">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        ) : null}

        {/* Mode Switcher: Single vs Divide Across 2+ People */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/70 p-1">
          <div className="inline-flex flex-1 gap-1">
            <button
              type="button"
              onClick={() => {
                setIsSplitMode(false);
                setError(null);
              }}
              data-testid="making-single-mode-btn"
              className={cn(
                "flex-1 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors",
                !isSplitMode
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900",
              )}
            >
              Single Assignee ({targetQty.toLocaleString("en-IN")} pcs)
            </button>
            <button
              type="button"
              onClick={switchToSplitMode}
              data-testid="making-split-mode-btn"
              className={cn(
                "inline-flex flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors",
                isSplitMode
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900",
              )}
            >
              <Split className="h-3.5 w-3.5 text-amber-600" />
              <span>Divide Across 2, 3+ People</span>
            </button>
          </div>
        </div>

        {!isSplitMode ? (
          <>
            {/* Single Mode: 2-Card Choice */}
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => {
                  setMode("in_office");
                  setError(null);
                }}
                data-testid="dialog-mode-office"
                className={cn(
                  "flex items-start gap-3 rounded-xl border p-3.5 text-left transition-all",
                  mode === "in_office"
                    ? "border-blue-600 bg-blue-50/70 ring-1 ring-blue-600"
                    : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/70",
                )}
              >
                <div
                  className={cn(
                    "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg",
                    mode === "in_office"
                      ? "bg-blue-600 text-white"
                      : "bg-slate-100 text-slate-600",
                  )}
                >
                  <Building2 className="h-4 w-4" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-slate-900">In Office</p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Made internally by office staff.
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMode("by_labour");
                  setError(null);
                }}
                data-testid="dialog-mode-labour"
                className={cn(
                  "flex items-start gap-3 rounded-xl border p-3.5 text-left transition-all",
                  mode === "by_labour"
                    ? "border-amber-600 bg-amber-50/70 ring-1 ring-amber-600"
                    : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/70",
                )}
              >
                <div
                  className={cn(
                    "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg",
                    mode === "by_labour"
                      ? "bg-amber-600 text-white"
                      : "bg-slate-100 text-slate-600",
                  )}
                >
                  <HardHat className="h-4 w-4" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-slate-900">By Labour</p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Give to a labourer from your Labour directory.
                  </p>
                </div>
              </button>
            </div>

            {mode === "by_labour" ? (
              <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800">
                    Select Labourer ({labourers.length} available)
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowQuickAdd((v) => !v)}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50"
                    >
                      <Plus className="h-3 w-3" />
                      <span>{showQuickAdd ? "Close" : "Add New Labourer"}</span>
                    </button>
                    <Link
                      to="/labour"
                      onClick={() => onOpenChange(false)}
                      className="text-xs font-medium text-slate-500 hover:text-slate-800 hover:underline"
                    >
                      Labour Page
                    </Link>
                  </div>
                </div>

                {showQuickAdd ? (
                  <div className="rounded-lg border border-blue-200 bg-white p-3">
                    <p className="mb-2 text-xs font-semibold text-slate-800">Quick Add Labourer</p>
                    <div className="grid gap-2 sm:grid-cols-3">
                      <Input
                        value={newName}
                        onChange={(e) => setNewName(e.target.value)}
                        placeholder="Labourer name *"
                      />
                      <Input
                        value={newPhone}
                        onChange={(e) => setNewPhone(e.target.value)}
                        placeholder="Phone (optional)"
                      />
                      <Button
                        type="button"
                        size="sm"
                        disabled={!newName.trim() || quickCreateMutation.isPending}
                        onClick={() => quickCreateMutation.mutate()}
                      >
                        {quickCreateMutation.isPending ? "Adding..." : "Save & Select"}
                      </Button>
                    </div>
                  </div>
                ) : null}

                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
                  <Input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search labourer by name or phone..."
                    className="bg-white pl-8"
                  />
                </div>

                {isLoadingLabourers ? (
                  <div className="py-6 text-center">
                    <Spinner label="Loading labourers..." />
                  </div>
                ) : filteredLabourers.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-slate-300 bg-white py-6 text-center text-xs text-slate-500">
                    No active labourers found. Click <strong>Add New Labourer</strong> above to
                    create one.
                  </div>
                ) : (
                  <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
                    {filteredLabourers.map((lab) => {
                      const isSelected = selectedLabourerId === lab.id;
                      return (
                        <button
                          key={lab.id}
                          type="button"
                          onClick={() => {
                            setSelectedLabourerId(lab.id);
                            setError(null);
                          }}
                          data-testid={`select-labourer-${lab.id}`}
                          className={cn(
                            "flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left transition-all",
                            isSelected
                              ? "border-amber-600 bg-amber-50/80 ring-1 ring-amber-600"
                              : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50",
                          )}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-semibold text-slate-900">
                                {lab.name}
                              </span>
                              {lab.contact_number ? (
                                <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                                  <Phone className="h-2.5 w-2.5" />
                                  {lab.contact_number}
                                </span>
                              ) : null}
                            </div>
                            {lab.notes ? (
                              <p className="mt-0.5 truncate text-[11px] text-slate-500">
                                {lab.notes}
                              </p>
                            ) : null}
                          </div>

                          <div className="flex shrink-0 items-center gap-2">
                            <Badge
                              variant={lab.active_jobs_count > 0 ? "warning" : "neutral"}
                              className="text-[10.5px]"
                            >
                              {lab.active_jobs_count > 0
                                ? `${lab.active_jobs_count} active`
                                : "Free"}
                            </Badge>
                            {isSelected ? (
                              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-amber-600 text-white">
                                <Check className="h-3 w-3" />
                              </span>
                            ) : null}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : null}

            <FormField id="dialog-making-notes" label="Making Notes (Optional)">
              <Input
                id="dialog-making-notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g. Urgent batch, return by tomorrow"
              />
            </FormField>

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-3">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button
                type="button"
                variant={isPrintingDone && job.making_status !== "completed" ? "outline" : "default"}
                disabled={
                  assignSingleMutation.isPending ||
                  (mode === "by_labour" && !selectedLabourerId)
                }
                onClick={() => assignSingleMutation.mutate({ markDone: false })}
                data-testid="confirm-making-assign-btn"
              >
                {assignSingleMutation.isPending
                  ? "Saving..."
                  : mode === "in_office"
                    ? "Assign In Office"
                    : "Give to Labourer"}
              </Button>
              {isPrintingDone && job.making_status !== "completed" ? (
                <Button
                  type="button"
                  disabled={
                    assignSingleMutation.isPending ||
                    (mode === "by_labour" && !selectedLabourerId)
                  }
                  onClick={() => assignSingleMutation.mutate({ markDone: true })}
                  data-testid="confirm-making-done-btn"
                >
                  <Check className="h-3.5 w-3.5" />
                  Save &amp; Mark Done
                </Button>
              ) : null}
            </div>
          </>
        ) : (
          /* SPLIT MODE: Divide across 2, 3, or more workers */
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center gap-3 tabular-nums">
                <span>
                  Total Needed:{" "}
                  <strong className="text-slate-900">
                    {targetQty.toLocaleString("en-IN")} pcs
                  </strong>
                </span>
                <span>
                  Assigned:{" "}
                  <strong
                    className={cn(
                      splitRemaining < 0
                        ? "text-red-700"
                        : splitRemaining === 0
                          ? "text-emerald-700"
                          : "text-blue-700",
                    )}
                  >
                    {splitTotal.toLocaleString("en-IN")} pcs
                  </strong>
                </span>
                {splitRemaining !== 0 ? (
                  <span
                    className={cn(
                      "font-semibold",
                      splitRemaining < 0 ? "text-red-700" : "text-amber-700",
                    )}
                  >
                    {splitRemaining > 0
                      ? `${splitRemaining.toLocaleString("en-IN")} unassigned`
                      : `${Math.abs(splitRemaining).toLocaleString("en-IN")} over limit`}
                  </span>
                ) : (
                  <span className="font-semibold text-emerald-700">100% allocated</span>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                <Button type="button" size="sm" variant="outline" onClick={splitEqually}>
                  Split Equally
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={addSplitRow}>
                  <Plus className="h-3 w-3" />
                  Add Person
                </Button>
              </div>
            </div>

            {showQuickAdd ? (
              <div className="rounded-lg border border-blue-200 bg-blue-50/40 p-3">
                <p className="mb-2 text-xs font-semibold text-slate-800">Quick Add Labourer</p>
                <div className="grid gap-2 sm:grid-cols-3">
                  <Input
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="Labourer name *"
                  />
                  <Input
                    value={newPhone}
                    onChange={(e) => setNewPhone(e.target.value)}
                    placeholder="Phone (optional)"
                  />
                  <Button
                    type="button"
                    size="sm"
                    disabled={!newName.trim() || quickCreateMutation.isPending}
                    onClick={() => quickCreateMutation.mutate()}
                  >
                    {quickCreateMutation.isPending ? "Adding..." : "Save Labourer"}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setShowQuickAdd(true)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline"
                >
                  <Plus className="h-3 w-3" />
                  Add New Labourer
                </button>
              </div>
            )}

            <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
              {splitRows.map((row, idx) => (
                <div
                  key={row.id || `row-${idx}`}
                  className="grid grid-cols-1 items-center gap-2 rounded-lg border border-slate-200 bg-white p-2.5 sm:grid-cols-12"
                >
                  <div className="sm:col-span-3">
                    <Select
                      compact
                      value={row.location}
                      aria-label={`Row ${idx + 1} place`}
                      onChange={(e) => {
                        const loc = e.target.value as "in_office" | "by_labour";
                        setSplitRows((prev) =>
                          prev.map((r, i) =>
                            i === idx
                              ? {
                                  ...r,
                                  location: loc,
                                  labourer: loc === "in_office" ? "" : r.labourer,
                                }
                              : r,
                          ),
                        );
                      }}
                    >
                      <option value="by_labour">By Labour</option>
                      <option value="in_office">In Office</option>
                    </Select>
                  </div>

                  <div className="sm:col-span-4">
                    {row.location === "by_labour" ? (
                      <Select
                        compact
                        value={row.labourer}
                        aria-label={`Row ${idx + 1} labourer`}
                        data-testid={`split-labourer-select-${idx}`}
                        onChange={(e) => {
                          const labId = e.target.value;
                          setSplitRows((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, labourer: labId } : r)),
                          );
                        }}
                      >
                        <option value="">Select labourer...</option>
                        {labourers.map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.name}
                          </option>
                        ))}
                      </Select>
                    ) : (
                      <div className="flex h-8 items-center rounded-md border border-blue-200 bg-blue-50/60 px-2.5 text-xs font-medium text-blue-800">
                        <Building2 className="mr-1.5 h-3.5 w-3.5" />
                        Office Team
                      </div>
                    )}
                  </div>

                  <div className="sm:col-span-2">
                    <Input
                      type="number"
                      min={1}
                      max={targetQty}
                      value={row.quantity || ""}
                      aria-label={`Row ${idx + 1} quantity`}
                      data-testid={`split-qty-input-${idx}`}
                      onChange={(e) => {
                        const val = parseInt(e.target.value, 10);
                        setSplitRows((prev) =>
                          prev.map((r, i) =>
                            i === idx
                              ? { ...r, quantity: Number.isNaN(val) ? 0 : Math.max(0, val) }
                              : r,
                          ),
                        );
                      }}
                      className="h-8 text-right text-xs font-semibold tabular-nums"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <Input
                      value={row.notes}
                      placeholder="Note..."
                      onChange={(e) => {
                        const val = e.target.value;
                        setSplitRows((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, notes: val } : r)),
                        );
                      }}
                      className="h-8 text-xs"
                    />
                  </div>

                  <div className="flex justify-end sm:col-span-1">
                    {splitRows.length > 1 ? (
                      <button
                        type="button"
                        onClick={() =>
                          setSplitRows((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-red-50 hover:text-red-600"
                        title="Remove row"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-3">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button
                type="button"
                disabled={assignSplitMutation.isPending || splitRemaining < 0}
                onClick={() => assignSplitMutation.mutate()}
                data-testid="confirm-split-assign-btn"
              >
                <Check className="h-3.5 w-3.5" />
                {assignSplitMutation.isPending ? "Saving..." : "Save Split Assignments"}
              </Button>
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
}
