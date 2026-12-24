import * as React from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowUpDown,
  CheckCircle2,
  CreditCard,
  History,
  RotateCcw,
  Save,
  Tag,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { ApiClientError } from "@/services/apiClient";
import { catalogService } from "@/services/catalogService";
import { orderService, type OrderUpdatePayload } from "@/services/orderService";
import { ConfirmDeleteDialog, type ConfirmDeleteDetail } from "@/components/shared/ConfirmDeleteDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { cn, formatDateTimeIST } from "@/lib/utils";
import type {
  AccessoryRequirement,
  AttachmentParty,
  CardOrientation,
  CardPrintingSide,
  CatalogOption,
  OrderDetailRecord,
  OrderItemRecord,
} from "@/types/orders";

interface OrderDetailDrawerProps {
  orderId: string | null;
  orderNumber?: string;
  onOpenChange: (open: boolean) => void;
}

interface CategoryItemDraft {
  existingId: string | null;
  quantityText: string;
  cardOrientation: CardOrientation;
  cardPrinting: CardPrintingSide;
  cardTypeOption: string;
  cardTypeCustomName: string;
  lanyardSizeOption: string;
  holderValue: string;
  hookValue: string;
  attachmentParty: AttachmentParty;
  notes: string;
}

interface OrderEditDraft {
  orderDate: string;
  expectedCompletionDate: string;
  notes: string;
  idCard: CategoryItemDraft;
  lanyard: CategoryItemDraft;
}

const HOLDER_NONE = "__none__";
const HOLDER_LATER = "__later__";

function encodeOptionRequirement(
  requirement: AccessoryRequirement | undefined,
  optionId: string | null | undefined,
): string {
  if (requirement === "attach_later") return HOLDER_LATER;
  if (requirement === "not_required" || requirement === "not_selected") return HOLDER_NONE;
  return optionId || HOLDER_NONE;
}

function decodeOptionRequirement(encoded: string): {
  requirement: AccessoryRequirement;
  optionId: string | null;
} {
  if (encoded === HOLDER_LATER) {
    return { requirement: "attach_later", optionId: null };
  }
  if (!encoded || encoded === HOLDER_NONE) {
    return { requirement: "not_required", optionId: null };
  }
  return { requirement: "required", optionId: encoded };
}

function createDraftFromOrder(order: OrderDetailRecord): OrderEditDraft {
  const idCardItem = order.items.find((item) => item.category === "id_card");
  const lanyardItem = order.items.find((item) => item.category === "lanyard");

  return {
    orderDate: order.order_date || "",
    expectedCompletionDate: order.expected_completion_date || "",
    notes: order.notes || "",
    idCard: idCardItem
      ? {
          existingId: idCardItem.id,
          quantityText: String(idCardItem.ordered_quantity),
          cardOrientation: idCardItem.card_orientation || "vertical",
          cardPrinting: idCardItem.card_printing || "double_sided",
          cardTypeOption: idCardItem.card_type_option || (idCardItem.card_type_custom_name ? "__custom__" : ""),
          cardTypeCustomName: idCardItem.card_type_custom_name || "",
          lanyardSizeOption: "",
          holderValue: encodeOptionRequirement(idCardItem.holder_requirement, idCardItem.holder_option),
          hookValue: HOLDER_NONE,
          attachmentParty: "not_applicable",
          notes: idCardItem.notes || "",
        }
      : {
          existingId: null,
          quantityText: "0",
          cardOrientation: "vertical",
          cardPrinting: "double_sided",
          cardTypeOption: "",
          cardTypeCustomName: "",
          lanyardSizeOption: "",
          holderValue: HOLDER_NONE,
          hookValue: HOLDER_NONE,
          attachmentParty: "not_applicable",
          notes: "",
        },
    lanyard: lanyardItem
      ? {
          existingId: lanyardItem.id,
          quantityText: String(lanyardItem.ordered_quantity),
          cardOrientation: "",
          cardPrinting: "",
          cardTypeOption: "",
          cardTypeCustomName: "",
          lanyardSizeOption: lanyardItem.lanyard_size_option || "",
          holderValue: encodeOptionRequirement(lanyardItem.holder_requirement, lanyardItem.holder_option),
          hookValue: encodeOptionRequirement(lanyardItem.hook_requirement, lanyardItem.hook_option),
          attachmentParty: lanyardItem.attachment_party || "completed_by_adarsh",
          notes: lanyardItem.notes || "",
        }
      : {
          existingId: null,
          quantityText: "0",
          cardOrientation: "",
          cardPrinting: "",
          cardTypeOption: "",
          cardTypeCustomName: "",
          lanyardSizeOption: "",
          holderValue: HOLDER_NONE,
          hookValue: HOLDER_NONE,
          attachmentParty: "completed_by_adarsh",
          notes: "",
        },
  };
}

function mergeCatalogWithSelected(
  catalogList: CatalogOption[] | undefined,
  selectedDetail: CatalogOption | null | undefined,
): CatalogOption[] {
  const base = [...(catalogList ?? [])];
  if (selectedDetail && !base.some((opt) => opt.id === selectedDetail.id)) {
    base.unshift(selectedDetail);
  }
  return base;
}

