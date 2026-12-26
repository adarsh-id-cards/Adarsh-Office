import * as React from "react";
import { Link, useNavigate } from "react-router-dom";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Edit3,
  HardHat,
  PackagePlus,
  Phone,
  Plus,
  Trash2,
} from "lucide-react";
import { GiveMaterialDrawer, type MaterialPrefill } from "@/modules/labour/GiveMaterialDrawer";
import { labourService } from "@/services/labourService";
import { ApiClientError } from "@/services/apiClient";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useUiShellStore } from "@/hooks/useToastStore";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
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
import { ConfirmDeleteDialog } from "@/components/shared/ConfirmDeleteDialog";
import { OverflowChipsPopover } from "@/components/shared/OverflowChipsPopover";
import type {
  LabourMaterialBalance,
  LabourerActiveJobSummary,
  LabourerRecord,
} from "@/types/labour";

export function LabourPage(): React.ReactElement {
  const navigate = useNavigate();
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
  const [removeError, setRemoveError] = React.useState<string | null>(null);
  // Give Material drawer state (labourer=null lets user pick any labourer)
  const [materialTarget, setMaterialTarget] = React.useState<{
    labourer: LabourerRecord | null;
    prefill?: MaterialPrefill;
  } | null>(null);

  const {
    data: labourersData,
    isLoading,
    isFetching,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["labourers", { search: debouncedSearch }],
    queryFn: () =>
      labourService.listLabourers({
        search: debouncedSearch.trim() || undefined,
      }),
    placeholderData: keepPreviousData,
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
      setRemoveError(null);
      invalidateAll();
      addToast({ title: "Labourer Removed", variant: "success" });
    },
    onError: (err) => {
      setRemoveError(err instanceof Error ? err.message : "Error removing labourer.");
    },
  });

  const labourers = labourersData?.results || [];

  return (
    <div className="flex flex-col space-y-2.5 lg:h-[calc(100dvh-4.25rem)] lg:overflow-hidden">
      <Card className="flex flex-col overflow-hidden lg:min-h-0 lg:flex-1">
        <CardHeader className="shrink-0 bg-slate-50/40 px-3.5 py-2.5">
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

            {/* Right: Give Material + Add Labourer */}
            <div className="flex items-center gap-2 shrink-0">
              {labourers.length > 0 ? (
                <Button
                  variant="outline"
                  onClick={() => setMaterialTarget({ labourer: null })}
                  data-testid="toolbar-give-material-btn"
                >
                  <PackagePlus className="h-4 w-4 text-blue-600" />
                  Give Material
                </Button>
              ) : null}
              <Button onClick={openCreateDialog} data-testid="add-labourer-btn">
                <Plus className="h-4 w-4" />
                Add Labourer
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="relative flex flex-col p-0 lg:min-h-0 lg:flex-1">
          {isFetching && !isLoading ? (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 z-20 h-0.5 overflow-hidden bg-blue-100/80"
            >
              <div className="animate-subtle-progress h-full w-1/3 rounded-full bg-blue-600/85" />
            </div>
          ) : null}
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
              <p className="mt-1 text-xs text-slate-600">
                Add labourers here so you can assign orders or fitting items to them.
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
              className="[&_tbody_tr:last-child_td]:!border-b [&_tbody_tr:last-child_td]:!border-b-slate-300"
            >
              <TableHeader>
                <TableRow>
                  <TableHead className="px-2.5 xl:px-3.5">Labourer</TableHead>
                  <TableHead className="px-2.5 xl:px-3">Assigned Orders</TableHead>
                  <TableHead className="px-2.5 xl:px-3">Raw Material</TableHead>
                  <TableHead className="w-[1%] min-w-[120px] whitespace-nowrap px-2.5 xl:px-3 text-right">Qty / Status</TableHead>
                  <TableHead className="w-[1%] min-w-[90px] whitespace-nowrap px-2.5 xl:px-3 text-center">Give</TableHead>
                  <TableHead className="w-[1%] min-w-[64px] whitespace-nowrap px-2.5 xl:px-3 text-right">Done</TableHead>
                  <TableHead className="w-[1%] min-w-[140px] whitespace-nowrap px-2.5 xl:px-3.5 text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody
                className={
                  isFetching && !isLoading
                    ? "opacity-70 transition-opacity duration-150"
                    : "transition-opacity duration-150"
                }
              >
                {labourers.map((lab, labIdx) => {
                  const activeJobs: LabourerActiveJobSummary[] = lab.active_jobs || [];
                  const allMaterials: LabourMaterialBalance[] = (lab.material_balances || []).filter(
                    (b) =>
                      !b.name.trim().toLowerCase().startsWith("printed lanyards") &&
                      (b.more_to_give_quantity > 0 ||
                        b.on_hand_quantity > 0 ||
                        b.required_quantity > 0),
                  );
                  // Keep at most 5 subdivided rows per labourer (1 primary + up to 4 subrows below it)
                  const visibleMaterials = allMaterials.slice(0, 5);
                  const overflowCount = Math.max(0, allMaterials.length - visibleMaterials.length);
                  const subRows: Array<LabourMaterialBalance | null> =
                    visibleMaterials.length > 0 ? visibleMaterials : [null];
                  const isStripedGroup = labIdx % 2 === 1;
                  const groupBg = isStripedGroup ? "bg-slate-50/85" : "bg-white";
                  const groupBottomBorder = "!border-b !border-b-slate-300";

                  return subRows.map((mat, subIdx) => {
                    const isFirstSubRow = subIdx === 0;
                    const isLastSubRow = subIdx === subRows.length - 1;
                    const rowTopBorder = isFirstSubRow
                      ? labIdx > 0
                        ? "[&>td]:border-t [&>td]:border-t-slate-300"
                        : ""
                      : "[&>td]:border-t [&>td]:border-t-slate-200";
                    const subRowCellBottom = isLastSubRow
                      ? groupBottomBorder
                      : "border-b border-slate-200";

                    return (
                      <TableRow
                        key={`${lab.id}-${mat ? mat.key : "none"}-${subIdx}`}
                        onClick={() => navigate(`/labour/${lab.id}`)}
                        data-testid={isFirstSubRow ? `labour-row-${lab.id}` : `labour-subrow-${lab.id}-${subIdx}`}
                        className={cn(
                          "cursor-pointer transition-colors hover:bg-slate-100/70",
                          groupBg,
                          rowTopBorder,
                        )}
                      >
                        {isFirstSubRow ? (
                          <TableCell
                            rowSpan={subRows.length}
                            className={cn(
                              "px-2.5 xl:px-3.5 py-2 align-middle border-r border-slate-200",
                              groupBg,
                              groupBottomBorder,
                            )}
                          >
                            <Link
                              to={`/labour/${lab.id}`}
                              onClick={(e) => e.stopPropagation()}
                              className="block max-w-[13rem] xl:max-w-[16rem] whitespace-normal break-words text-[13.5px] font-medium leading-snug text-blue-700 hover:underline"
                            >
                              {lab.name}
                            </Link>
                            {lab.contact_number || lab.notes ? (
                              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                                {lab.contact_number ? (
                                  <span className="inline-flex items-center gap-1">
                                    <Phone className="h-3 w-3 text-slate-400" />
                                    {lab.contact_number}
                                  </span>
                                ) : null}
                                {lab.notes ? <span className="break-words">&middot; {lab.notes}</span> : null}
                              </div>
                            ) : null}
                          </TableCell>
                        ) : null}

                        {isFirstSubRow ? (
                          <TableCell
                            rowSpan={subRows.length}
                            className={cn(
                              "px-2.5 py-2 align-middle border-r border-slate-200",
                              groupBg,
                              groupBottomBorder,
                            )}
                          >
                            {activeJobs.length === 0 ? (
                              <span className="text-xs text-slate-400">—</span>
                            ) : (
                              <div className="flex flex-wrap items-center gap-1.5">
                                {activeJobs.slice(0, 3).map((aj) => (
                                  <Link
                                    key={aj.assignment_id}
                                    to={`/orders?search=${encodeURIComponent(aj.order_number)}`}
                                    onClick={(e) => e.stopPropagation()}
                                    title={`${aj.order_number} · ${aj.item_name} (${aj.assigned_quantity.toLocaleString("en-IN")} pcs)`}
                                    className="rounded-[3px] border border-slate-300 bg-slate-50 px-2 py-0.5 text-xs font-medium text-blue-700 tabular-nums hover:border-blue-400 hover:bg-blue-50"
                                  >
                                    {aj.order_number}
                                  </Link>
                                ))}
                                {activeJobs.length > 3 ? (
                                  <OverflowChipsPopover
                                    remainingCount={activeJobs.length - 3}
                                    title={`More Orders (${activeJobs.length - 3})`}
                                    triggerLabel={`Show ${activeJobs.length - 3} more assigned orders`}
                                    testId={`labour-orders-more-${lab.id}`}
                                  >
                                    {(close) =>
                                      activeJobs.slice(3).map((aj) => (
                                        <Link
                                          key={aj.assignment_id}
                                          to={`/orders?search=${encodeURIComponent(aj.order_number)}`}
                                          onClick={() => close()}
                                          className="flex items-center justify-between rounded-[3px] border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs hover:border-blue-300 hover:bg-blue-50"
                                        >
                                          <span className="font-medium text-blue-600 tabular-nums">
                                            {aj.order_number}
                                          </span>
                                          <span className="truncate pl-2 text-[11px] text-slate-500">
                                            {aj.assigned_quantity.toLocaleString("en-IN")} pcs
                                          </span>
                                        </Link>
                                      ))
                                    }
                                  </OverflowChipsPopover>
                                ) : null}
                              </div>
                            )}
                          </TableCell>
                        ) : null}

                        {/* Subdivided Raw Material Item Name */}
                        <TableCell
                          className={cn(
                            "px-2.5 py-1.5 align-middle border-r border-slate-200",
                            subRowCellBottom,
                          )}
                        >
                          {mat ? (
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[13px] font-medium text-slate-900">
                                {mat.name}
                              </span>
                              {isLastSubRow && overflowCount > 0 ? (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setMaterialTarget({ labourer: lab });
                                  }}
                                  className="shrink-0 text-[11px] font-medium text-blue-700 hover:underline"
                                >
                                  +{overflowCount} more
                                </button>
                              ) : null}
                            </div>
                          ) : activeJobs.length > 0 ? (
                            <span className="inline-flex items-center gap-1.5 text-xs text-emerald-700">
                              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                              All materials sufficient
                            </span>
                          ) : (
                            <span className="text-xs text-slate-400">No active raw material</span>
                          )}
                        </TableCell>

                        {/* Subdivided Raw Material Qty / Status */}
                        <TableCell
                          className={cn(
                            "px-2.5 py-1.5 align-middle text-right whitespace-nowrap border-r border-slate-200 tabular-nums",
                            subRowCellBottom,
                          )}
                        >
                          {mat ? (
                            mat.more_to_give_quantity > 0 ? (
                              <div className="inline-flex flex-col items-end gap-0.5">
                                <Badge variant="warning" className="tabular-nums">
                                  Need +{mat.more_to_give_quantity.toLocaleString("en-IN")} {mat.unit}
                                </Badge>
                                <span className="text-[11px] text-slate-500">
                                  Has {mat.on_hand_quantity.toLocaleString("en-IN")} / {mat.required_quantity.toLocaleString("en-IN")}
                                </span>
                              </div>
                            ) : mat.on_hand_quantity > 0 ? (
                              <div className="inline-flex flex-col items-end gap-0.5">
                                <Badge variant="info" className="tabular-nums">
                                  Has {mat.on_hand_quantity.toLocaleString("en-IN")} {mat.unit}
                                </Badge>
                                {mat.required_quantity > 0 ? (
                                  <span className="text-[11px] text-slate-500">
                                    Req {mat.required_quantity.toLocaleString("en-IN")}
                                  </span>
                                ) : null}
                              </div>
                            ) : (
                              <Badge variant="success" className="tabular-nums">
                                {mat.required_quantity.toLocaleString("en-IN")} {mat.unit} Ready
                              </Badge>
                            )
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </TableCell>

                        {/* Subdivided Give Action */}
                        <TableCell
                          className={cn(
                            "px-2.5 py-1.5 align-middle text-center whitespace-nowrap border-r border-slate-200",
                            subRowCellBottom,
                          )}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Button
                            size="sm"
                            variant="outline"
                            className={cn(
                              "h-7 gap-1 px-2 text-xs",
                              mat && mat.more_to_give_quantity > 0
                                ? "border-amber-300 bg-amber-50/70 text-amber-900 hover:border-amber-400 hover:bg-amber-100"
                                : "text-blue-700 hover:border-blue-300 hover:bg-blue-50",
                            )}
                            title={
                              mat
                                ? `Give ${mat.name}${mat.more_to_give_quantity > 0 ? ` (+${mat.more_to_give_quantity})` : ""}`
                                : "Give / Record Raw Material"
                            }
                            data-testid={
                              mat
                                ? `give-material-subbtn-${lab.id}-${subIdx}`
                                : `give-material-btn-${lab.id}`
                            }
                            onClick={() =>
                              setMaterialTarget({
                                labourer: lab,
                                prefill: mat
                                  ? {
                                      materialName: mat.name,
                                      unit: mat.unit,
                                      quantity:
                                        mat.more_to_give_quantity > 0
                                          ? mat.more_to_give_quantity
                                          : undefined,
                                      transactionType: "given",
                                    }
                                  : undefined,
                              })
                            }
                          >
                            <PackagePlus className="h-3 w-3" />
                            <span>
                              {mat && mat.more_to_give_quantity > 0
                                ? `Give +${mat.more_to_give_quantity.toLocaleString("en-IN")}`
                                : "Give"}
                            </span>
                          </Button>
                        </TableCell>

                        {isFirstSubRow ? (
                          <TableCell
                            rowSpan={subRows.length}
                            className={cn(
                              "px-3 py-2 align-middle text-right text-xs font-medium text-slate-600 tabular-nums border-r border-slate-200",
                              groupBg,
                              groupBottomBorder,
                            )}
                          >
                            {lab.completed_jobs_count}
                          </TableCell>
                        ) : null}

                        {isFirstSubRow ? (
                          <TableCell
                            rowSpan={subRows.length}
                            className={cn(
                              "px-3 xl:px-4 py-2 align-middle text-right",
                              groupBg,
                              groupBottomBorder,
                            )}
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="inline-flex items-center gap-1.5">
                              <Link
                                to={`/labour/${lab.id}`}
                                className="inline-flex h-7 items-center gap-1 rounded-[3px] border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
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
                                className="h-7 px-2 text-xs text-slate-700 hover:border-red-300 hover:bg-red-50 hover:text-red-700"
                                title="Remove Labourer"
                                data-testid={`remove-labourer-btn-${lab.id}`}
                                onClick={() => {
                                  setRemoveError(null);
                                  setRemovingLabourer(lab);
                                }}
                              >
                                <Trash2 className="h-3 w-3" />
                              </Button>
                            </div>
                          </TableCell>
                        ) : null}
                      </TableRow>
                    );
                  });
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

      {/* Remove Labourer Confirmation Modal */}
      <ConfirmDeleteDialog
        open={Boolean(removingLabourer)}
        onOpenChange={(open) => {
          if (!open) {
            setRemovingLabourer(null);
            setRemoveError(null);
          }
        }}
        title="Remove Labourer"
        description="Remove this labourer from the active Labour list?"
        targetName={removingLabourer?.name}
        details={
          removingLabourer
            ? [
                ...(removingLabourer.contact_number
                  ? [{ label: "Phone", value: removingLabourer.contact_number }]
                  : []),
                {
                  label: "Active Orders",
                  value: `${removingLabourer.active_jobs_count}`,
                },
                {
                  label: "Done",
                  value: `${removingLabourer.completed_jobs_count}`,
                },
              ]
            : undefined
        }
        warningNote="Past orders and fitting history stay saved, but this labourer will be hidden from new assignments."
        confirmLabel="Remove Labourer"
        pendingLabel="Removing..."
        isPending={archiveMutation.isPending}
        errorMessage={removeError}
        onConfirm={() => {
          if (removingLabourer) {
            setRemoveError(null);
            archiveMutation.mutate(removingLabourer.id);
          }
        }}
        testId="remove-labourer-confirm-dialog"
      />

      <GiveMaterialDrawer
        open={Boolean(materialTarget)}
        onOpenChange={(open) => {
          if (!open) setMaterialTarget(null);
        }}
        labourer={materialTarget?.labourer || null}
        labourers={labourers}
        prefill={materialTarget?.prefill}
      />
    </div>
  );
}
