import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Package, Pencil, Plus, Trash2 } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useUiShellStore } from "@/hooks/useToastStore";
import { ApiClientError } from "@/services/apiClient";
import { catalogService } from "@/services/catalogService";
import { ConfirmDeleteDialog } from "@/components/shared/ConfirmDeleteDialog";
import { FormField } from "@/components/forms/FormField";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Drawer } from "@/components/ui/drawer";
import { Input, SearchInput } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import type { CatalogCategory, CatalogOption } from "@/types/orders";

type CategoryFilter = "all" | CatalogCategory;

const CATEGORY_META: Array<{
  key: CatalogCategory;
  label: string;
  placeholder: string;
  applicableTo: "id_card" | "lanyard" | "both";
  pillClass: string;
}> = [
  {
    key: "card_type",
    label: "ID Card Type",
    placeholder: "e.g. PVC Glossy, RFID Mifare",
    applicableTo: "id_card",
    pillClass: "border border-blue-300 bg-[#dbeafe] text-blue-950",
  },
  {
    key: "lanyard_size",
    label: "Lanyard Size",
    placeholder: "e.g. 12 mm, 16 mm, 20 mm",
    applicableTo: "lanyard",
    pillClass: "border border-red-300 bg-[#fee2e2] text-red-950",
  },
  {
    key: "holder",
    label: "Holder",
    placeholder: "e.g. Rigid Clear Holder, DST-H",
    applicableTo: "both",
    pillClass: "border border-slate-300 bg-slate-100 text-slate-900",
  },
  {
    key: "hook",
    label: "Hook / Fitting",
    placeholder: "e.g. Dog Hook, England Hook",
    applicableTo: "lanyard",
    pillClass: "border border-red-300 bg-[#fee2e2] text-red-950",
  },
  {
    key: "accessory",
    label: "Other / Accessory",
    placeholder: "e.g. Reel, Clip, Pin",
    applicableTo: "both",
    pillClass: "bg-slate-200 text-slate-900",
  },
];

function normalizeName(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").toLowerCase();
}