function getSimpleItemStatus(item: OrderItemRecord | undefined): {
  text: string;
  toneClass: string;
} {
  if (!item) {
    return {
      text: "Not Added Yet",
      toneClass: "border-slate-300 bg-white text-slate-700",
    };
  }
  const ordered = item.ordered_quantity;
  const dispatched = item.dispatched_quantity;
  const nilQty = item.nil_quantity ?? 0;
  const left = Math.max(0, ordered - dispatched - nilQty);
  const job = item.production_job;

  if (ordered > 0 && left === 0) {
    return {
      text: nilQty > 0 ? `Closed (${dispatched} sent, ${nilQty} nil)` : "Dispatched",
      toneClass: "border-emerald-600 bg-emerald-600 text-white",
    };
  }
  if (dispatched > 0) {
    return {
      text: `${dispatched} sent · ${left} left`,
      toneClass: "border-amber-500 bg-amber-500 text-white",
    };
  }
  if (job?.is_ready_for_dispatch) {
    return {
      text: `Ready in office`,
      toneClass: "border-emerald-600 bg-emerald-600 text-white",
    };
  }
  if (job?.printing_status === "completed") {
    const splitWorkers = (job.making_assignments || [])
      .filter((a) => a.location === "by_labour" && a.labourer_name)
      .map((a) => a.labourer_name);
    if (job.making_location === "in_office") {
      return { text: "At fitting (Office)", toneClass: "border-slate-400 bg-white text-slate-900" };
    }
    if (splitWorkers.length > 0) {
      return { text: `Fitting: ${splitWorkers.join(", ")}`, toneClass: "border-slate-400 bg-white text-slate-900" };
    }
    if (job.making_labourer_name) {
      return { text: `Fitting: ${job.making_labourer_name}`, toneClass: "border-slate-400 bg-white text-slate-900" };
    }
    if (job.making_location === "by_labour") {
      return { text: "Needs fitting assignment", toneClass: "border-amber-500 bg-amber-500 text-white" };
    }
    return { text: "Printed · waiting fitting", toneClass: "border-slate-400 bg-white text-slate-900" };
  }
  if (job?.printing_status === "in_progress" || job?.printing_status === "partially_printed") {
    return { text: "In printing", toneClass: "border-slate-400 bg-white text-slate-900" };
  }
  return { text: "In queue", toneClass: "border-slate-400 bg-white text-slate-800" };
}

function simplifyTimelineText(summary: string, orderNumber: string): string {
  let clean = (summary || "").trim();
  if (!clean) return "";

  if (orderNumber) {
    clean = clean
      .replace(new RegExp(`^Updated\\s+${orderNumber}:\\s*`, "i"), "Edited: ")
      .replace(new RegExp(`\\s*\\(${orderNumber}\\)`, "gi"), "")
      .replace(new RegExp(`\\s+on order ${orderNumber}`, "gi"), "")
      .replace(new RegExp(`order ${orderNumber}\\s*`, "gi"), "");
  }

  clean = clean
    .replace(/^Created\s+for\s+'([^']+)'\s+with\s+(\d+)\s+item\(s\)\.?$/i, "Order created ($2 items)")
    .replace(/^Recorded printing run [^:]+:\s*([\d,]+)\s+good,\s*([\d,]+)\s+rejected\/wasted\s*\(cumulative good:\s*([^)]+)\)\.?$/i, "Printing run saved ($1 good, Total $3)")
    .replace(/^Started\s+1\.\s+Printing\s+on\s+'([^']+)'\s*—\s*(.+)\.?$/i, "$1 printing started ($2)")
    .replace(/^Moved\s+'([^']+)'\s+to\s+2\.\s+At Fitting\.?$/i, "$1 moved to fitting")
    .replace(/^Assigned\s+'([^']+)'\s+2\.\s+At Fitting:\s*(.+)\.?$/i, "$1 fitting: $2")
    .replace(/^Marked\s+'([^']+)'\s+Ready to Dispatch\s*\(([^)]+)\)\.?$/i, "$1 ready in office ($2)")
    .replace(/^Marked\s+'([^']+)'\s+Ready to Dispatch\.?$/i, "$1 ready to send")
    .replace(/^Updated remarks\.?$/i, "Remarks updated")
    .replace(/^Updated order details and items\.?$/i, "Order details updated")
    .replace(/^Dispatched\s+([\d,]+)\s+pcs\s+of\s+'([^']+)'\s*—\s*([^.]+)\.?$/i, "Sent $1 pcs of $2 ($3)")
    .replace(
      /^Undid dispatch on\s+'([^']+)':\s*restored\s+([\d,]+)\s+dispatched\s+and\s+([\d,]+)\s+nil\s+pcs\s+back to office\.?$/i,
      "Undo dispatch — returned $2 pcs back to office",
    )
    .replace(/\s+/g, " ")
    .replace(/\.$/, "")
    .trim();

  return clean;
}

