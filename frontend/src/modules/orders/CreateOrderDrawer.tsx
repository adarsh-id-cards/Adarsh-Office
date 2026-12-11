import * as React from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  CreditCard,
  Plus,
  Ribbon,
  Save,
  UserPlus,
} from "lucide-react";
import { catalogService } from "@/services/catalogService";
import { clientService } from "@/services/clientService";
import { orderService } from "@/services/orderService";
import { ApiClientError } from "@/services/apiClient";
import { useUiShellStore } from "@/hooks/useToastStore";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Drawer } from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { FormField } from "@/components/forms/FormField";
import type { ClientRecord } from "@/types/clients";
import type {
  CardOrientation,
  CardPrintingSide,
  CatalogCategory,
  CreateOrderItemInput,
  OrderDetailRecord,
} from "@/types/orders";

const CATALOG_CATEGORY_TITLES: Record<CatalogCategory, string> = {
  card_type: "Card Type",
  lanyard_size: "Lanyard Size",
  holder: "ID Card Holder",
  hook: "Lanyard Hook / Fitting",
  accessory: "Additional Accessory",
};

type FormSlot = "id_card" | "lanyard";

interface DraftSlotState extends Omit<CreateOrderItemInput, "ordered_quantity"> {
  quantityText: string;
}

function createDefaultCardState(): DraftSlotState {
  return {
    item_name: "ID Cards",
    category: "id_card",
    quantityText: "",
    card_orientation: "vertical",
    card_printing: "double_sided",
    card_type_option: null,
    card_type_custom_name: "",
    holder_requirement: "not_required",
    holder_option: null,
    hook_requirement: "not_required",
    hook_option: null,
    attachment_party: "not_applicable",
    accessory_ids: [],
    notes: "",
  };
}

function createDefaultLanyardState(defaultSizeId: string | null = null): DraftSlotState {
  return {
    item_name: "Lanyards",
    category: "lanyard",
    quantityText: "",
    lanyard_size_option: defaultSizeId,
    lanyard_design_requirements: "",
    lanyard_printing_specs: "",
    hook_requirement: "not_required",
    hook_option: null,
    holder_requirement: "not_required",
    holder_option: null,
    attachment_party: "completed_by_client",
    accessory_ids: [],
    notes: "",
  };
}