export function ItemsPage(): React.ReactElement {
  const queryClient = useQueryClient();
  const { hasPermission } = useAuth();
  const addToast = useUiShellStore((s) => s.addToast);
  const canManageItems = hasPermission("catalog.manage");

  const [categoryFilter, setCategoryFilter] = React.useState<CategoryFilter>("all");
  const [search, setSearch] = React.useState("");

  const [drawerMode, setDrawerMode] = React.useState<"add" | "edit" | null>(null);
  const [editingItem, setEditingItem] = React.useState<CatalogOption | null>(null);
  const [formCategory, setFormCategory] = React.useState<CatalogCategory>("hook");
  const [formName, setFormName] = React.useState("");
  const [formBatchCap, setFormBatchCap] = React.useState("30");
  const [formError, setFormError] = React.useState<string | null>(null);

  const [deletingItem, setDeletingItem] = React.useState<CatalogOption | null>(null);
  const [deleteError, setDeleteError] = React.useState<string | null>(null);

  const {
    data: catalog,
    isLoading,
    isFetching,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["catalog", "overview"],
    queryFn: () => catalogService.getCatalogOverview(),
  });

  const allItems = React.useMemo<CatalogOption[]>(() => {
    if (!catalog) return [];
    return [
      ...(catalog.card_types || []),
      ...(catalog.lanyard_sizes || []),
      ...(catalog.holders || []),
      ...(catalog.hooks || []),
      ...(catalog.accessories || []),
    ];
  }, [catalog]);

  const countsByCategory = React.useMemo(() => {
    const counts: Record<CatalogCategory, number> = {
      card_type: catalog?.card_types?.length ?? 0,
      lanyard_size: catalog?.lanyard_sizes?.length ?? 0,
      holder: catalog?.holders?.length ?? 0,
      hook: catalog?.hooks?.length ?? 0,
      accessory: catalog?.accessories?.length ?? 0,
    };
    return counts;
  }, [catalog]);

  const filteredItems = React.useMemo(() => {
    const q = normalizeName(search);
    return allItems.filter((item) => {
      if (categoryFilter !== "all" && item.category !== categoryFilter) return false;
      if (q && !normalizeName(item.name).includes(q)) return false;
      return true;
    });
  }, [allItems, categoryFilter, search]);

  const duplicateMatch = React.useMemo(() => {
    const targetNorm = normalizeName(formName);
    if (!targetNorm) return null;
    const cat = drawerMode === "edit" && editingItem ? editingItem.category : formCategory;
    return (
      allItems.find(
        (opt) =>
          opt.category === cat &&
          normalizeName(opt.name) === targetNorm &&
          opt.id !== editingItem?.id,
      ) || null
    );
  }, [allItems, formName, formCategory, drawerMode, editingItem]);

  const openAddDrawer = () => {
    setDrawerMode("add");
    setEditingItem(null);
    setFormCategory(categoryFilter === "all" ? "hook" : categoryFilter);
    setFormName("");
    setFormBatchCap("30");
    setFormError(null);
  };

  const openEditDrawer = (item: CatalogOption) => {
    setDrawerMode("edit");
    setEditingItem(item);
    setFormCategory(item.category);
    setFormName(item.name);
    setFormBatchCap(item.batch_capacity ? String(item.batch_capacity) : "30");
    setFormError(null);
  };

  const createMutation = useMutation({
    mutationFn: () => {
      const cleaned = formName.trim().replace(/\s+/g, " ");
      const meta = CATEGORY_META.find((m) => m.key === formCategory);
      const parsedCap = Number.parseInt(formBatchCap.trim(), 10);
      return catalogService.createOption({
        category: formCategory,
        name: cleaned,
        applicable_to: meta?.applicableTo || "both",
        batch_capacity:
          formCategory === "lanyard_size" && Number.isFinite(parsedCap) && parsedCap > 0
            ? parsedCap
            : undefined,
        strict: true,
      });
    },
    onSuccess: (created) => {
      setDrawerMode(null);
      setFormError(null);
      void queryClient.invalidateQueries({ queryKey: ["catalog"] });
      addToast({
        title: "Item Added",
        description: `'${created.name}' is now available across Orders and Labour.`,
        variant: "success",
      });
    },
    onError: (err) => {
      setFormError(err instanceof ApiClientError ? err.message : "Could not save item option.");
    },
  });

  const updateMutation = useMutation({
    mutationFn: () => {
      const cleaned = formName.trim().replace(/\s+/g, " ");
      const parsedCap = Number.parseInt(formBatchCap.trim(), 10);
      return catalogService.updateOption(editingItem!.id, {
        name: cleaned,
        batch_capacity:
          editingItem!.category === "lanyard_size" &&
          Number.isFinite(parsedCap) &&
          parsedCap > 0
            ? parsedCap
            : undefined,
      });
    },
    onSuccess: (updated) => {
      setDrawerMode(null);
      setEditingItem(null);
      setFormError(null);
      void queryClient.invalidateQueries({ queryKey: ["catalog"] });
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
      addToast({
        title: "Item Updated",
        description: `Updated option to '${updated.name}'.`,
        variant: "success",
      });
    },
    onError: (err) => {
      setFormError(err instanceof ApiClientError ? err.message : "Could not update item option.");
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (optionId: string) => catalogService.deleteOption(optionId),
    onSuccess: () => {
      setDeletingItem(null);
      setDeleteError(null);
      void queryClient.invalidateQueries({ queryKey: ["catalog"] });
      addToast({
        title: "Item Removed",
        description: "Removed from active dropdown choices.",
        variant: "success",
      });
    },
    onError: (err) => {
      setDeleteError(err instanceof ApiClientError ? err.message : "Could not remove item option.");
    },
  });

  const handleSubmitDrawer = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formName.trim()) {
      setFormError("Enter an item name.");
      return;
    }
    if (duplicateMatch) {
      setFormError(`'${duplicateMatch.name}' already exists in this category.`);
      return;
    }
    setFormError(null);
    if (drawerMode === "edit" && editingItem) {
      updateMutation.mutate();
    } else {
      createMutation.mutate();
    }
  };

  const activeCategoryMeta = CATEGORY_META.find(
    (m) => m.key === (drawerMode === "edit" && editingItem ? editingItem.category : formCategory),
  );

  return (
    <div
      className="flex flex-col space-y-2.5 lg:h-[calc(100dvh-4.25rem)] lg:overflow-hidden"
      data-testid="items-page"
    >
      <Card className="flex flex-col overflow-hidden lg:min-h-0 lg:flex-1">
        <CardHeader className="shrink-0 space-y-2.5 bg-slate-50/40 px-3.5 py-2.5">
          <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
            <div className="w-full sm:w-72 lg:w-80">
              <SearchInput
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onClear={() => setSearch("")}
                placeholder="Search item options..."
                className="bg-white"
              />
            </div>

            {canManageItems ? (
              <div className="flex shrink-0 items-center gap-2">
                <Button
                  onClick={openAddDrawer}
                  data-testid="open-add-item-drawer-btn"
                >
                  <Plus className="h-4 w-4" />
                  Add Item
                </Button>
              </div>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setCategoryFilter("all")}
              data-testid="items-cat-tab-all"
              className={cn(
                "rounded-[4px] px-2.5 py-1 text-xs font-semibold transition-colors",
                categoryFilter === "all"
                  ? "bg-slate-900 text-white"
                  : "border border-slate-200 bg-white text-slate-800 hover:bg-slate-100",
              )}
            >
              All ({allItems.length})
            </button>
            {CATEGORY_META.map((cat) => (
              <button
                key={cat.key}
                type="button"
                onClick={() => setCategoryFilter(cat.key)}
                data-testid={`items-cat-tab-${cat.key}`}
                className={cn(
                  "rounded-[4px] px-2.5 py-1 text-xs font-semibold transition-colors",
                  categoryFilter === cat.key
                    ? "bg-slate-900 text-white"
                    : "border border-slate-200 bg-white text-slate-800 hover:bg-slate-100",
                )}
              >
                {cat.label} ({countsByCategory[cat.key]})
              </button>
            ))}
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
            <div className="py-12 text-center">
              <Spinner label="Loading item options..." />
            </div>
          ) : isError ? (
            <div className="py-12 text-center">
              <p className="text-xs text-red-600">Unable to load items list.</p>
              <Button variant="outline" size="sm" className="mt-3" onClick={() => void refetch()}>
                Retry
              </Button>
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="px-4 py-12 text-center">
              <Package className="mx-auto h-7 w-7 text-slate-300" />
              <p className="mt-2 text-sm font-medium text-slate-800">
                {allItems.length === 0 ? "No items added yet" : "No matching item options"}
              </p>
              <p className="mt-1 text-xs text-slate-600">
                {allItems.length === 0
                  ? "Items added here or during order creation appear here and stay unique."
                  : "Try clearing the search or choosing another category."}
              </p>
              {canManageItems && allItems.length === 0 ? (
                <Button size="sm" className="mt-4" onClick={openAddDrawer}>
                  <Plus className="h-3.5 w-3.5" />
                  Add First Item
                </Button>
              ) : null}
            </div>
          ) : (
            <Table
              embedded
              stickyHeader
              wrapperClassName="lg:min-h-0 lg:flex-1 overflow-y-auto"
            >
              <TableHeader className="border-b border-slate-800 bg-[#111827]">
                <TableRow className="border-b border-slate-800 hover:bg-transparent">
                  <TableHead className="border-r border-slate-700/70 px-3 text-left text-white">
                    Item Name
                  </TableHead>
                  <TableHead className="border-r border-slate-700/70 px-3 text-left text-white">
                    Category
                  </TableHead>
                  <TableHead className="hidden border-r border-slate-700/70 px-3 text-left text-white sm:table-cell">
                    Applies To
                  </TableHead>
                  <TableHead className="w-[1%] min-w-[74px] max-w-[104px] whitespace-nowrap border-r border-slate-700/70 px-3 text-center text-white">
                    Orders
                  </TableHead>
                  <TableHead className="hidden w-[1%] min-w-[88px] max-w-[120px] whitespace-nowrap border-r border-slate-700/70 px-3 text-right text-white md:table-cell">
                    Batch Size
                  </TableHead>
                  {canManageItems ? (
                    <TableHead className="w-[1%] min-w-[84px] max-w-[120px] whitespace-nowrap px-3 text-right text-white">Actions</TableHead>
                  ) : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredItems.map((item) => {
                  const catMeta = CATEGORY_META.find((m) => m.key === item.category);
                  return (
                    <TableRow
                      key={item.id}
                      className="border-b border-slate-200 bg-white even:bg-slate-50/55 transition-colors hover:bg-blue-50/45"
                    >
                      <TableCell className="border-r border-slate-200/80 px-3 py-1 font-medium text-slate-900">
                        {item.name}
                      </TableCell>
                      <TableCell className="border-r border-slate-200/80 px-3 py-1 whitespace-nowrap">
                        <span
                          className={cn(
                            "inline-flex h-[24px] min-h-[24px] items-center justify-center rounded-[3px] border border-slate-500/70 px-2.5 text-[11px] font-medium leading-none tracking-wide uppercase whitespace-nowrap",
                            catMeta?.pillClass || "bg-slate-200 text-slate-800",
                          )}
                        >
                          {item.category_label}
                        </span>
                      </TableCell>
                      <TableCell className="hidden border-r border-slate-200/80 px-3 py-2 text-xs text-slate-700 sm:table-cell">
                        {item.applicable_to === "id_card"
                          ? "ID Cards"
                          : item.applicable_to === "lanyard"
                            ? "Lanyards"
                            : "ID Cards & Lanyards"}
                      </TableCell>
                      <TableCell className="border-r border-slate-200/80 px-3 py-2 text-center tabular-nums">
                        <span className="inline-flex min-w-[1.75rem] items-center justify-center rounded-[4px] border border-slate-200 bg-slate-100/80 px-1.5 py-0.5 text-xs font-medium text-slate-800">
                          {item.usage_count ?? 0}
                        </span>
                      </TableCell>
                      <TableCell className="hidden border-r border-slate-200/80 px-3 py-2 text-right text-xs text-slate-700 tabular-nums md:table-cell">
                        {item.batch_capacity ? `${item.batch_capacity} pcs/batch` : "—"}
                      </TableCell>
                      {canManageItems ? (
                        <TableCell className="px-3 py-2 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => openEditDrawer(item)}
                              data-testid={`edit-item-opt-${item.id}`}
                              className="h-7 gap-1 border-slate-300 px-2.5 text-xs font-semibold text-slate-800 hover:border-blue-400 hover:bg-blue-50 hover:text-blue-700"
                            >
                              <Pencil className="h-3 w-3 shrink-0" />
                              Edit
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setDeleteError(null);
                                setDeletingItem(item);
                              }}
                              data-testid={`remove-item-opt-${item.id}`}
                              className="h-7 w-7 border-slate-300 !p-0 text-slate-700 hover:border-red-300 hover:bg-red-50 hover:text-red-700"
                              title={`Remove ${item.name}`}
                              aria-label={`Remove ${item.name}`}
                            >
                              <Trash2 className="h-3.5 w-3.5 shrink-0" />
                            </Button>
                          </div>
                        </TableCell>
                      ) : null}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Add / Edit Item Drawer */}
      <Drawer
        open={Boolean(drawerMode)}
        onOpenChange={(open) => {
          if (!open) {
            setDrawerMode(null);
            setEditingItem(null);
            setFormError(null);
          }
        }}
        title={drawerMode === "edit" ? `Edit ${editingItem?.name || "Item"}` : "Add Unique Item Option"}
        size="sm"
      >
        <form onSubmit={handleSubmitDrawer} className="space-y-4">
          {formError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[4px] border border-red-200 bg-red-50 p-2.5 text-xs text-red-700"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{formError}</span>
            </div>
          ) : null}

          <FormField id="item-category-select" label="Category" required>
            <Select
              id="item-category-select"
              value={drawerMode === "edit" && editingItem ? editingItem.category : formCategory}
              disabled={drawerMode === "edit"}
              onChange={(e) => {
                setFormCategory(e.target.value as CatalogCategory);
                setFormError(null);
              }}
              data-testid="item-category-select"
            >
              {CATEGORY_META.map((cat) => (
                <option key={cat.key} value={cat.key}>
                  {cat.label}
                </option>
              ))}
            </Select>
          </FormField>

          <FormField id="item-name-input" label="Option Name" required>
            <Input
              id="item-name-input"
              value={formName}
              onChange={(e) => {
                setFormName(e.target.value);
                setFormError(null);
              }}
              placeholder={activeCategoryMeta?.placeholder || "Enter option name..."}
              data-testid="item-name-input"
              required
            />
          </FormField>

          {duplicateMatch ? (
            <p className="text-xs font-medium text-amber-700" data-testid="item-duplicate-warning">
              &ldquo;{duplicateMatch.name}&rdquo; already exists in this category.
            </p>
          ) : null}

          {(drawerMode === "edit" ? editingItem?.category : formCategory) === "lanyard_size" ? (
            <FormField
              id="item-batch-cap-input"
              label="Pieces Per Batch"
              hint="Used to calculate printing batches (e.g. 30 for 16 mm)."
            >
              <Input
                id="item-batch-cap-input"
                type="number"
                min={1}
                max={500}
                value={formBatchCap}
                onChange={(e) => setFormBatchCap(e.target.value)}
                data-testid="item-batch-cap-input"
              />
            </FormField>
          ) : null}

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => setDrawerMode(null)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={
                createMutation.isPending ||
                updateMutation.isPending ||
                !formName.trim() ||
                Boolean(duplicateMatch)
              }
              data-testid="save-item-opt-btn"
            >
              {createMutation.isPending || updateMutation.isPending
                ? "Saving..."
                : drawerMode === "edit"
                  ? "Save Changes"
                  : "Add Item"}
            </Button>
          </div>
        </form>
      </Drawer>

      <ConfirmDeleteDialog
        open={Boolean(deletingItem)}
        onOpenChange={(open) => {
          if (!open) {
            setDeletingItem(null);
            setDeleteError(null);
          }
        }}
        title="Remove Item Option"
        description="Remove this option from active Order Creation and Labour dropdowns?"
        targetName={deletingItem?.name}
        details={
          deletingItem
            ? [{ label: "Category", value: deletingItem.category_label }]
            : undefined
        }
        warningNote="Existing orders using this option remain unaffected. Enter the 6-digit PIN to confirm."
        confirmLabel="Remove Item"
        pendingLabel="Removing..."
        requirePin
        isPending={deleteMutation.isPending}
        errorMessage={deleteError}
        onConfirm={() => {
          if (deletingItem) {
            setDeleteError(null);
            deleteMutation.mutate(deletingItem.id);
          }
        }}
        testId="delete-item-option-confirm-dialog"
      />
    </div>
  );
}
