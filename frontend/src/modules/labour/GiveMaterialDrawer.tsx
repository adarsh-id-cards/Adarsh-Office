import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, ArrowDownLeft, ArrowUpRight, Layers, Plus } from "lucide-react";
import { catalogService } from "@/services/catalogService";
import { labourService } from "@/services/labourService";
import { ApiClientError } from "@/services/apiClient";
import { useUiShellStore } from "@/hooks/useToastStore";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { FormField } from "@/components/forms/FormField";
import type { LabourerRecord } from "@/types/labour";

const PRESET_UNITS = ["pcs", "rolls", "meters", "kg", "boxes", "packets"] as const;

export interface MaterialPrefill {
  materialName?: string;
  unit?: string;
  quantity?: number;
  transactionType?: "given" | "returned";
  notes?: string;
}

interface GiveMaterialDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  labourer: LabourerRecord | null;
  labourers?: LabourerRecord[];
  prefill?: MaterialPrefill | null;
}

export function GiveMaterialDrawer({
  open,
  onOpenChange,
  labourer,
  labourers = [],
  prefill,
}: GiveMaterialDrawerProps): React.ReactElement | null {
  const queryClient = useQueryClient();
  const addToast = useUiShellStore((state) => state.addToast);
  const datalistId = React.useId();

  const [selectedLabourerId, setSelectedLabourerId] = React.useState("");
  const [transactionType, setTransactionType] = React.useState<"given" | "returned">("given");
  const [selectedCatalogOption, setSelectedCatalogOption] = React.useState("");
  const [materialName, setMaterialName] = React.useState("");
  const [unitChoice, setUnitChoice] = React.useState<string>("pcs");
  const [customUnit, setCustomUnit] = React.useState("");
  const [quantity, setQuantity] = React.useState<string>("");
  const [notes, setNotes] = React.useState<string>("");
  const [selectedJobId, setSelectedJobId] = React.useState<string>("");
  const [error, setError] = React.useState<string | null>(null);
  const keepOpenAfterSaveRef = React.useRef(false);

  const effectiveLabourer = React.useMemo(() => {
    if (labourer) return labourer;
    if (!selectedLabourerId) return null;
    return labourers.find((l) => l.id === selectedLabourerId) || null;
  }, [labourer, labourers, selectedLabourerId]);

  const effectiveLabourerId = effectiveLabourer?.id || "";

  // Pull live specification options configured on the Order Creation form
  const { data: catalog } = useQuery({
    queryKey: ["catalog", "overview"],
    queryFn: () => catalogService.getCatalogOverview(),
    enabled: open,
  });

  // Fetch live material balances for the active labourer so advance/unassigned entries reflect immediately
  const { data: liveMaterials } = useQuery({
    queryKey: ["labourers", "materials", effectiveLabourerId],
    queryFn: () => labourService.getLabourerMaterials(effectiveLabourerId),
    enabled: Boolean(open && effectiveLabourerId),
  });

  React.useEffect(() => {
    if (!open) return;
    setError(null);
    setSelectedLabourerId(labourer?.id || labourers[0]?.id || "");
    setTransactionType(prefill?.transactionType || "given");
    setSelectedCatalogOption("");
    setMaterialName(prefill?.materialName || "");
    setNotes(prefill?.notes || "");
    const rawUnit = (prefill?.unit || "pcs").trim();
    const matchedPreset = PRESET_UNITS.find((u) => u.toLowerCase() === rawUnit.toLowerCase());
    if (matchedPreset) {
      setUnitChoice(matchedPreset);
      setCustomUnit("");
    } else if (rawUnit) {
      setUnitChoice("custom");
      setCustomUnit(rawUnit);
    } else {
      setUnitChoice("pcs");
      setCustomUnit("");
    }
    setQuantity(prefill?.quantity && prefill.quantity > 0 ? String(prefill.quantity) : "");
    setSelectedJobId("");
  }, [open, prefill, labourer?.id, labourers]);

  const effectiveUnit =
    unitChoice === "custom" ? customUnit.trim() || "pcs" : unitChoice;

  const balances = liveMaterials?.balances || effectiveLabourer?.material_balances || [];
  const shortfalls = balances.filter(
    (b) =>
      !b.name.trim().toLowerCase().startsWith("printed lanyards") &&
      b.more_to_give_quantity > 0,
  );
  const existingOnHand = balances.filter(
    (b) =>
      !b.name.trim().toLowerCase().startsWith("printed lanyards") &&
      b.on_hand_quantity > 0,
  );
  const activeJobs = effectiveLabourer?.active_jobs || [];

  // Build grouped fitting options directly from Order Configuration catalog
  const catalogMaterialGroups = React.useMemo(() => {
    const groups: Array<{ label: string; items: Array<{ name: string; unit: string }> }> = [];
    if (!catalog) return groups;

    if (catalog.lanyard_sizes.length > 0) {
      groups.push({
        label: "Jointers / Clamps",
        items: catalog.lanyard_sizes.map((sz) => ({ name: `Jointer (${sz.name})`, unit: "pcs" })),
      });
    }
    if (catalog.hooks.length > 0) {
      groups.push({
        label: "Hooks / Fittings",
        items: catalog.hooks.map((h) => ({ name: h.name, unit: "pcs" })),
      });
    }
    if (catalog.holders.length > 0) {
      groups.push({
        label: "ID Card Holders",
        items: catalog.holders.map((h) => ({ name: h.name, unit: "pcs" })),
      });
    }
    if (catalog.accessories.length > 0) {
      groups.push({
        label: "Additional Accessories",
        items: catalog.accessories.map((a) => ({ name: a.name, unit: "pcs" })),
      });
    }
    return groups;
  }, [catalog]);

  const suggestionNames = React.useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const b of balances) {
      const k = b.name.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        list.push(b.name);
      }
    }
    for (const grp of catalogMaterialGroups) {
      for (const item of grp.items) {
        const k = item.name.toLowerCase();
        if (!seen.has(k)) {
          seen.add(k);
          list.push(item.name);
        }
      }
    }
    return list;
  }, [balances, catalogMaterialGroups]);

  const applySelectedOption = (name: string, unit: string) => {
    setMaterialName(name);
    const matched = PRESET_UNITS.find((u) => u.toLowerCase() === unit.toLowerCase());
    if (matched) {
      setUnitChoice(matched);
      setCustomUnit("");
    } else if (unit) {
      setUnitChoice("custom");
      setCustomUnit(unit);
    }
  };

  const submitMutation = useMutation({
    mutationFn: () => {
      if (!effectiveLabourerId) {
        throw new Error("Select a labourer first.");
      }
      const parsedQty = Number(quantity);
      if (!materialName.trim()) {
        throw new Error("Enter a material name.");
      }
      if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
        throw new Error("Enter a quantity greater than zero.");
      }
      return labourService.recordLabourerMaterial(effectiveLabourerId, {
        material_name: materialName.trim(),
        unit: effectiveUnit,
        quantity: parsedQty,
        transaction_type: transactionType,
        notes: notes.trim(),
        production_job: selectedJobId || null,
      });
    },
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ["labourers"] });
      void queryClient.invalidateQueries({ queryKey: ["labour"] });
      addToast({
        title:
          transactionType === "given"
            ? "Raw Material Given"
            : "Material Return Recorded",
        description: `${res.transaction.quantity.toLocaleString("en-IN")} ${res.transaction.unit} of ${res.transaction.material_name} saved for ${effectiveLabourer?.name || "labourer"}.`,
        variant: "success",
      });
      if (keepOpenAfterSaveRef.current) {
        keepOpenAfterSaveRef.current = false;
        setSelectedCatalogOption("");
        setMaterialName("");
        setQuantity("");
        setNotes("");
        setError(null);
      } else {
        onOpenChange(false);
      }
    },
    onError: (err) => {
      keepOpenAfterSaveRef.current = false;
      const msg =
        err instanceof ApiClientError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Could not save material record.";
      setError(msg);
    },
  });

  if (!open && !labourer && labourers.length === 0) return null;

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      title={
        effectiveLabourer
          ? `Raw Material Record — ${effectiveLabourer.name}`
          : "Record Raw Material Entry"
      }
      description="Give or return fitting items anytime — works with or without an assigned order."
      size="md"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          keepOpenAfterSaveRef.current = false;
          submitMutation.mutate();
        }}
        className="space-y-4"
      >
        {error ? (
          <div className="flex items-start gap-2 rounded-[4px] border border-red-200 bg-red-50 p-2.5 text-xs text-red-700">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        ) : null}

        {/* Labourer Picker when opened from top-level Give Material action */}
        {!labourer ? (
          <FormField id="material-labourer-select" label="Labourer" required>
            <Select
              id="material-labourer-select"
              value={selectedLabourerId}
              onChange={(e) => {
                setSelectedLabourerId(e.target.value);
                setSelectedJobId("");
                setError(null);
              }}
              data-testid="material-labourer-select"
            >
              <option value="">Choose labourer...</option>
              {labourers.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                  {l.contact_number ? ` (${l.contact_number})` : ""}
                </option>
              ))}
            </Select>
          </FormField>
        ) : null}

        {/* Transaction Type Switcher */}
        <div className="grid h-9 grid-cols-2 gap-1 rounded-[4px] border border-slate-200 bg-slate-100 p-0.5">
          <button
            type="button"
            onClick={() => setTransactionType("given")}
            className={cn(
              "inline-flex h-full items-center justify-center gap-1.5 rounded-[3px] px-3 text-xs font-semibold transition-colors",
              transactionType === "given"
                ? "bg-blue-600 text-white shadow-sm"
                : "text-slate-600 hover:text-slate-900",
            )}
            data-testid="material-type-given-btn"
          >
            <ArrowUpRight className="h-3.5 w-3.5" />
            Give Material (+)
          </button>
          <button
            type="button"
            onClick={() => setTransactionType("returned")}
            className={cn(
              "inline-flex h-full items-center justify-center gap-1.5 rounded-[3px] px-3 text-xs font-semibold transition-colors",
              transactionType === "returned"
                ? "bg-slate-800 text-white shadow-sm"
                : "text-slate-600 hover:text-slate-900",
            )}
            data-testid="material-type-returned-btn"
          >
            <ArrowDownLeft className="h-3.5 w-3.5" />
            Return / Deduct (−)
          </button>
        </div>

        {/* Quick-Fill Still To Give Chips */}
        {transactionType === "given" && shortfalls.length > 0 ? (
          <div className="space-y-1.5 rounded-[4px] border border-amber-200 bg-amber-50/60 p-3">
            <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-amber-900">
              <Layers className="h-3.5 w-3.5 text-amber-700" />
              Pending To Give
            </p>
            <div className="flex flex-wrap gap-1.5">
              {shortfalls.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    applySelectedOption(item.name, item.unit);
                    setQuantity(String(item.more_to_give_quantity));
                  }}
                  className="inline-flex items-center gap-1 rounded-[4px] border border-amber-300 bg-white px-2.5 py-1 text-xs font-medium text-amber-950 transition hover:border-amber-500 hover:bg-amber-50"
                >
                  <span className="font-semibold text-amber-800">
                    +{item.more_to_give_quantity.toLocaleString("en-IN")} {item.unit}
                  </span>
                  <span>{item.name}</span>
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {/* Quick-Fill Held Chips (shown when returning, or as stock visibility when giving) */}
        {existingOnHand.length > 0 ? (
          <div className="space-y-1.5 rounded-[4px] border border-slate-200 bg-slate-50/80 p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-700">
              Currently With {effectiveLabourer?.name || "Labourer"}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {existingOnHand.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    applySelectedOption(item.name, item.unit);
                    if (transactionType === "returned") {
                      setQuantity(String(item.on_hand_quantity));
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-[4px] border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 transition hover:border-slate-500 hover:bg-slate-50"
                >
                  <span className="font-semibold text-blue-700">
                    {item.on_hand_quantity.toLocaleString("en-IN")} {item.unit}
                  </span>
                  <span>{item.name}</span>
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {/* Dynamic Selector Synced With Order Configuration Form */}
        {catalogMaterialGroups.length > 0 ? (
          <FormField
            id="catalog-material-preset"
            label="Pick Fitting / Item From Order Options"
            hint="Jointers, hooks, holders, accessories — or type any custom material below."
          >
            <Select
              id="catalog-material-preset"
              value={selectedCatalogOption}
              onChange={(e) => {
                const raw = e.target.value;
                setSelectedCatalogOption(raw);
                if (!raw) return;
                const [pickedName, pickedUnit] = raw.split("::");
                if (pickedName) {
                  applySelectedOption(pickedName, pickedUnit || "pcs");
                }
              }}
            >
              <option value="">— Select from Order options or type custom below —</option>
              {catalogMaterialGroups.map((grp) => (
                <optgroup key={grp.label} label={grp.label}>
                  {grp.items.map((opt) => (
                    <option key={`${grp.label}-${opt.name}`} value={`${opt.name}::${opt.unit}`}>
                      {opt.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </Select>
          </FormField>
        ) : null}

        <FormField
          id="material-name-input"
          label="Item / Material Name (Selected or Custom)"
          required
        >
          <div>
            <Input
              id="material-name-input"
              list={datalistId}
              value={materialName}
              onChange={(e) => {
                setMaterialName(e.target.value);
                setSelectedCatalogOption("");
              }}
              placeholder="e.g. Metal Dog Hook, Jointer (16 mm), Transparent Soft PVC Holder..."
              data-testid="material-name-input"
              required
            />
            <datalist id={datalistId}>
              {suggestionNames.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </div>
        </FormField>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <FormField id="material-qty-input" label="Quantity" required>
            <Input
              id="material-qty-input"
              type="number"
              step="any"
              min="0.01"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              placeholder="e.g. 500 or 2.5"
              data-testid="material-qty-input"
              required
            />
          </FormField>

          <FormField id="material-unit-select" label="Unit" required>
            <Select
              id="material-unit-select"
              value={unitChoice}
              onChange={(e) => setUnitChoice(e.target.value)}
              data-testid="material-unit-select"
            >
              {PRESET_UNITS.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
              <option value="custom">Custom unit...</option>
            </Select>
          </FormField>
        </div>

        {unitChoice === "custom" ? (
          <FormField id="material-custom-unit" label="Custom Unit Name" required>
            <Input
              id="material-custom-unit"
              value={customUnit}
              onChange={(e) => setCustomUnit(e.target.value)}
              placeholder="e.g. bundles, sheets, spools, sets"
              data-testid="material-custom-unit-input"
              required
            />
          </FormField>
        ) : null}

        <FormField
          id="material-order-link"
          label="Order Reference (Optional)"
          hint={
            activeJobs.length > 0
              ? "Leave on General Stock to record without linking to a specific order."
              : "No active order assigned — this entry will be recorded as general stock for this labourer."
          }
        >
          <Select
            id="material-order-link"
            value={selectedJobId}
            onChange={(e) => setSelectedJobId(e.target.value)}
            data-testid="material-order-link-select"
          >
            <option value="">General Stock / No Order Assigned</option>
            {activeJobs.map((aj) => (
              <option key={aj.assignment_id} value={aj.job_id}>
                {aj.order_number} · {aj.item_name} ({aj.assigned_quantity.toLocaleString("en-IN")} pcs)
              </option>
            ))}
          </Select>
        </FormField>

        <FormField id="material-notes-input" label="Remarks / Notes (Optional)">
          <Input
            id="material-notes-input"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="e.g. Advance stock given, extra roll, returned unused..."
            data-testid="material-notes-input"
          />
        </FormField>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={
              submitMutation.isPending ||
              !effectiveLabourerId ||
              !materialName.trim() ||
              !quantity
            }
            onClick={() => {
              setError(null);
              keepOpenAfterSaveRef.current = true;
              submitMutation.mutate();
            }}
            data-testid="submit-material-add-another-btn"
          >
            <Plus className="h-3.5 w-3.5" />
            Save &amp; Add Another
          </Button>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={
                submitMutation.isPending ||
                !effectiveLabourerId ||
                !materialName.trim() ||
                !quantity
              }
              data-testid="submit-material-tx-btn"
            >
              {submitMutation.isPending
                ? "Saving..."
                : transactionType === "given"
                  ? "Save Given Material"
                  : "Save Return / Deduction"}
            </Button>
          </div>
        </div>
      </form>
    </Drawer>
  );
}