function parseQty(raw: string): number {
  const n = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function getTodayIso(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export interface OrderCreateFormProps {
  preselectedClientId?: string | null;
  preselectedContinueOrderId?: string | null;
  /** When inside a Drawer, footer is rendered by the Drawer shell; otherwise inline bar is shown. */
  renderInDrawer?: boolean;
  onSuccess?: (createdOrderId: string) => void;
  onFooterStateChange?: (state: {
    cardQty: number;
    lanyardQty: number;
    isPending: boolean;
  }) => void;
}

export const ORDER_CREATE_FORM_ID = "create-order-form";

export function OrderCreateForm({
  preselectedClientId = null,
  preselectedContinueOrderId = null,
  renderInDrawer = false,
  onSuccess,
  onFooterStateChange,
}: OrderCreateFormProps): React.ReactElement {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const addToast = useUiShellStore((state) => state.addToast);

  const [idempotencyKey] = React.useState(
    () => `ord-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
  );

  const [clientSearchText, setClientSearchText] = React.useState("");
  const [selectedClient, setSelectedClient] = React.useState<ClientRecord | null>(null);
  const [isDropdownOpen, setIsDropdownOpen] = React.useState(false);
  const [isContinuation, setIsContinuation] = React.useState<boolean>(
    Boolean(preselectedContinueOrderId),
  );
  const [selectedParentOrderId, setSelectedParentOrderId] = React.useState<string>(
    preselectedContinueOrderId || "",
  );
  const clientDropdownRef = React.useRef<HTMLDivElement>(null);
  const lastPreloadedClientIdRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (!isDropdownOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (
        clientDropdownRef.current &&
        !clientDropdownRef.current.contains(event.target as Node)
      ) {
        setIsDropdownOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isDropdownOpen]);

  const [cardState, setCardState] = React.useState<DraftSlotState>(() =>
    createDefaultCardState(),
  );
  const [lanyardState, setLanyardState] = React.useState<DraftSlotState>(() =>
    createDefaultLanyardState(),
  );
  const [formError, setFormError] = React.useState<string | null>(null);

  // Quick-add custom Catalog Option drawer state
  const [catalogModal, setCatalogModal] = React.useState<{
    category: CatalogCategory;
    slot: FormSlot;
    categoryLabel: string;
  } | null>(null);
  const [newOptionName, setNewOptionName] = React.useState("");
  const [newBatchCapacity, setNewBatchCapacity] = React.useState("30");
  const [newOptionError, setNewOptionError] = React.useState<string | null>(null);

  const { data: catalog } = useQuery({
    queryKey: ["catalog", "overview"],
    queryFn: () => catalogService.getCatalogOverview(),
  });

  React.useEffect(() => {
    if (!catalog || catalog.lanyard_sizes.length === 0) return;
    const defaultSizeId =
      catalog.lanyard_sizes.find((s) => s.code === "lanyard_16mm")?.id ||
      catalog.lanyard_sizes[0]?.id ||
      null;
    if (!defaultSizeId) return;
    setLanyardState((prev) =>
      prev.lanyard_size_option ? prev : { ...prev, lanyard_size_option: defaultSizeId },
    );
  }, [catalog]);

  const { data: preloadedClient } = useQuery({
    queryKey: ["clients", "detail", preselectedClientId],
    queryFn: () => clientService.getClient(preselectedClientId!),
    enabled: Boolean(preselectedClientId),
  });

  React.useEffect(() => {
    if (
      preloadedClient &&
      preselectedClientId &&
      lastPreloadedClientIdRef.current !== preselectedClientId
    ) {
      lastPreloadedClientIdRef.current = preselectedClientId;
      setSelectedClient(preloadedClient);
      setClientSearchText(preloadedClient.name);
    }
  }, [preloadedClient, preselectedClientId]);

  const { data: clientSuggestionsData } = useQuery({
    queryKey: ["clients", "autocomplete", clientSearchText],
    queryFn: () =>
      clientService.listClients({
        search: clientSearchText.trim() || undefined,
        is_archived: false,
        page_size: 10,
      }),
  });

  const suggestions = clientSuggestionsData?.results || [];
  const normalizedTyped = clientSearchText.trim().replace(/\s+/g, " ").toLowerCase();
  const exactMatchClient = suggestions.find((c) => c.normalized_name === normalizedTyped);
  const effectiveExistingClient = selectedClient || exactMatchClient || null;

  const { data: clientOrdersData } = useQuery({
    queryKey: ["orders", "client-history-for-create", effectiveExistingClient?.id],
    queryFn: () =>
      orderService.listOrders({
        client: effectiveExistingClient!.id,
        page_size: 25,
      }),
    enabled: Boolean(effectiveExistingClient?.id),
  });

  const eligiblePreviousOrders = React.useMemo(
    () => (clientOrdersData?.results || []).filter((o) => o.status !== "cancelled"),
    [clientOrdersData?.results],
  );

  React.useEffect(() => {
    if (effectiveExistingClient && isContinuation && eligiblePreviousOrders.length > 0) {
      const stillValid = eligiblePreviousOrders.some((o) => o.id === selectedParentOrderId);
      if (!stillValid) {
        setSelectedParentOrderId(eligiblePreviousOrders[0]!.id);
      }
    }
  }, [effectiveExistingClient, isContinuation, eligiblePreviousOrders, selectedParentOrderId]);

  const { data: parentOrderDetail } = useQuery({
    queryKey: ["orders", "detail", selectedParentOrderId],
    queryFn: () => orderService.getOrder(selectedParentOrderId),
    enabled: Boolean(isContinuation && selectedParentOrderId),
  });

  const handleClientInputChange = (value: string) => {
    setClientSearchText(value);
    setIsDropdownOpen(true);
    if (
      selectedClient &&
      value.trim().replace(/\s+/g, " ").toLowerCase() !== selectedClient.normalized_name
    ) {
      setSelectedClient(null);
      setIsContinuation(false);
      setSelectedParentOrderId("");
    }
  };

  const handleSelectExistingClient = (client: ClientRecord) => {
    setSelectedClient(client);
    setClientSearchText(client.name);
    setIsDropdownOpen(false);
    setSelectedParentOrderId("");
  };

  const updateSlot = (slot: FormSlot, updater: (prev: DraftSlotState) => DraftSlotState) => {
    if (slot === "id_card") {
      setCardState(updater);
    } else {
      setLanyardState(updater);
    }
  };

  const createCatalogOptionMutation = useMutation({
    mutationFn: () => {
      if (!catalogModal || !newOptionName.trim()) {
        throw new Error("Enter an option name.");
      }
      const applicableTo: "id_card" | "lanyard" | "both" =
        catalogModal.category === "accessory"
          ? "both"
          : catalogModal.slot === "lanyard" && catalogModal.category !== "holder"
            ? "lanyard"
            : catalogModal.category === "card_type"
              ? "id_card"
              : "both";
      const parsedCap = parseInt(newBatchCapacity, 10);
      return catalogService.createOption({
        category: catalogModal.category,
        name: newOptionName.trim(),
        applicable_to: applicableTo,
        batch_capacity:
          catalogModal.category === "lanyard_size" && !Number.isNaN(parsedCap) && parsedCap > 0
            ? parsedCap
            : undefined,
      });
    },
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: ["catalog", "overview"] });
      if (catalogModal) {
        updateSlot(catalogModal.slot, (prev) => {
          switch (created.category) {
            case "card_type":
              return { ...prev, card_type_option: created.id };
            case "lanyard_size":
              return { ...prev, lanyard_size_option: created.id };
            case "holder":
              return { ...prev, holder_requirement: "required", holder_option: created.id };
            case "hook":
              return {
                ...prev,
                hook_requirement: "required",
                hook_option: created.id,
                attachment_party: "completed_by_adarsh",
              };
            default:
              return prev;
          }
        });
      }
      addToast({
        title: `${created.name} Added`,
        description: `Saved to ${CATALOG_CATEGORY_TITLES[created.category]} options and selected.`,
        variant: "success",
      });
      setCatalogModal(null);
      setNewOptionName("");
      setNewOptionError(null);
    },
    onError: (err) => {
      setNewOptionError(
        err instanceof ApiClientError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Could not save option.",
      );
    },
  });

  const openQuickAddCatalog = (category: CatalogCategory, slot: FormSlot) => {
    setNewOptionName("");
    setNewBatchCapacity("30");
    setNewOptionError(null);
    setCatalogModal({
      category,
      slot,
      categoryLabel: CATALOG_CATEGORY_TITLES[category],
    });
  };

  const buildActiveItems = (): CreateOrderItemInput[] => {
    const active: CreateOrderItemInput[] = [];
    const cardQty = parseQty(cardState.quantityText);
    const lanyardQty = parseQty(lanyardState.quantityText);

    const toPayload = (
      slotState: DraftSlotState,
      qty: number,
      fallbackName: string,
    ): CreateOrderItemInput => {
      const { quantityText: _q, ...rest } = slotState;
      const clean: CreateOrderItemInput = {
        ...rest,
        item_name: rest.item_name.trim() || fallbackName,
        ordered_quantity: qty,
      };
      if (!isContinuation || !selectedParentOrderId) {
        delete clean.original_item;
        delete clean.allocate_from_surplus_quantity;
        delete clean.use_remaining_surplus;
      }
      return clean;
    };

    if (cardQty > 0) {
      active.push(toPayload(cardState, cardQty, "ID Cards"));
    }
    if (lanyardQty > 0) {
      active.push(toPayload(lanyardState, lanyardQty, "Lanyards"));
    }
    return active;
  };

  const createOrderMutation = useMutation({
    mutationFn: () => {
      const effectiveClient = selectedClient || exactMatchClient || null;
      const activeItems = buildActiveItems();
      return orderService.createOrder({
        client_id: effectiveClient ? effectiveClient.id : null,
        client_name: effectiveClient ? undefined : clientSearchText.trim(),
        original_order:
          isContinuation && selectedParentOrderId ? selectedParentOrderId : null,
        order_date: getTodayIso(),
        expected_completion_date: null,
        status: "confirmed",
        notes: "",
        idempotency_key: idempotencyKey,
        items: activeItems,
      });
    },
    onSuccess: (createdOrder) => {
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
      void queryClient.invalidateQueries({ queryKey: ["clients"] });
      void queryClient.invalidateQueries({ queryKey: ["production"] });
      addToast({
        title: `Order ${createdOrder.order_number} Created`,
        description: `Saved order for ${createdOrder.client_name}.`,
        variant: "success",
      });
      if (onSuccess) {
        onSuccess(createdOrder.id);
      } else {
        navigate(`/orders/${createdOrder.id}`, { replace: true });
      }
    },
    onError: (err) => {
      if (err instanceof ApiClientError) {
        setFormError(err.message);
      } else {
        setFormError("Unable to create order. Please check all fields and try again.");
      }
    },
  });

  const cardQty = parseQty(cardState.quantityText);
  const lanyardQty = parseQty(lanyardState.quantityText);
  const totalUnits = cardQty + lanyardQty;

  React.useEffect(() => {
    onFooterStateChange?.({
      cardQty,
      lanyardQty,
      isPending: createOrderMutation.isPending,
    });
  }, [cardQty, lanyardQty, createOrderMutation.isPending, onFooterStateChange]);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);

    if (!selectedClient && !clientSearchText.trim()) {
      setFormError("Please select an existing client or enter a new client name.");
      return;
    }

    if (cardQty <= 0 && lanyardQty <= 0) {
      setFormError("Enter a quantity for ID Card, Lanyard, or both.");
      return;
    }

    if (lanyardQty > 0 && !lanyardState.lanyard_size_option) {
      setFormError("Please select a Lanyard Size (12 mm, 16 mm, or 20 mm).");
      return;
    }

    createOrderMutation.mutate();
  };

  const resolvedExistingClient = selectedClient || exactMatchClient || null;

  const handleQuantityChange = (slot: FormSlot, nextText: string) => {
    const nextQty = parseQty(nextText);
    updateSlot(slot, (prev) => {
      const parentItemObj = parentOrderDetail?.items.find((p) => p.id === prev.original_item);
      const maxAvail = parentItemObj ? Math.max(0, parentItemObj.available_surplus_quantity ?? 0) : 0;
      return {
        ...prev,
        quantityText: nextText,
        allocate_from_surplus_quantity: prev.use_remaining_surplus
          ? Math.min(maxAvail, nextQty)
          : Math.min(prev.allocate_from_surplus_quantity || 0, nextQty),
      };
    });
  };

  const renderContinuationLink = (
    slot: FormSlot,
    slotState: DraftSlotState,
    slotQty: number,
    parentOrder: OrderDetailRecord,
  ) => {
    const categoryFilter = slot === "id_card" ? "id_card" : "lanyard";
    const eligibleItems = parentOrder.items.filter((p) => p.category === categoryFilter);
    if (eligibleItems.length === 0) return null;

    const linkedParentItem = eligibleItems.find((p) => p.id === slotState.original_item);
    const availLeftover = linkedParentItem
      ? Math.max(0, linkedParentItem.available_surplus_quantity ?? 0)
      : 0;
    const maxUsable = Math.min(availLeftover, Math.max(0, slotQty));
    const carriedQty = Math.min(slotState.allocate_from_surplus_quantity || 0, maxUsable);
    const netToProduce = Math.max(0, slotQty - carriedQty);
    const selectedSizeObj = (catalog?.lanyard_sizes || []).find(
      (s) => s.id === slotState.lanyard_size_option,
    );
    const batchCap = slot === "id_card" ? 1 : selectedSizeObj?.batch_capacity || 30;
    const minBatches =
      slot === "lanyard" && netToProduce > 0 ? Math.ceil(netToProduce / batchCap) : 0;
    const minPrintQty = slot === "lanyard" ? minBatches * batchCap : netToProduce;

    return (
      <div className="rounded-[4px] border border-blue-200/80 bg-blue-50/40 p-3 space-y-2 text-xs">
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField id={`continue-${slot}`} label={`Link to ${parentOrder.order_number} Item`}>
            <Select
              id={`continue-${slot}`}
              value={slotState.original_item || ""}
              onChange={(e) => {
                const pid = e.target.value || null;
                const pObj = eligibleItems.find((p) => p.id === pid);
                const pAvail = pObj?.available_surplus_quantity ?? 0;
                updateSlot(slot, (prev) => {
                  if (!pObj) {
                    return {
                      ...prev,
                      original_item: null,
                      item_name: slot === "id_card" ? "ID Cards" : "Lanyards",
                      allocate_from_surplus_quantity: 0,
                      use_remaining_surplus: false,
                    };
                  }
                  const curQty = parseQty(prev.quantityText);
                  const autoUse = Math.min(curQty, pAvail);
                  return {
                    ...prev,
                    original_item: pObj.id,
                    item_name: pObj.item_name,
                    card_orientation: pObj.card_orientation || "vertical",
                    card_printing: pObj.card_printing || "double_sided",
                    card_type_option: pObj.card_type_option,
                    card_type_custom_name: pObj.card_type_custom_name || "",
                    lanyard_size_option: pObj.lanyard_size_option,
                    lanyard_design_requirements: pObj.lanyard_design_requirements || "",
                    lanyard_printing_specs: pObj.lanyard_printing_specs || "",
                    holder_requirement: pObj.holder_requirement || "not_required",
                    holder_option: pObj.holder_option,
                    hook_requirement: pObj.hook_requirement || "not_required",
                    hook_option: pObj.hook_option,
                    attachment_party: pObj.attachment_party || "completed_by_client",
                    allocate_from_surplus_quantity: autoUse,
                    use_remaining_surplus: pAvail > 0,
                  };
                });
              }}
            >
              <option value="">— No Link —</option>
              {eligibleItems.map((pItem) => (
                <option key={pItem.id} value={pItem.id}>
                  {pItem.item_name} ({pItem.available_surplus_quantity ?? 0} left)
                </option>
              ))}
            </Select>
          </FormField>

          {linkedParentItem ? (
            <FormField
              id={`carry-qty-${slot}`}
              label={`Use Remaining Stock (Max ${maxUsable.toLocaleString("en-IN")})`}
            >
              <Input
                id={`carry-qty-${slot}`}
                type="number"
                min={0}
                max={maxUsable}
                value={carriedQty}
                onChange={(e) => {
                  const parsed = parseInt(e.target.value, 10);
                  const clamped = Number.isNaN(parsed)
                    ? 0
                    : Math.min(maxUsable, Math.max(0, parsed));
                  updateSlot(slot, (prev) => ({
                    ...prev,
                    allocate_from_surplus_quantity: clamped,
                    use_remaining_surplus: clamped > 0,
                  }));
                }}
              />
            </FormField>
          ) : null}
        </div>

        {linkedParentItem ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[4px] border border-blue-100 bg-white px-2.5 py-1.5 text-slate-700 tabular-nums">
            <span>
              From {parentOrder.order_number}:{" "}
              <strong className="text-amber-700">&minus;{carriedQty}</strong>
            </span>
            <span>
              To Build: <strong className="text-blue-700">{netToProduce}</strong>
            </span>
            {slot === "lanyard" ? (
              <span>
                Plan ({batchCap}/batch):{" "}
                <strong className="text-slate-900">
                  {minPrintQty} pcs ({minBatches} {minBatches === 1 ? "batch" : "batches"})
                </strong>
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <>
      {formError ? (
        <div
          className="mb-4 flex items-start gap-2.5 rounded-[4px] border border-red-300 bg-red-50 p-3 text-[13px] text-red-800"
          role="alert"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <div>
            <p className="font-semibold">Validation Error</p>
            <p className="mt-0.5">{formError}</p>
          </div>
        </div>
      ) : null}

      <form id={ORDER_CREATE_FORM_ID} onSubmit={handleSubmit} className="space-y-4" noValidate>
        {/* CLIENT FIELD */}
        <div className="rounded-[6px] border border-slate-200/90 bg-slate-50/40 p-3.5">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-end sm:justify-between">
            <div ref={clientDropdownRef} className="relative w-full flex-1">
              <FormField
                id="order-client-input"
                label="Client Name"
                required
                action={
                  resolvedExistingClient ? (
                    <Badge variant="success">
                      <CheckCircle2 className="h-3 w-3" />
                      Existing: {resolvedExistingClient.name}
                    </Badge>
                  ) : clientSearchText.trim() ? (
                    <Badge variant="default">
                      <UserPlus className="h-3 w-3" />
                      New Client
                    </Badge>
                  ) : null
                }
              >
                <Input
                  id="order-client-input"
                  value={clientSearchText}
                  onChange={(e) => handleClientInputChange(e.target.value)}
                  onFocus={() => setIsDropdownOpen(true)}
                  placeholder="Type client name (e.g. ABC Public School)..."
                  autoComplete="off"
                  required
                />
              </FormField>

              {isDropdownOpen && clientSearchText.trim().length > 0 ? (
                <div className="absolute left-0 right-0 z-30 mt-1 max-h-60 overflow-y-auto rounded-[6px] border border-slate-200 bg-white p-1.5 shadow-lg">
                  {suggestions.length > 0 ? (
                    <div className="mb-1">
                      <p className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Existing Clients
                      </p>
                      {suggestions.map((client) => (
                        <button
                          key={client.id}
                          type="button"
                          onClick={() => handleSelectExistingClient(client)}
                          className="flex w-full items-center justify-between rounded-[4px] px-2.5 py-2 text-left text-[13px] text-slate-800 hover:bg-blue-50"
                        >
                          <span className="flex items-center gap-2 font-medium">
                            <Building2 className="h-3.5 w-3.5 text-blue-700" />
                            {client.name}
                          </span>
                          <span className="text-xs text-slate-500">
                            {client.order_count} order(s)
                          </span>
                        </button>
                      ))}
                    </div>
                  ) : null}

                  {!exactMatchClient ? (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedClient(null);
                        setIsDropdownOpen(false);
                      }}
                      className="flex w-full items-center justify-between rounded-[4px] border border-dashed border-blue-200 bg-blue-50/70 px-2.5 py-2 text-left text-[13px] font-medium text-blue-800 hover:bg-blue-100"
                      data-testid="create-inline-client-option"
                    >
                      <span className="flex items-center gap-2">
                        <UserPlus className="h-3.5 w-3.5 text-blue-700" />
                        New Client Will Be Created &ldquo;{clientSearchText.trim()}&rdquo;
                      </span>
                      <span className="text-[11px] font-semibold uppercase">Auto-Save</span>
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>

          {resolvedExistingClient && eligiblePreviousOrders.length > 0 ? (
            <div className="mt-3 rounded-[4px] border border-slate-200/80 bg-white p-3 space-y-2.5">
              <div className="flex flex-col justify-between gap-2.5 sm:flex-row sm:items-center">
                <p className="text-xs font-medium text-slate-700">
                  Continue from a previous order for {resolvedExistingClient.name}?
                </p>
                <div className="inline-flex h-8 shrink-0 items-center rounded-[4px] border border-slate-200 bg-slate-100 p-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setIsContinuation(false);
                      setSelectedParentOrderId("");
                    }}
                    className={`inline-flex h-full items-center rounded-[3px] px-3 text-xs font-medium transition-colors ${
                      !isContinuation
                        ? "bg-white text-slate-900 shadow-sm"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    No
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsContinuation(true);
                      if (!selectedParentOrderId && eligiblePreviousOrders[0]) {
                        setSelectedParentOrderId(eligiblePreviousOrders[0].id);
                      }
                    }}
                    data-testid="continuation-yes-btn"
                    className={`inline-flex h-full items-center rounded-[3px] px-3 text-xs font-medium transition-colors ${
                      isContinuation
                        ? "bg-white text-blue-700 shadow-sm"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    Yes (Extension)
                  </button>
                </div>
              </div>

              {isContinuation ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  <FormField id="parent-order-select" label="Previous Order">
                    <Select
                      id="parent-order-select"
                      value={selectedParentOrderId}
                      onChange={(e) => {
                        setSelectedParentOrderId(e.target.value);
                        setCardState((p) => ({
                          ...p,
                          original_item: null,
                          item_name: "ID Cards",
                          allocate_from_surplus_quantity: 0,
                          use_remaining_surplus: false,
                        }));
                        setLanyardState((p) => ({
                          ...p,
                          original_item: null,
                          item_name: "Lanyards",
                          allocate_from_surplus_quantity: 0,
                          use_remaining_surplus: false,
                        }));
                      }}
                    >
                      {eligiblePreviousOrders.map((ord) => {
                        const leftoverSum = ord.items_summary.reduce(
                          (sum, it) => sum + (it.available_surplus_quantity ?? 0),
                          0,
                        );
                        return (
                          <option key={ord.id} value={ord.id}>
                            {ord.order_number} &middot; {ord.order_date}
                            {leftoverSum > 0 ? ` (${leftoverSum} leftover)` : ""}
                          </option>
                        );
                      })}
                    </Select>
                  </FormField>

                  {parentOrderDetail ? (
                    <div className="rounded-[4px] border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs">
                      <p className="font-medium text-slate-700">
                        Leftover from {parentOrderDetail.order_number}:
                      </p>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {parentOrderDetail.items.map((pItem) => (
                          <span
                            key={pItem.id}
                            className="inline-flex items-center gap-1 rounded-[4px] bg-white px-2 py-0.5 text-[11.5px] text-slate-700 ring-1 ring-inset ring-slate-200 tabular-nums"
                          >
                            <span>{pItem.item_name}:</span>
                            <strong
                              className={
                                (pItem.available_surplus_quantity ?? 0) > 0
                                  ? "text-amber-700"
                                  : "text-slate-500"
                              }
                            >
                              {(pItem.available_surplus_quantity ?? 0).toLocaleString("en-IN")} left
                            </strong>
                          </span>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* TWO STACKED FORMS: ID CARD ABOVE, LANYARD BELOW */}
        <div className="space-y-4">
          {/* FORM 1: ID CARD */}
          <Card
            data-testid="id-card-form-section"
            className={
              cardQty > 0
                ? "border-blue-500/70 transition-colors"
                : "border-slate-200/90 transition-colors"
            }
          >
            <CardHeader className="flex flex-row items-center justify-between gap-2 bg-slate-50/50 px-4 py-2.5">
              <CardTitle className="flex items-center gap-2 text-[14px] font-semibold text-slate-900">
                <CreditCard className="h-4 w-4 text-blue-600" />
                ID Card
              </CardTitle>
              {cardQty > 0 ? (
                <Badge variant="info" className="tabular-nums">
                  {cardQty.toLocaleString("en-IN")} pcs
                </Badge>
              ) : null}
            </CardHeader>

            <CardContent className="space-y-3 p-4">
              {isContinuation && parentOrderDetail
                ? renderContinuationLink("id_card", cardState, cardQty, parentOrderDetail)
                : null}

              <div className="grid gap-3 sm:grid-cols-3">
                <FormField id="card-qty" label="Quantity">
                  <Input
                    id="card-qty"
                    type="number"
                    min={0}
                    value={cardState.quantityText}
                    onChange={(e) => handleQuantityChange("id_card", e.target.value)}
                    placeholder="0"
                    data-testid="card-qty-input"
                  />
                </FormField>

                <FormField id="card-orientation" label="Orientation">
                  <Select
                    id="card-orientation"
                    value={cardState.card_orientation || "vertical"}
                    onChange={(e) =>
                      setCardState((prev) => ({
                        ...prev,
                        card_orientation: e.target.value as CardOrientation,
                      }))
                    }
                  >
                    <option value="vertical">Vertical</option>
                    <option value="horizontal">Horizontal</option>
                  </Select>
                </FormField>

                <FormField id="card-printing" label="Printing Sides">
                  <Select
                    id="card-printing"
                    value={cardState.card_printing || "double_sided"}
                    onChange={(e) =>
                      setCardState((prev) => ({
                        ...prev,
                        card_printing: e.target.value as CardPrintingSide,
                      }))
                    }
                  >
                    <option value="double_sided">Double-Sided</option>
                    <option value="single_sided">Single-Sided</option>
                  </Select>
                </FormField>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <FormField
                  id="card-type"
                  label="Card Type"
                  action={
                    <button
                      type="button"
                      onClick={() => openQuickAddCatalog("card_type", "id_card")}
                      className="inline-flex items-center gap-0.5 text-[11px] font-medium text-blue-700 hover:underline"
                    >
                      <Plus className="h-3 w-3" />
                      Add
                    </button>
                  }
                >
                  <Select
                    id="card-type"
                    value={cardState.card_type_option || ""}
                    onChange={(e) =>
                      setCardState((prev) => ({
                        ...prev,
                        card_type_option: e.target.value || null,
                      }))
                    }
                  >
                    <option value="">— Standard —</option>
                    {(catalog?.card_types || []).map((ct) => (
                      <option key={ct.id} value={ct.id}>
                        {ct.name}
                      </option>
                    ))}
                  </Select>
                </FormField>

                <FormField
                  id="card-holder"
                  label="Holder"
                  action={
                    <button
                      type="button"
                      onClick={() => openQuickAddCatalog("holder", "id_card")}
                      className="inline-flex items-center gap-0.5 text-[11px] font-medium text-blue-700 hover:underline"
                    >
                      <Plus className="h-3 w-3" />
                      Add
                    </button>
                  }
                >
                  <Select
                    id="card-holder"
                    value={cardState.holder_option || ""}
                    onChange={(e) => {
                      const optId = e.target.value || null;
                      setCardState((prev) => ({
                        ...prev,
                        holder_option: optId,
                        holder_requirement: optId ? "required" : "not_required",
                      }));
                    }}
                  >
                    <option value="">— No Holder —</option>
                    {(catalog?.holders || []).map((h) => (
                      <option key={h.id} value={h.id}>
                        {h.name}
                      </option>
                    ))}
                  </Select>
                </FormField>
              </div>
            </CardContent>
          </Card>

          {/* FORM 2: LANYARD */}
          <Card
            data-testid="lanyard-form-section"
            className={
              lanyardQty > 0
                ? "border-purple-500/70 transition-colors"
                : "border-slate-200/90 transition-colors"
            }
          >
            <CardHeader className="flex flex-row items-center justify-between gap-2 bg-slate-50/50 px-4 py-2.5">
              <CardTitle className="flex items-center gap-2 text-[14px] font-semibold text-slate-900">
                <Ribbon className="h-4 w-4 text-purple-600" />
                Lanyard
              </CardTitle>
              {lanyardQty > 0 ? (
                <Badge
                  variant="neutral"
                  className="border-purple-200 bg-purple-50 text-purple-800 tabular-nums"
                >
                  {lanyardQty.toLocaleString("en-IN")} pcs
                </Badge>
              ) : null}
            </CardHeader>

            <CardContent className="space-y-3 p-4">
              {isContinuation && parentOrderDetail
                ? renderContinuationLink("lanyard", lanyardState, lanyardQty, parentOrderDetail)
                : null}

              <div className="grid gap-3 sm:grid-cols-3">
                <FormField id="lanyard-qty" label="Quantity">
                  <Input
                    id="lanyard-qty"
                    type="number"
                    min={0}
                    value={lanyardState.quantityText}
                    onChange={(e) => handleQuantityChange("lanyard", e.target.value)}
                    placeholder="0"
                    data-testid="lanyard-qty-input"
                  />
                </FormField>

                <FormField
                  id="lanyard-size"
                  label="Lanyard Size"
                  action={
                    <button
                      type="button"
                      onClick={() => openQuickAddCatalog("lanyard_size", "lanyard")}
                      className="inline-flex items-center gap-0.5 text-[11px] font-medium text-blue-700 hover:underline"
                    >
                      <Plus className="h-3 w-3" />
                      Add
                    </button>
                  }
                >
                  <Select
                    id="lanyard-size"
                    value={lanyardState.lanyard_size_option || ""}
                    onChange={(e) =>
                      setLanyardState((prev) => ({
                        ...prev,
                        lanyard_size_option: e.target.value || null,
                      }))
                    }
                  >
                    <option value="">— Select Size —</option>
                    {(catalog?.lanyard_sizes || []).map((sz) => (
                      <option key={sz.id} value={sz.id}>
                        {sz.name}
                      </option>
                    ))}
                  </Select>
                </FormField>

                <FormField
                  id="lanyard-hook"
                  label="Hook"
                  action={
                    <button
                      type="button"
                      onClick={() => openQuickAddCatalog("hook", "lanyard")}
                      className="inline-flex items-center gap-0.5 text-[11px] font-medium text-blue-700 hover:underline"
                    >
                      <Plus className="h-3 w-3" />
                      Add
                    </button>
                  }
                >
                  <Select
                    id="lanyard-hook"
                    value={lanyardState.hook_option || ""}
                    onChange={(e) => {
                      const optId = e.target.value || null;
                      setLanyardState((prev) => ({
                        ...prev,
                        hook_option: optId,
                        hook_requirement: optId ? "required" : "not_required",
                        attachment_party: optId ? "completed_by_adarsh" : "completed_by_client",
                      }));
                    }}
                  >
                    <option value="">— No Hook —</option>
                    {(catalog?.hooks || []).map((hk) => (
                      <option key={hk.id} value={hk.id}>
                        {hk.name}
                      </option>
                    ))}
                  </Select>
                </FormField>
              </div>
            </CardContent>
          </Card>
        </div>

        {!renderInDrawer ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-slate-200/80 bg-white px-4 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            <div className="text-[13px] text-slate-600 tabular-nums">
              {totalUnits > 0 ? (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  {cardQty > 0 ? (
                    <span>
                      ID Card:{" "}
                      <strong className="text-slate-900">{cardQty.toLocaleString("en-IN")}</strong>
                    </span>
                  ) : null}
                  {lanyardQty > 0 ? (
                    <span>
                      Lanyard:{" "}
                      <strong className="text-slate-900">
                        {lanyardQty.toLocaleString("en-IN")}
                      </strong>
                    </span>
                  ) : null}
                </div>
              ) : (
                <span className="text-slate-500">
                  Enter quantity for ID Card, Lanyard, or both.
                </span>
              )}
            </div>

            <Button
              type="submit"
              disabled={createOrderMutation.isPending}
              data-testid="submit-create-order-btn"
            >
              <Save className="h-4 w-4" />
              {createOrderMutation.isPending ? "Saving..." : "Save Order"}
            </Button>
          </div>
        ) : null}
      </form>

      {/* Quick Add Custom Catalog Option Drawer */}
      <Drawer
        open={Boolean(catalogModal)}
        onOpenChange={(open) => {
          if (!open) setCatalogModal(null);
        }}
        title={catalogModal ? `Add ${catalogModal.categoryLabel}` : "Add Catalog Option"}
        size="sm"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setNewOptionError(null);
            createCatalogOptionMutation.mutate();
          }}
          className="space-y-4"
        >
          {newOptionError ? (
            <div className="flex items-start gap-2 rounded-[4px] border border-red-200 bg-red-50 p-2.5 text-xs text-red-700">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{newOptionError}</span>
            </div>
          ) : null}

          <FormField id="new-catalog-option-name" label="Option Name" required>
            <Input
              id="new-catalog-option-name"
              value={newOptionName}
              onChange={(e) => setNewOptionName(e.target.value)}
              placeholder={
                catalogModal?.category === "lanyard_size"
                  ? "e.g. 25 mm"
                  : catalogModal?.category === "hook"
                    ? "e.g. Carabiner Metal Hook"
                    : catalogModal?.category === "holder"
                      ? "e.g. Waterproof Zipper Pouch"
                      : "Enter option name..."
              }
              required
            />
          </FormField>

          {catalogModal?.category === "lanyard_size" ? (
            <FormField
              id="new-catalog-batch-cap"
              label="Pieces Per Batch"
              hint="e.g. 30 for 16 mm, 25 for 20 mm."
            >
              <Input
                id="new-catalog-batch-cap"
                type="number"
                min={1}
                max={500}
                value={newBatchCapacity}
                onChange={(e) => setNewBatchCapacity(e.target.value)}
              />
            </FormField>
          ) : null}

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-3.5">
            <Button
              type="submit"
              disabled={createCatalogOptionMutation.isPending || !newOptionName.trim()}
            >
              {createCatalogOptionMutation.isPending ? "Saving..." : "Save Option"}
            </Button>
          </div>
        </form>
      </Drawer>
    </>
  );
}

export interface CreateOrderDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  preselectedClientId?: string | null;
  preselectedContinueOrderId?: string | null;
}

export function CreateOrderDrawer({
  open,
  onOpenChange,
  preselectedClientId = null,
  preselectedContinueOrderId = null,
}: CreateOrderDrawerProps): React.ReactElement {
  const navigate = useNavigate();
  const [footerState, setFooterState] = React.useState({
    cardQty: 0,
    lanyardQty: 0,
    isPending: false,
  });

  const totalUnits = footerState.cardQty + footerState.lanyardQty;

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      title="New Order"
      size="lg"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-[13px] text-slate-600 tabular-nums">
            {totalUnits > 0 ? (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {footerState.cardQty > 0 ? (
                  <span>
                    ID Card:{" "}
                    <strong className="text-slate-900">
                      {footerState.cardQty.toLocaleString("en-IN")}
                    </strong>
                  </span>
                ) : null}
                {footerState.lanyardQty > 0 ? (
                  <span>
                    Lanyard:{" "}
                    <strong className="text-slate-900">
                      {footerState.lanyardQty.toLocaleString("en-IN")}
                    </strong>
                  </span>
                ) : null}
              </div>
            ) : (
              <span className="text-slate-500">Enter quantity for ID Card, Lanyard, or both.</span>
            )}
          </div>

          <Button
            type="submit"
            form={ORDER_CREATE_FORM_ID}
            disabled={footerState.isPending}
            data-testid="submit-create-order-btn"
          >
            <Save className="h-4 w-4" />
            {footerState.isPending ? "Saving..." : "Save Order"}
          </Button>
        </div>
      }
    >
      {open ? (
        <OrderCreateForm
          preselectedClientId={preselectedClientId}
          preselectedContinueOrderId={preselectedContinueOrderId}
          renderInDrawer
          onFooterStateChange={setFooterState}
          onSuccess={(createdOrderId) => {
            onOpenChange(false);
            navigate(`/orders/${createdOrderId}`);
          }}
        />
      ) : null}
    </Drawer>
  );
}