export function OrderDetailDrawer({
  orderId,
  orderNumber,
  onOpenChange,
}: OrderDetailDrawerProps): React.ReactElement {
  const queryClient = useQueryClient();
  const { hasPermission } = useAuth();
  const canManageOrders = hasPermission("orders.manage");

  const [timelineNewestFirst, setTimelineNewestFirst] = React.useState(true);
  const [draft, setDraft] = React.useState<OrderEditDraft | null>(null);
  const [validationError, setValidationError] = React.useState<string | null>(null);
  const [saveSuccessMessage, setSaveSuccessMessage] = React.useState<string | null>(null);
  const [isConfirmPinOpen, setIsConfirmPinOpen] = React.useState(false);

  const {
    data: order,
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["orders", "detail", orderId],
    queryFn: () => orderService.getOrder(orderId!),
    enabled: Boolean(orderId),
  });

  const { data: catalog } = useQuery({
    queryKey: ["catalog", "overview"],
    queryFn: () => catalogService.getCatalogOverview(),
    enabled: Boolean(orderId),
    staleTime: 60_000,
  });

  React.useEffect(() => {
    if (!order) {
      setDraft(null);
      setValidationError(null);
      setSaveSuccessMessage(null);
      setIsConfirmPinOpen(false);
      return;
    }
    setDraft(createDraftFromOrder(order));
    setValidationError(null);
    setIsConfirmPinOpen(false);
  }, [order?.id, order?.updated_at]);

  const baselineDraft = React.useMemo(
    () => (order ? createDraftFromOrder(order) : null),
    [order],
  );

  const isDirty = React.useMemo(() => {
    if (!draft || !baselineDraft) return false;
    return JSON.stringify(draft) !== JSON.stringify(baselineDraft);
  }, [draft, baselineDraft]);

  const idCardItem = order?.items.find((item) => item.category === "id_card");
  const lanyardItem = order?.items.find((item) => item.category === "lanyard");

  const canEditAll =
    canManageOrders && Boolean(order) && order?.status !== "cancelled" && order?.status !== "completed";
  const canEditNotesOnly = canManageOrders && order?.status === "completed";
  const canEditAny = canEditAll || canEditNotesOnly;

  const updateOrderMutation = useMutation({
    mutationFn: (payload: OrderUpdatePayload) => orderService.updateOrder(order!.id, payload),
    onSuccess: async (updatedOrder) => {
      if (updatedOrder?.id && Array.isArray(updatedOrder.items)) {
        queryClient.setQueryData(["orders", "detail", updatedOrder.id], updatedOrder);
        setDraft(createDraftFromOrder(updatedOrder));
      }
      setIsConfirmPinOpen(false);
      setValidationError(null);
      setSaveSuccessMessage("Order changes saved.");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["orders"] }),
        queryClient.invalidateQueries({ queryKey: ["clients"] }),
        queryClient.invalidateQueries({ queryKey: ["production"] }),
      ]);
    },
  });

  const cardTypeOptions = React.useMemo(
    () => mergeCatalogWithSelected(catalog?.card_types, idCardItem?.card_type_option_detail),
    [catalog?.card_types, idCardItem?.card_type_option_detail],
  );
  const lanyardSizeOptions = React.useMemo(
    () => mergeCatalogWithSelected(catalog?.lanyard_sizes, lanyardItem?.lanyard_size_option_detail),
    [catalog?.lanyard_sizes, lanyardItem?.lanyard_size_option_detail],
  );
  const holderOptions = React.useMemo(() => {
    const withCard = mergeCatalogWithSelected(catalog?.holders, idCardItem?.holder_option_detail);
    return mergeCatalogWithSelected(withCard, lanyardItem?.holder_option_detail);
  }, [catalog?.holders, idCardItem?.holder_option_detail, lanyardItem?.holder_option_detail]);
  const hookOptions = React.useMemo(
    () => mergeCatalogWithSelected(catalog?.hooks, lanyardItem?.hook_option_detail),
    [catalog?.hooks, lanyardItem?.hook_option_detail],
  );

  const changeDetails = React.useMemo((): ConfirmDeleteDetail[] => {
    if (!order || !draft || !baselineDraft) return [];
    const list: ConfirmDeleteDetail[] = [];
    if (draft.orderDate !== baselineDraft.orderDate) {
      list.push({ label: "Order Date", value: `${baselineDraft.orderDate || "—"} -> ${draft.orderDate || "—"}` });
    }
    if (draft.expectedCompletionDate !== baselineDraft.expectedCompletionDate) {
      list.push({
        label: "Due Date",
        value: `${baselineDraft.expectedCompletionDate || "None"} -> ${draft.expectedCompletionDate || "None"}`,
      });
    }
    if (draft.notes !== baselineDraft.notes) {
      list.push({ label: "Remarks", value: draft.notes.trim() || "(Cleared)" });
    }
    if (JSON.stringify(draft.idCard) !== JSON.stringify(baselineDraft.idCard)) {
      list.push({
        label: "ID Cards",
        value: draft.idCard.existingId
          ? `${baselineDraft.idCard.quantityText} -> ${draft.idCard.quantityText || 0} pcs`
          : `Add ${draft.idCard.quantityText || 0} pcs`,
      });
    }
    if (JSON.stringify(draft.lanyard) !== JSON.stringify(baselineDraft.lanyard)) {
      list.push({
        label: "Lanyards",
        value: draft.lanyard.existingId
          ? `${baselineDraft.lanyard.quantityText} -> ${draft.lanyard.quantityText || 0} pcs`
          : `Add ${draft.lanyard.quantityText || 0} pcs`,
      });
    }
    return list;
  }, [order, draft, baselineDraft]);

  const buildUpdatePayload = (): { payload?: OrderUpdatePayload; error?: string } => {
    if (!order || !draft || !baselineDraft) return { error: "Order is not loaded." };

    if (canEditNotesOnly) {
      return { payload: { notes: draft.notes.trim() } };
    }

    if (!draft.orderDate) {
      return { error: "Order date is required." };
    }

    const itemsPayload: NonNullable<OrderUpdatePayload["items"]> = [];

    const parsedCardQty = Number.parseInt(draft.idCard.quantityText.trim() || "0", 10);
    const cardMinQty = idCardItem
      ? Math.max(1, idCardItem.dispatched_quantity + (idCardItem.nil_quantity ?? 0))
      : 0;
    if (Number.isNaN(parsedCardQty) || parsedCardQty < 0) {
      return { error: "Enter a valid ID Cards quantity." };
    }
    if (idCardItem && parsedCardQty < cardMinQty) {
      return { error: `ID Cards quantity cannot be less than ${cardMinQty}.` };
    }
    if (idCardItem || parsedCardQty > 0) {
      const holder = decodeOptionRequirement(draft.idCard.holderValue);
      itemsPayload.push({
        ...(draft.idCard.existingId ? { id: draft.idCard.existingId } : {}),
        category: "id_card",
        item_name: idCardItem?.item_name || "ID Cards",
        ordered_quantity: parsedCardQty,
        card_orientation: draft.idCard.cardOrientation,
        card_printing: draft.idCard.cardPrinting,
        card_type_option:
          draft.idCard.cardTypeOption && draft.idCard.cardTypeOption !== "__custom__"
            ? draft.idCard.cardTypeOption
            : null,
        card_type_custom_name:
          draft.idCard.cardTypeOption === "__custom__" ? draft.idCard.cardTypeCustomName.trim() : "",
        holder_requirement: holder.requirement,
        holder_option: holder.optionId,
        notes: draft.idCard.notes.trim(),
      });
    }

    const parsedLanyardQty = Number.parseInt(draft.lanyard.quantityText.trim() || "0", 10);
    const lanyardMinQty = lanyardItem
      ? Math.max(1, lanyardItem.dispatched_quantity + (lanyardItem.nil_quantity ?? 0))
      : 0;
    if (Number.isNaN(parsedLanyardQty) || parsedLanyardQty < 0) {
      return { error: "Enter a valid Lanyards quantity." };
    }
    if (lanyardItem && parsedLanyardQty < lanyardMinQty) {
      return { error: `Lanyards quantity cannot be less than ${lanyardMinQty}.` };
    }
    if (lanyardItem || parsedLanyardQty > 0) {
      const holder = decodeOptionRequirement(draft.lanyard.holderValue);
      const hook = decodeOptionRequirement(draft.lanyard.hookValue);
      itemsPayload.push({
        ...(draft.lanyard.existingId ? { id: draft.lanyard.existingId } : {}),
        category: "lanyard",
        item_name: lanyardItem?.item_name || "Lanyards",
        ordered_quantity: parsedLanyardQty,
        lanyard_size_option: draft.lanyard.lanyardSizeOption || null,
        hook_requirement: hook.requirement,
        hook_option: hook.optionId,
        holder_requirement: holder.requirement,
        holder_option: holder.optionId,
        attachment_party: draft.lanyard.attachmentParty,
        notes: draft.lanyard.notes.trim(),
      });
    }

    if (itemsPayload.length === 0) {
      return { error: "At least one item must have a quantity of 1 or more." };
    }

    return {
      payload: {
        order_date: draft.orderDate,
        expected_completion_date: draft.expectedCompletionDate || null,
        notes: draft.notes.trim(),
        items: itemsPayload,
      },
    };
  };

  const handleOpenSavePin = () => {
    setSaveSuccessMessage(null);
    const { error } = buildUpdatePayload();
    if (error) {
      setValidationError(error);
      return;
    }
    setValidationError(null);
    updateOrderMutation.reset();
    setIsConfirmPinOpen(true);
  };

  const handleConfirmSaveWithPin = () => {
    const { payload, error } = buildUpdatePayload();
    if (error || !payload) {
      setValidationError(error || "Invalid order changes.");
      setIsConfirmPinOpen(false);
      return;
    }
    updateOrderMutation.mutate(payload);
  };

  const idCardStatus = getSimpleItemStatus(idCardItem);
  const lanyardStatus = getSimpleItemStatus(lanyardItem);

  return (
    <Drawer
      open={Boolean(orderId)}
      onOpenChange={onOpenChange}
      title={order ? `Order ${order.order_number}` : `Order ${orderNumber || "Details"}`}
      description={order ? order.client_name : undefined}
      size="lg"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
            data-testid="order-detail-close-btn"
          >
            Close
          </Button>

          {canEditAny && isDirty ? (
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  if (order) setDraft(createDraftFromOrder(order));
                  setValidationError(null);
                }}
                disabled={updateOrderMutation.isPending}
                data-testid="order-detail-reset-btn"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={handleOpenSavePin}
                disabled={updateOrderMutation.isPending}
                data-testid="order-detail-save-btn"
              >
                <Save className="h-3.5 w-3.5" />
                Save Changes
              </Button>
            </div>
          ) : null}
        </div>
      }
    >
      <div className="space-y-4" data-testid="order-detail-drawer">
        {isLoading ? (
          <div className="py-12 text-center">
            <Spinner label="Loading order details..." />
          </div>
        ) : isError || !order || !draft ? (
          <div className="rounded-[6px] border border-red-200 bg-red-50 p-4 text-center space-y-2">
            <AlertCircle className="mx-auto h-5 w-5 text-red-600" />
            <p className="text-xs text-red-700">Unable to load order details.</p>
            <Button type="button" size="sm" variant="outline" onClick={() => void refetch()}>
              Retry
            </Button>
          </div>
        ) : (
          <>
            {validationError ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-[5px] border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
              >
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600" />
                <span>{validationError}</span>
              </div>
            ) : null}

            {saveSuccessMessage && !isDirty ? (
              <div className="flex items-center gap-2 rounded-[5px] border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                <span>{saveSuccessMessage}</span>
              </div>
            ) : null}

            {/* Clean Order Overview & Remarks (no totals bar, no Students/Staff badge) */}
            <div className="rounded-[6px] border border-slate-200 bg-slate-50/80 p-3 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-bold text-slate-900 tabular-nums">
                    {order.order_number}
                  </span>
                  <Badge variant="default">
                    {order.stage_label || order.status_label}
                  </Badge>
                  <Link
                    to={`/clients/${order.client}`}
                    onClick={() => onOpenChange(false)}
                    className="text-xs font-semibold text-blue-600 hover:underline"
                  >
                    {order.client_name}
                  </Link>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div className="space-y-1">
                  <label htmlFor="detail-order-date" className="block text-[11px] font-semibold text-slate-600">
                    Order Date
                  </label>
                  <Input
                    id="detail-order-date"
                    type="date"
                    value={draft.orderDate}
                    disabled={!canEditAll}
                    onChange={(e) => {
                      setSaveSuccessMessage(null);
                      setDraft((prev) => (prev ? { ...prev, orderDate: e.target.value } : prev));
                    }}
                    data-testid="detail-order-date"
                    className="h-8 bg-white text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="detail-due-date" className="block text-[11px] font-semibold text-slate-600">
                    Due Date
                  </label>
                  <Input
                    id="detail-due-date"
                    type="date"
                    value={draft.expectedCompletionDate}
                    disabled={!canEditAll}
                    onChange={(e) => {
                      setSaveSuccessMessage(null);
                      setDraft((prev) =>
                        prev ? { ...prev, expectedCompletionDate: e.target.value } : prev,
                      );
                    }}
                    data-testid="detail-due-date"
                    className="h-8 bg-white text-xs"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label htmlFor="detail-order-notes" className="block text-[11px] font-semibold text-slate-600">
                  Remarks
                </label>
                <span className="sr-only">{draft.notes}</span>
                <textarea
                  id="detail-order-notes"
                  rows={2}
                  value={draft.notes}
                  disabled={!canEditAny}
                  placeholder="Add remarks for this order..."
                  onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => {
                    setSaveSuccessMessage(null);
                    setDraft((prev) => (prev ? { ...prev, notes: e.target.value } : prev));
                  }}
                  data-testid="detail-order-notes"
                  className="min-h-[54px] w-full rounded-[4px] border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus-visible:border-blue-600 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600/20 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>
            </div>

            {/* Both Categories: ID Cards & Lanyards (Always Visible & Editable) */}
            <div className="space-y-3">
              {/* ID Cards Card */}
              <div
                data-testid="order-detail-item-id_card"
                className="overflow-hidden rounded-[6px] border border-slate-500 bg-white"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-400 bg-[#dbeafe] px-3 py-2 text-slate-900">
                  <div className="flex items-center gap-2">
                    <CreditCard className="h-4 w-4 text-blue-700" />
                    <h4 className="text-xs font-bold tracking-wide uppercase">ID Cards</h4>
                  </div>
                  <div className="flex items-center gap-2">
                    {idCardItem && (idCardItem.dispatched_quantity > 0 || (idCardItem.nil_quantity ?? 0) > 0) ? (
                      <span className="text-[11px] font-medium text-slate-700 tabular-nums">
                        Sent {idCardItem.dispatched_quantity} &middot; Left {idCardItem.remaining_quantity}
                      </span>
                    ) : null}
                    <span
                      className={cn(
                        "rounded-[4px] border px-2 py-0.5 text-[11px] font-semibold",
                        idCardStatus.toneClass,
                      )}
                    >
                      {idCardStatus.text}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2.5 p-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label htmlFor="detail-idcard-qty" className="block text-[11px] font-semibold text-slate-600">
                      Quantity (pcs)
                    </label>
                    <Input
                      id="detail-idcard-qty"
                      type="number"
                      min={
                        idCardItem
                          ? Math.max(1, idCardItem.dispatched_quantity + (idCardItem.nil_quantity ?? 0))
                          : 0
                      }
                      value={draft.idCard.quantityText}
                      disabled={!canEditAll}
                      onChange={(e) => {
                        setSaveSuccessMessage(null);
                        setDraft((prev) =>
                          prev
                            ? { ...prev, idCard: { ...prev.idCard, quantityText: e.target.value } }
                            : prev,
                        );
                      }}
                      data-testid="detail-id_card-qty"
                      className="h-8 text-xs tabular-nums"
                    />
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="detail-idcard-type" className="block text-[11px] font-semibold text-slate-600">
                      Card Type
                    </label>
                    <Select
                      id="detail-idcard-type"
                      value={draft.idCard.cardTypeOption}
                      disabled={!canEditAll}
                      onChange={(e) => {
                        setSaveSuccessMessage(null);
                        setDraft((prev) =>
                          prev
                            ? { ...prev, idCard: { ...prev.idCard, cardTypeOption: e.target.value } }
                            : prev,
                        );
                      }}
                      data-testid="detail-id_card-card-type"
                      className="h-8 text-xs"
                    >
                      <option value="">Not specified</option>
                      {cardTypeOptions.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.name}
                        </option>
                      ))}
                      <option value="__custom__">Custom Card Name</option>
                    </Select>
                  </div>

                  {draft.idCard.cardTypeOption === "__custom__" ? (
                    <div className="space-y-1 sm:col-span-2">
                      <label htmlFor="detail-idcard-custom" className="block text-[11px] font-semibold text-slate-600">
                        Custom Card Type Name
                      </label>
                      <Input
                        id="detail-idcard-custom"
                        value={draft.idCard.cardTypeCustomName}
                        disabled={!canEditAll}
                        onChange={(e) => {
                          setSaveSuccessMessage(null);
                          setDraft((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  idCard: { ...prev.idCard, cardTypeCustomName: e.target.value },
                                }
                              : prev,
                          );
                        }}
                        className="h-8 text-xs"
                      />
                    </div>
                  ) : null}

                  <div className="space-y-1">
                    <label htmlFor="detail-idcard-shape" className="block text-[11px] font-semibold text-slate-600">
                      Shape
                    </label>
                    <Select
                      id="detail-idcard-shape"
                      value={draft.idCard.cardOrientation}
                      disabled={!canEditAll}
                      onChange={(e) => {
                        setSaveSuccessMessage(null);
                        setDraft((prev) =>
                          prev
                            ? {
                                ...prev,
                                idCard: {
                                  ...prev.idCard,
                                  cardOrientation: e.target.value as CardOrientation,
                                },
                              }
                            : prev,
                        );
                      }}
                      data-testid="detail-id_card-orientation"
                      className="h-8 text-xs"
                    >
                      <option value="">Not set</option>
                      <option value="vertical">Vertical</option>
                      <option value="horizontal">Horizontal</option>
                    </Select>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="detail-idcard-printing" className="block text-[11px] font-semibold text-slate-600">
                      Print Side
                    </label>
                    <Select
                      id="detail-idcard-printing"
                      value={draft.idCard.cardPrinting}
                      disabled={!canEditAll}
                      onChange={(e) => {
                        setSaveSuccessMessage(null);
                        setDraft((prev) =>
                          prev
                            ? {
                                ...prev,
                                idCard: {
                                  ...prev.idCard,
                                  cardPrinting: e.target.value as CardPrintingSide,
                                },
                              }
                            : prev,
                        );
                      }}
                      data-testid="detail-id_card-printing"
                      className="h-8 text-xs"
                    >
                      <option value="">Not set</option>
                      <option value="single_sided">Single Sided</option>
                      <option value="double_sided">Double Sided</option>
                    </Select>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="detail-idcard-holder" className="block text-[11px] font-semibold text-slate-600">
                      Holder
                    </label>
                    <Select
                      id="detail-idcard-holder"
                      value={draft.idCard.holderValue}
                      disabled={!canEditAll}
                      onChange={(e) => {
                        setSaveSuccessMessage(null);
                        setDraft((prev) =>
                          prev
                            ? { ...prev, idCard: { ...prev.idCard, holderValue: e.target.value } }
                            : prev,
                        );
                      }}
                      data-testid="detail-id_card-holder"
                      className="h-8 text-xs"
                    >
                      <option value={HOLDER_NONE}>Not Required</option>
                      <option value={HOLDER_LATER}>Attach Later</option>
                      {holderOptions.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.name}
                        </option>
                      ))}
                    </Select>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="detail-idcard-notes" className="block text-[11px] font-semibold text-slate-600">
                      Item Note
                    </label>
                    <Input
                      id="detail-idcard-notes"
                      value={draft.idCard.notes}
                      disabled={!canEditAll}
                      placeholder="Optional note..."
                      onChange={(e) => {
                        setSaveSuccessMessage(null);
                        setDraft((prev) =>
                          prev
                            ? { ...prev, idCard: { ...prev.idCard, notes: e.target.value } }
                            : prev,
                        );
                      }}
                      data-testid="detail-id_card-notes"
                      className="h-8 text-xs"
                    />
                  </div>
                </div>
              </div>

              {/* Lanyards Card */}
              <div
                data-testid="order-detail-item-lanyard"
                className="overflow-hidden rounded-[6px] border border-slate-500 bg-white"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-400 bg-[#fee2e2] px-3 py-2 text-slate-900">
                  <div className="flex items-center gap-2">
                    <Tag className="h-4 w-4 text-red-700" />
                    <h4 className="text-xs font-bold tracking-wide uppercase">Lanyards</h4>
                  </div>
                  <div className="flex items-center gap-2">
                    {lanyardItem && (lanyardItem.dispatched_quantity > 0 || (lanyardItem.nil_quantity ?? 0) > 0) ? (
                      <span className="text-[11px] font-medium text-slate-700 tabular-nums">
                        Sent {lanyardItem.dispatched_quantity} &middot; Left {lanyardItem.remaining_quantity}
                      </span>
                    ) : null}
                    <span
                      className={cn(
                        "rounded-[4px] border px-2 py-0.5 text-[11px] font-semibold",
                        lanyardStatus.toneClass,
                      )}
                    >
                      {lanyardStatus.text}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2.5 p-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label htmlFor="detail-lanyard-qty" className="block text-[11px] font-semibold text-slate-600">
                      Quantity (pcs)
                    </label>
                    <Input
                      id="detail-lanyard-qty"
                      type="number"
                      min={
                        lanyardItem
                          ? Math.max(1, lanyardItem.dispatched_quantity + (lanyardItem.nil_quantity ?? 0))
                          : 0
                      }
                      value={draft.lanyard.quantityText}
                      disabled={!canEditAll}
                      onChange={(e) => {
                        setSaveSuccessMessage(null);
                        setDraft((prev) =>
                          prev
                            ? { ...prev, lanyard: { ...prev.lanyard, quantityText: e.target.value } }
                            : prev,
                        );
                      }}
                      data-testid="detail-lanyard-qty"
                      className="h-8 text-xs tabular-nums"
                    />
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="detail-lanyard-size" className="block text-[11px] font-semibold text-slate-600">
                      Size
                    </label>
                    <Select
                      id="detail-lanyard-size"
                      value={draft.lanyard.lanyardSizeOption}
                      disabled={!canEditAll}
                      onChange={(e) => {
                        setSaveSuccessMessage(null);
                        setDraft((prev) =>
                          prev
                            ? {
                                ...prev,
                                lanyard: { ...prev.lanyard, lanyardSizeOption: e.target.value },
                              }
                            : prev,
                        );
                      }}
                      data-testid="detail-lanyard-size"
                      className="h-8 text-xs"
                    >
                      <option value="">Not specified</option>
                      {lanyardSizeOptions.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.name}
                        </option>
                      ))}
                    </Select>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="detail-lanyard-hook" className="block text-[11px] font-semibold text-slate-600">
                      Hook
                    </label>
                    <Select
                      id="detail-lanyard-hook"
                      value={draft.lanyard.hookValue}
                      disabled={!canEditAll}
                      onChange={(e) => {
                        setSaveSuccessMessage(null);
                        setDraft((prev) =>
                          prev
                            ? { ...prev, lanyard: { ...prev.lanyard, hookValue: e.target.value } }
                            : prev,
                        );
                      }}
                      data-testid="detail-lanyard-hook"
                      className="h-8 text-xs"
                    >
                      <option value={HOLDER_NONE}>Not Required</option>
                      <option value={HOLDER_LATER}>Attach Later</option>
                      {hookOptions.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.name}
                        </option>
                      ))}
                    </Select>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="detail-lanyard-holder" className="block text-[11px] font-semibold text-slate-600">
                      Holder
                    </label>
                    <Select
                      id="detail-lanyard-holder"
                      value={draft.lanyard.holderValue}
                      disabled={!canEditAll}
                      onChange={(e) => {
                        setSaveSuccessMessage(null);
                        setDraft((prev) =>
                          prev
                            ? { ...prev, lanyard: { ...prev.lanyard, holderValue: e.target.value } }
                            : prev,
                        );
                      }}
                      data-testid="detail-lanyard-holder"
                      className="h-8 text-xs"
                    >
                      <option value={HOLDER_NONE}>Not Required</option>
                      <option value={HOLDER_LATER}>Attach Later</option>
                      {holderOptions.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.name}
                        </option>
                      ))}
                    </Select>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="detail-lanyard-attachment" className="block text-[11px] font-semibold text-slate-600">
                      Attached By
                    </label>
                    <Select
                      id="detail-lanyard-attachment"
                      value={draft.lanyard.attachmentParty}
                      disabled={!canEditAll}
                      onChange={(e) => {
                        setSaveSuccessMessage(null);
                        setDraft((prev) =>
                          prev
                            ? {
                                ...prev,
                                lanyard: {
                                  ...prev.lanyard,
                                  attachmentParty: e.target.value as AttachmentParty,
                                },
                              }
                            : prev,
                        );
                      }}
                      data-testid="detail-lanyard-attachment"
                      className="h-8 text-xs"
                    >
                      <option value="completed_by_adarsh">Adarsh</option>
                      <option value="completed_by_client">Client</option>
                      <option value="not_decided">Not Decided</option>
                      <option value="not_applicable">Not Applicable</option>
                    </Select>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="detail-lanyard-notes" className="block text-[11px] font-semibold text-slate-600">
                      Item Note
                    </label>
                    <Input
                      id="detail-lanyard-notes"
                      value={draft.lanyard.notes}
                      disabled={!canEditAll}
                      placeholder="Optional note..."
                      onChange={(e) => {
                        setSaveSuccessMessage(null);
                        setDraft((prev) =>
                          prev
                            ? { ...prev, lanyard: { ...prev.lanyard, notes: e.target.value } }
                            : prev,
                        );
                      }}
                      data-testid="detail-lanyard-notes"
                      className="h-8 text-xs"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Plain-Language Timeline (Default Latest -> Old, Toggleable) */}
            {(() => {
              const rawTimeline =
                order.activity_logs && order.activity_logs.length > 0
                  ? order.activity_logs
                  : [
                      {
                        id: `created-${order.id}`,
                        action: "ORDER_CREATED",
                        stage_label: "Order Created",
                        module: "orders",
                        actor_username: order.created_by_username || "system",
                        summary: `Order created (${order.items.length} items)`,
                        item_name: "",
                        created_at: order.created_at,
                      },
                      ...(order.status_history || []).map((entry) => ({
                        id: entry.id,
                        action: "ORDER_STATUS_CHANGED",
                        stage_label: entry.new_status_label,
                        module: "orders",
                        actor_username: entry.changed_by_username || "system",
                        summary: entry.reason || entry.new_status_label,
                        item_name: "",
                        created_at: entry.created_at,
                      })),
                    ];

              const indexed = rawTimeline.map((entry, idx) => ({ entry, idx }));
              indexed.sort((a, b) => {
                const diff =
                  new Date(a.entry.created_at).getTime() - new Date(b.entry.created_at).getTime();
                if (diff !== 0) {
                  return timelineNewestFirst ? -diff : diff;
                }
                return timelineNewestFirst ? b.idx - a.idx : a.idx - b.idx;
              });
              const timeline = indexed.map((row) => row.entry);

              const getDotClass = (action: string): string => {
                if (
                  action.includes("UNDONE") ||
                  action.includes("REVERT") ||
                  action.includes("REOPEN") ||
                  action.includes("NIL")
                ) {
                  return "bg-amber-600 ring-amber-200";
                }
                if (action.includes("CANCEL") || action.includes("DELETE")) {
                  return "bg-red-600 ring-red-200";
                }
                if (
                  action.includes("DISPATCHED") ||
                  action.includes("READY_TO_DISPATCH") ||
                  action.includes("RECEIVED")
                ) {
                  return "bg-emerald-600 ring-emerald-200";
                }
                if (action.includes("CREATED")) {
                  return "bg-sky-600 ring-sky-200";
                }
                return "bg-blue-600 ring-blue-200";
              };

              const getBadgeVariant = (
                action: string,
              ): "default" | "neutral" | "success" | "warning" | "destructive" => {
                if (
                  action.includes("UNDONE") ||
                  action.includes("REVERT") ||
                  action.includes("REOPEN") ||
                  action.includes("NIL")
                ) {
                  return "warning";
                }
                if (action.includes("CANCEL") || action.includes("DELETE")) {
                  return "destructive";
                }
                if (
                  action.includes("DISPATCHED") ||
                  action.includes("READY_TO_DISPATCH") ||
                  action.includes("RECEIVED")
                ) {
                  return "success";
                }
                if (
                  action.includes("CREATED") ||
                  action.includes("PRINTING") ||
                  action.includes("FITTING") ||
                  action.includes("ASSIGNED")
                ) {
                  return "default";
                }
                return "neutral";
              };

              return (
                <div className="space-y-2 border-t border-slate-200 pt-3" data-testid="order-activity-timeline">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                      <History className="h-3.5 w-3.5 text-slate-500" />
                      Timeline ({timeline.length})
                    </h3>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setTimelineNewestFirst((prev) => !prev)}
                      data-testid="timeline-sort-toggle-btn"
                      className="h-7 px-2 text-[11px]"
                    >
                      <ArrowUpDown className="h-3 w-3" />
                      {timelineNewestFirst ? "Newest First" : "Oldest First"}
                    </Button>
                  </div>
                  <ol className="relative ml-2 space-y-2 border-l-2 border-slate-200 pl-4">
                    {timeline.map((entry) => {
                      const simpleNote = simplifyTimelineText(entry.summary, order.order_number);
                      return (
                        <li key={entry.id} className="relative">
                          <span
                            aria-hidden="true"
                            className={cn(
                              "absolute -left-[1.3125rem] top-2 h-2.5 w-2.5 rounded-full ring-4",
                              getDotClass(entry.action),
                            )}
                          />
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[5px] border border-slate-200/80 bg-slate-50/70 px-2.5 py-1.5 text-xs">
                            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                              <Badge variant={getBadgeVariant(entry.action)}>
                                {entry.stage_label}
                              </Badge>
                              {simpleNote ? (
                                <span className="text-slate-800 break-words">{simpleNote}</span>
                              ) : null}
                            </div>
                            <span className="text-[11px] text-slate-500 whitespace-nowrap tabular-nums">
                              {formatDateTimeIST(entry.created_at)} &middot;{" "}
                              <strong className="font-medium text-slate-700">
                                {entry.actor_username || "system"}
                              </strong>
                            </span>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                </div>
              );
            })()}
          </>
        )}
      </div>

      <ConfirmDeleteDialog
        open={isConfirmPinOpen}
        onOpenChange={(open) => {
          setIsConfirmPinOpen(open);
          if (!open) updateOrderMutation.reset();
        }}
        title="Confirm Save Order Changes"
        description="Save the edited order and item details?"
        targetName={order ? `${order.order_number} — ${order.client_name}` : undefined}
        details={changeDetails}
        warningNote="Review the summary above and enter the 6-digit PIN to save your changes."
        confirmLabel="Save Order"
        pendingLabel="Saving..."
        requirePin
        icon="save"
        actionTone="primary"
        isPending={updateOrderMutation.isPending}
        errorMessage={
          updateOrderMutation.isError
            ? updateOrderMutation.error instanceof ApiClientError
              ? updateOrderMutation.error.message
              : updateOrderMutation.error instanceof Error
                ? updateOrderMutation.error.message
                : "Unable to save order changes."
            : null
        }
        onConfirm={handleConfirmSaveWithPin}
        testId="order-detail-save-pin-dialog"
      />
    </Drawer>
  );
}
