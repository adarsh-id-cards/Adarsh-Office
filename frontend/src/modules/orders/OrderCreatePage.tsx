import * as React from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  CreditCard,
  Plus,
  Ribbon,
  Save,
  Trash2,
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
import { PageHeader } from "@/components/shared/PageHeader";
import type { ClientRecord } from "@/types/clients";
import type {
  AccessoryRequirement,
  AttachmentParty,
  CardOrientation,
  CardPrintingSide,
  CatalogCategory,
  CreateOrderItemInput,
} from "@/types/orders";

const CATALOG_CATEGORY_TITLES: Record<CatalogCategory, string> = {
  card_type: "Card Type",
  lanyard_size: "Lanyard Size",
  holder: "ID Card Holder",
  hook: "Lanyard Hook / Fitting",
  accessory: "Additional Accessory",
};

interface DraftOrderItem extends CreateOrderItemInput {
  localId: string;
}

function createDefaultCardItem(): DraftOrderItem {
  return {
    localId: `item-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    item_name: "Student ID Cards",
    category: "id_card",
    ordered_quantity: 100,
    card_orientation: "vertical",
    card_printing: "double_sided",
    card_type_option: null,
    card_type_custom_name: "",
    holder_requirement: "not_selected",
    holder_option: null,
    hook_requirement: "not_required",
    hook_option: null,
    attachment_party: "not_applicable",
    accessory_ids: [],
    notes: "",
  };
}

function createDefaultLanyardItem(defaultSizeId: string | null = null): DraftOrderItem {
  return {
    localId: `item-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    item_name: "Printed Lanyards",
    category: "lanyard",
    ordered_quantity: 100,
    lanyard_size_option: defaultSizeId,
    lanyard_design_requirements: "",
    lanyard_printing_specs: "",
    hook_requirement: "required",
    hook_option: null,
    holder_requirement: "not_selected",
    holder_option: null,
    attachment_party: "completed_by_adarsh",
    accessory_ids: [],
    notes: "",
  };
}

function getTodayIso(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function OrderCreatePage(): React.ReactElement {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const preselectedClientId = searchParams.get("clientId");
  const preselectedContinueOrderId = searchParams.get("continueOrderId");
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
  const hasAppliedPreloadRef = React.useRef(false);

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

  const [items, setItems] = React.useState<DraftOrderItem[]>(() => [createDefaultCardItem()]);
  const [formError, setFormError] = React.useState<string | null>(null);

  // Quick-add custom Catalog Option drawer state
  const [catalogModal, setCatalogModal] = React.useState<{
    category: CatalogCategory;
    itemLocalId: string;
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
    setItems((prev) =>
      prev.map((it) =>
        it.category === "lanyard" && !it.lanyard_size_option
          ? { ...it, lanyard_size_option: defaultSizeId }
          : it,
      ),
    );
  }, [catalog]);

  const { data: preloadedClient } = useQuery({
    queryKey: ["clients", "detail", preselectedClientId],
    queryFn: () => clientService.getClient(preselectedClientId!),
    enabled: Boolean(preselectedClientId),
  });

  React.useEffect(() => {
    if (preloadedClient && !hasAppliedPreloadRef.current) {
      hasAppliedPreloadRef.current = true;
      setSelectedClient(preloadedClient);
      setClientSearchText(preloadedClient.name);
    }
  }, [preloadedClient]);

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

  const updateItem = (localId: string, updater: (prev: DraftOrderItem) => DraftOrderItem) => {
    setItems((prevItems) =>
      prevItems.map((item) => (item.localId === localId ? updater(item) : item)),
    );
  };

  const handleAddCardItem = () => {
    setItems((prev) => [
      ...prev,
      {
        ...createDefaultCardItem(),
        item_name: prev.length === 1 ? "Staff ID Cards" : `ID Card Item #${prev.length + 1}`,
      },
    ]);
  };

  const handleAddLanyardItem = () => {
    const defaultSizeId =
      catalog?.lanyard_sizes.find((s) => s.code === "lanyard_16mm")?.id ||
      catalog?.lanyard_sizes[0]?.id ||
      null;
    setItems((prev) => [...prev, createDefaultLanyardItem(defaultSizeId)]);
  };

  const handleRemoveItem = (localId: string) => {
    if (items.length <= 1) return;
    setItems((prev) => prev.filter((item) => item.localId !== localId));
  };

  const createCatalogOptionMutation = useMutation({
    mutationFn: () => {
      if (!catalogModal || !newOptionName.trim()) {
        throw new Error("Enter an option name.");
      }
      const targetItem = items.find((it) => it.localId === catalogModal.itemLocalId);
      const applicableTo: "id_card" | "lanyard" | "both" =
        catalogModal.category === "accessory"
          ? "both"
          : targetItem?.category === "lanyard" && catalogModal.category !== "holder"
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
        updateItem(catalogModal.itemLocalId, (prev) => {
          switch (created.category) {
            case "card_type":
              return { ...prev, card_type_option: created.id };
            case "lanyard_size":
              return { ...prev, lanyard_size_option: created.id };
            case "holder":
              return { ...prev, holder_requirement: "required", holder_option: created.id };
            case "hook":
              return { ...prev, hook_requirement: "required", hook_option: created.id };
            case "accessory": {
              const existing = prev.accessory_ids || [];
              return {
                ...prev,
                accessory_ids: existing.includes(created.id)
                  ? existing
                  : [...existing, created.id],
              };
            }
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

  const openQuickAddCatalog = (category: CatalogCategory, itemLocalId: string) => {
    setNewOptionName("");
    setNewBatchCapacity("30");
    setNewOptionError(null);
    setCatalogModal({
      category,
      itemLocalId,
      categoryLabel: CATALOG_CATEGORY_TITLES[category],
    });
  };

  const createOrderMutation = useMutation({
    mutationFn: () => {
      const effectiveClient = selectedClient || exactMatchClient || null;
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
        items: items.map(({ localId: _localId, ...rest }) => {
          const clean = { ...rest };
          if (!isContinuation || !selectedParentOrderId) {
            delete clean.original_item;
            delete clean.allocate_from_surplus_quantity;
            delete clean.use_remaining_surplus;
          }
          return clean;
        }),
      });
    },
    onSuccess: (createdOrder) => {
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
      void queryClient.invalidateQueries({ queryKey: ["clients"] });
      addToast({
        title: `Order ${createdOrder.order_number} Created`,
        description: `Saved order for ${createdOrder.client_name} with ${createdOrder.items.length} item(s).`,
        variant: "success",
      });
      navigate(`/orders/${createdOrder.id}`, { replace: true });
    },
    onError: (err) => {
      if (err instanceof ApiClientError) {
        setFormError(err.message);
      } else {
        setFormError("Unable to create order. Please check all fields and try again.");
      }
    },
  });

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);

    if (!selectedClient && !clientSearchText.trim()) {
      setFormError("Please select an existing client or enter a new client name.");
      return;
    }

    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (!item) continue;
      const label = `Item #${i + 1}`;
      if (!item.item_name.trim()) {
        setFormError(`${label}: Item name is required.`);
        return;
      }
      if (!item.ordered_quantity || item.ordered_quantity < 1) {
        setFormError(`${label} (${item.item_name}): Quantity must be at least 1.`);
        return;
      }
      if (item.category === "id_card") {
        if (!item.card_orientation) {
          setFormError(`${label} (${item.item_name}): Please select ID Card Orientation.`);
          return;
        }
        if (!item.card_printing) {
          setFormError(`${label} (${item.item_name}): Please select ID Card Printing sides.`);
          return;
        }
      } else if (item.category === "lanyard") {
        if (!item.lanyard_size_option) {
          setFormError(
            `${label} (${item.item_name}): Please select a Lanyard Size (12 mm, 16 mm, or 20 mm).`,
          );
          return;
        }
      }
    }

    createOrderMutation.mutate();
  };

  const totalUnits = items.reduce(
    (sum, item) => sum + (Number(item.ordered_quantity) > 0 ? Number(item.ordered_quantity) : 0),
    0,
  );
  const resolvedExistingClient = selectedClient || exactMatchClient || null;

  return (
    <div className="space-y-5">
      <PageHeader
        backLink={{ to: "/orders", label: "Orders" }}
        title="Create New Order"
        actions={
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => navigate("/orders")}
            disabled={createOrderMutation.isPending}
          >
            Cancel
          </Button>
        }
      />

      {formError ? (
        <div
          className="flex items-start gap-2.5 rounded-[10px] border border-red-300 bg-red-50 p-3.5 text-[13.5px] text-red-800"
          role="alert"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <div>
            <p className="font-semibold">Validation Error</p>
            <p className="mt-0.5">{formError}</p>
          </div>
        </div>
      ) : null}

      <form id="create-order-form" onSubmit={handleSubmit} className="space-y-5" noValidate>
        {/* CLIENT SELECTION */}
        <Card>
          <CardHeader className="py-3.5">
            <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
              <CardTitle className="text-[15px] font-semibold text-slate-900">
                Step 1 — Client
              </CardTitle>
              {resolvedExistingClient ? (
                <Badge variant="success">
                  <CheckCircle2 className="h-3 w-3" />
                  Existing: {resolvedExistingClient.name}
                </Badge>
              ) : clientSearchText.trim() ? (
                <Badge variant="default">
                  <UserPlus className="h-3 w-3" />
                  New Client: &ldquo;{clientSearchText.trim()}&rdquo;
                </Badge>
              ) : null}
            </div>
          </CardHeader>
          <CardContent className="pt-2">
            <div ref={clientDropdownRef} className="relative max-w-xl">
              <FormField
                id="order-client-input"
                label="Client Name"
                required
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
                <div className="absolute left-0 right-0 z-30 mt-1 max-h-60 overflow-y-auto rounded-[12px] border border-slate-200 bg-white p-1.5 shadow-lg">
                  {suggestions.length > 0 ? (
                    <div className="mb-1">
                      <p className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Matching Existing Clients
                      </p>
                      {suggestions.map((client) => (
                        <button
                          key={client.id}
                          type="button"
                          onClick={() => handleSelectExistingClient(client)}
                          className="flex w-full items-center justify-between rounded-[8px] px-2.5 py-2 text-left text-[13.5px] text-slate-800 hover:bg-blue-50"
                        >
                          <span className="flex items-center gap-2 font-medium">
                            <Building2 className="h-3.5 w-3.5 text-blue-700" />
                            {client.name}
                          </span>
                          <span className="text-[12px] text-slate-500">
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
                      className="flex w-full items-center justify-between rounded-[8px] border border-dashed border-blue-200 bg-blue-50/70 px-2.5 py-2 text-left text-[13px] font-medium text-blue-800 hover:bg-blue-100"
                      data-testid="create-inline-client-option"
                    >
                      <span className="flex items-center gap-2">
                        <UserPlus className="h-3.5 w-3.5 text-blue-700" />
                        New Client Will Be Created &ldquo;{clientSearchText.trim()}&rdquo; (Auto-Create)
                      </span>
                  <span className="text-[11px] font-semibold uppercase">Auto-Save</span>
                </button>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* Optional Continuation / Extension Prompt */}
        {resolvedExistingClient && eligiblePreviousOrders.length > 0 ? (
          <div className="mt-4 rounded-xl border border-slate-200/80 bg-slate-50/70 p-4 space-y-3">
            <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div>
                <p className="text-[13.5px] font-semibold text-slate-900">
                  Is this part of {resolvedExistingClient.name}&rsquo;s previous order?
                </p>
                <p className="text-xs text-slate-500">
                  Creates a separate new order linked to the previous one so leftover stock carries over cleanly.
                </p>
              </div>
              <div className="inline-flex shrink-0 items-center rounded-lg bg-slate-200/70 p-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setIsContinuation(false);
                    setSelectedParentOrderId("");
                  }}
                  className={`rounded-md px-3 py-1 text-xs font-medium transition-all ${
                    !isContinuation
                      ? "bg-white text-slate-900 shadow-sm"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  No (New Order)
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
                  className={`rounded-md px-3 py-1 text-xs font-medium transition-all ${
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
              <div className="grid gap-3 pt-1 sm:grid-cols-2">
                <FormField id="parent-order-select" label="Previous Order to Continue">
                  <Select
                    id="parent-order-select"
                    value={selectedParentOrderId}
                    onChange={(e) => {
                      setSelectedParentOrderId(e.target.value);
                      setItems((prev) =>
                        prev.map((it) => ({
                          ...it,
                          original_item: null,
                          allocate_from_surplus_quantity: 0,
                          use_remaining_surplus: false,
                        })),
                      );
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
                          {leftoverSum > 0 ? ` (${leftoverSum} leftover in office)` : ""}
                        </option>
                      );
                    })}
                  </Select>
                </FormField>

                {parentOrderDetail ? (
                  <div className="rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-xs">
                    <p className="font-medium text-slate-700">
                      Available office leftover from {parentOrderDetail.order_number}:
                    </p>
                    <div className="mt-1 flex flex-wrap gap-2">
                      {parentOrderDetail.items.map((pItem) => (
                        <span
                          key={pItem.id}
                          className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11.5px] text-slate-700 tabular-nums"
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
      </CardContent>
    </Card>

        {/* ORDER ITEMS */}
        <div className="space-y-4">
          <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
            <div className="flex items-center gap-2.5">
              <h2 className="text-base font-semibold text-slate-900">
                Step 2 — Order Items ({items.length})
              </h2>
              <Badge variant="neutral" className="tabular-nums">
                {totalUnits.toLocaleString("en-IN")} total units
              </Badge>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleAddCardItem}
                data-testid="add-card-item-btn"
                className="border-blue-300 text-blue-700 hover:bg-blue-50"
              >
                <Plus className="h-3.5 w-3.5" />
                Add ID Card Item
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleAddLanyardItem}
                data-testid="add-lanyard-item-btn"
                className="border-purple-300 text-purple-700 hover:bg-purple-50"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Lanyard Item
              </Button>
            </div>
          </div>

          {items.map((item, index) => {
            const isCard = item.category === "id_card";

            return (
              <Card
                key={item.localId}
                className={`overflow-hidden shadow-sm transition-colors ${
                  isCard ? "border-blue-200" : "border-purple-200"
                }`}
              >
                <CardHeader
                  className={`py-3 ${
                    isCard ? "border-b border-blue-100 bg-blue-50/60" : "border-b border-purple-100 bg-purple-50/60"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold text-white ${
                          isCard ? "bg-blue-700" : "bg-purple-700"
                        }`}
                      >
                        {index + 1}
                      </span>
                      <span className="text-[15px] font-semibold text-slate-900">
                        {item.item_name || `Item #${index + 1}`}
                      </span>
                      <Badge
                        variant="neutral"
                        className={
                          isCard
                            ? "border border-blue-200 bg-blue-100 text-blue-800"
                            : "border border-purple-200 bg-purple-100 text-purple-800"
                        }
                      >
                        {isCard ? (
                          <>
                            <CreditCard className="h-3 w-3" />
                            ID Card
                          </>
                        ) : (
                          <>
                            <Ribbon className="h-3 w-3" />
                            Lanyard
                          </>
                        )}
                      </Badge>
                    </div>

                    {items.length > 1 ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => handleRemoveItem(item.localId)}
                        className="text-red-600 hover:bg-red-50 hover:text-red-700"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Remove
                      </Button>
                    ) : null}
                  </div>
                </CardHeader>

                <CardContent className="space-y-4 pt-4">
                  {/* Optional Continuation Item Link & Carryover Calculation */}
                  {isContinuation && parentOrderDetail ? (() => {
                    const linkedParentItem = parentOrderDetail.items.find(
                      (p) => p.id === item.original_item,
                    );
                    const otherAllocatedForSameParent = items.reduce(
                      (sum, other) =>
                        other.localId !== item.localId &&
                        other.original_item === item.original_item
                          ? sum + (other.allocate_from_surplus_quantity || 0)
                          : sum,
                      0,
                    );
                    const availLeftover = linkedParentItem
                      ? Math.max(
                          0,
                          (linkedParentItem.available_surplus_quantity ?? 0) -
                            otherAllocatedForSameParent,
                        )
                      : 0;
                    const maxUsable = Math.min(availLeftover, Math.max(0, item.ordered_quantity));
                    const carriedQty = Math.min(
                      item.allocate_from_surplus_quantity || 0,
                      maxUsable,
                    );
                    const netToProduce = Math.max(0, item.ordered_quantity - carriedQty);
                    const selectedSizeObj = (catalog?.lanyard_sizes || []).find(
                      (s) => s.id === item.lanyard_size_option,
                    );
                    const batchCap = isCard ? 1 : selectedSizeObj?.batch_capacity || 30;
                    const minBatches =
                      !isCard && netToProduce > 0 ? Math.ceil(netToProduce / batchCap) : 0;
                    const minPrintQty = !isCard ? minBatches * batchCap : netToProduce;
                    const totalAfterPrint = carriedQty + minPrintQty;
                    const estRemainingAfterOrder = Math.max(
                      0,
                      totalAfterPrint - item.ordered_quantity,
                    );

                    return (
                      <div className="rounded-lg border border-blue-200/80 bg-blue-50/40 p-3.5 space-y-2.5 text-xs">
                        <div className="grid gap-3 sm:grid-cols-2">
                          <FormField
                            id={`continue-item-${index}`}
                            label={`Link to ${parentOrderDetail.order_number} Item (Optional)`}
                          >
                            <Select
                              id={`continue-item-${index}`}
                              value={item.original_item || ""}
                              onChange={(e) => {
                                const pid = e.target.value || null;
                                const pObj = parentOrderDetail.items.find((p) => p.id === pid);
                                const pAvail = pObj?.available_surplus_quantity ?? 0;
                                updateItem(item.localId, (prev) => {
                                  if (!pObj) {
                                    return {
                                      ...prev,
                                      original_item: null,
                                      allocate_from_surplus_quantity: 0,
                                      use_remaining_surplus: false,
                                    };
                                  }
                                  const autoUse = Math.min(prev.ordered_quantity, pAvail);
                                  return {
                                    ...prev,
                                    original_item: pObj.id,
                                    item_name: pObj.item_name,
                                    category: pObj.category,
                                    card_orientation: pObj.card_orientation || "vertical",
                                    card_printing: pObj.card_printing || "double_sided",
                                    card_type_option: pObj.card_type_option,
                                    card_type_custom_name: pObj.card_type_custom_name || "",
                                    lanyard_size_option: pObj.lanyard_size_option,
                                    lanyard_design_requirements:
                                      pObj.lanyard_design_requirements || "",
                                    lanyard_printing_specs: pObj.lanyard_printing_specs || "",
                                    holder_requirement: pObj.holder_requirement || "not_selected",
                                    holder_option: pObj.holder_option,
                                    hook_requirement: pObj.hook_requirement || "not_required",
                                    hook_option: pObj.hook_option,
                                    attachment_party: pObj.attachment_party || "not_applicable",
                                    allocate_from_surplus_quantity: autoUse,
                                    use_remaining_surplus: autoUse > 0,
                                  };
                                });
                              }}
                            >
                              <option value="">— No Item Link —</option>
                              {parentOrderDetail.items.map((pItem) => (
                                <option key={pItem.id} value={pItem.id}>
                                  {pItem.item_name} ({pItem.category_label}) &middot;{" "}
                                  {pItem.available_surplus_quantity ?? 0} left in office
                                </option>
                              ))}
                            </Select>
                          </FormField>

                          {linkedParentItem ? (
                            <FormField
                              id={`carry-qty-${index}`}
                              label={`Use Remaining Stock (Max ${maxUsable.toLocaleString("en-IN")})`}
                            >
                              <Input
                                id={`carry-qty-${index}`}
                                type="number"
                                min={0}
                                max={maxUsable}
                                value={carriedQty}
                                onChange={(e) => {
                                  const parsed = parseInt(e.target.value, 10);
                                  const clamped = Number.isNaN(parsed)
                                    ? 0
                                    : Math.min(maxUsable, Math.max(0, parsed));
                                  updateItem(item.localId, (prev) => ({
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
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border border-blue-100 bg-white px-3 py-2 text-slate-700 tabular-nums">
                            <span>
                              Need: <strong className="text-slate-900">{item.ordered_quantity}</strong>
                            </span>
                            <span>
                              From {parentOrderDetail.order_number}:{" "}
                              <strong className="text-amber-700">&minus;{carriedQty}</strong>
                            </span>
                            <span>
                              More to Build:{" "}
                              <strong className="text-blue-700">{netToProduce}</strong>
                            </span>
                            {!isCard ? (
                              <>
                                <span>
                                  Batch Plan ({batchCap}/batch):{" "}
                                  <strong className="text-slate-900">
                                    {minPrintQty} pcs ({minBatches}{" "}
                                    {minBatches === 1 ? "batch" : "batches"})
                                  </strong>
                                </span>
                                <span>
                                  Total Stock:{" "}
                                  <strong className="text-slate-900">{totalAfterPrint}</strong>
                                </span>
                                <span>
                                  Est. Leftover After Order:{" "}
                                  <strong className="text-emerald-700">
                                    {estRemainingAfterOrder}
                                  </strong>
                                </span>
                              </>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    );
                  })() : null}

                  {/* Item Name and Quantity Row */}
                  <div className="grid gap-4 sm:grid-cols-3">
                    <FormField
                      id={`item-name-${index}`}
                      label="Item Name / Group Label"
                      required
                      className="sm:col-span-2"
                    >
                      <Input
                        id={`item-name-${index}`}
                        value={item.item_name}
                        onChange={(e) =>
                          updateItem(item.localId, (prev) => ({
                            ...prev,
                            item_name: e.target.value,
                          }))
                        }
                        placeholder={
                          isCard
                            ? "e.g. Student ID Cards, Staff ID Cards"
                            : "e.g. Student Lanyards, Faculty Lanyards"
                        }
                      />
                    </FormField>

                    <FormField
                      id={`item-qty-${index}`}
                      label="Ordered Quantity"
                      required
                    >
                      <Input
                        id={`item-qty-${index}`}
                        type="number"
                        min={1}
                        value={Number.isFinite(item.ordered_quantity) ? item.ordered_quantity : 0}
                        onChange={(e) => {
                          const parsed = parseInt(e.target.value, 10);
                          const nextQty = Number.isNaN(parsed) ? 0 : Math.max(0, parsed);
                          const parentItemObj = parentOrderDetail?.items.find(
                            (p) => p.id === item.original_item,
                          );
                          const otherUsed = items.reduce(
                            (sum, other) =>
                              other.localId !== item.localId &&
                              other.original_item === item.original_item
                                ? sum + (other.allocate_from_surplus_quantity || 0)
                                : sum,
                            0,
                          );
                          const maxAvail = parentItemObj
                            ? Math.max(0, (parentItemObj.available_surplus_quantity ?? 0) - otherUsed)
                            : 0;
                          updateItem(item.localId, (prev) => ({
                            ...prev,
                            ordered_quantity: nextQty,
                            allocate_from_surplus_quantity: prev.use_remaining_surplus
                              ? Math.min(maxAvail, nextQty)
                              : Math.min(prev.allocate_from_surplus_quantity || 0, nextQty),
                          }));
                        }}
                      />
                    </FormField>
                  </div>

                  {/* Specifications: ID Card vs Lanyard */}
                  {isCard ? (
                    <div className="space-y-4">
                      <div className="grid gap-4 rounded-[8px] border border-slate-200 bg-slate-50/70 p-3.5 sm:grid-cols-2 lg:grid-cols-4">
                        <FormField
                          id={`card-orientation-${index}`}
                          label="Card Orientation"
                          required
                        >
                          <Select
                            id={`card-orientation-${index}`}
                            value={item.card_orientation || "vertical"}
                            onChange={(e) =>
                              updateItem(item.localId, (prev) => ({
                                ...prev,
                                card_orientation: e.target.value as CardOrientation,
                              }))
                            }
                          >
                            <option value="vertical">Vertical</option>
                            <option value="horizontal">Horizontal</option>
                          </Select>
                        </FormField>

                        <FormField
                          id={`card-printing-${index}`}
                          label="Printing Sides"
                          required
                        >
                          <Select
                            id={`card-printing-${index}`}
                            value={item.card_printing || "double_sided"}
                            onChange={(e) =>
                              updateItem(item.localId, (prev) => ({
                                ...prev,
                                card_printing: e.target.value as CardPrintingSide,
                              }))
                            }
                          >
                            <option value="double_sided">Double-Sided</option>
                            <option value="single_sided">Single-Sided</option>
                          </Select>
                        </FormField>

                        <FormField
                          id={`card-type-${index}`}
                          label="Card Type (Optional)"
                        >
                          <div className="space-y-1">
                            <Select
                              id={`card-type-${index}`}
                              value={item.card_type_option || ""}
                              onChange={(e) =>
                                updateItem(item.localId, (prev) => ({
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
                            <button
                              type="button"
                              onClick={() => openQuickAddCatalog("card_type", item.localId)}
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:underline"
                            >
                              <Plus className="h-3 w-3" />
                              Add custom card type
                            </button>
                          </div>
                        </FormField>

                        <FormField
                          id={`card-custom-type-${index}`}
                          label="Custom Finish (Optional)"
                        >
                          <Input
                            id={`card-custom-type-${index}`}
                            value={item.card_type_custom_name || ""}
                            onChange={(e) =>
                              updateItem(item.localId, (prev) => ({
                                ...prev,
                                card_type_custom_name: e.target.value,
                              }))
                            }
                            placeholder="Glossy, Matte, etc."
                          />
                        </FormField>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <div className="grid gap-4 rounded-[8px] border border-slate-200 bg-slate-50/70 p-3.5 sm:grid-cols-3">
                        <FormField
                          id={`lanyard-size-${index}`}
                          label="Lanyard Size (Catalog)"
                          required
                        >
                          <div className="space-y-1">
                            <Select
                              id={`lanyard-size-${index}`}
                              value={item.lanyard_size_option || ""}
                              onChange={(e) =>
                                updateItem(item.localId, (prev) => ({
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
                            <button
                              type="button"
                              onClick={() => openQuickAddCatalog("lanyard_size", item.localId)}
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:underline"
                            >
                              <Plus className="h-3 w-3" />
                              Add custom size
                            </button>
                          </div>
                        </FormField>

                        <FormField
                          id={`lanyard-design-${index}`}
                          label="Design Requirements (Optional)"
                        >
                          <Input
                            id={`lanyard-design-${index}`}
                            value={item.lanyard_design_requirements || ""}
                            onChange={(e) =>
                              updateItem(item.localId, (prev) => ({
                                ...prev,
                                lanyard_design_requirements: e.target.value,
                              }))
                            }
                            placeholder="Ribbon color, text repeat..."
                          />
                        </FormField>

                        <FormField
                          id={`lanyard-printing-${index}`}
                          label="Printing Specifications (Optional)"
                        >
                          <Input
                            id={`lanyard-printing-${index}`}
                            value={item.lanyard_printing_specs || ""}
                            onChange={(e) =>
                              updateItem(item.localId, (prev) => ({
                                ...prev,
                                lanyard_printing_specs: e.target.value,
                              }))
                            }
                            placeholder="Sublimation, single/both sides..."
                          />
                        </FormField>
                      </div>
                    </div>
                  )}

                  {/* Fittings, Holders, Hooks & Additional Accessories (Shared + Category-Aware) */}
                  {(() => {
                    const eligibleAccessories = (catalog?.accessories || []).filter(
                      (acc) =>
                        acc.applicable_to === "both" ||
                        acc.applicable_to === (isCard ? "id_card" : "lanyard"),
                    );
                    const selectedAccessoryIds = item.accessory_ids || [];

                    return (
                      <div className="space-y-4">
                        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                          <FormField id={`holder-req-${index}`} label="Holder Decision">
                            <Select
                              id={`holder-req-${index}`}
                              value={item.holder_requirement || "not_selected"}
                              onChange={(e) => {
                                const req = e.target.value as AccessoryRequirement;
                                updateItem(item.localId, (prev) => ({
                                  ...prev,
                                  holder_requirement: req,
                                  holder_option:
                                    req === "required"
                                      ? prev.holder_option || catalog?.holders?.[0]?.id || null
                                      : null,
                                }));
                              }}
                            >
                              <option value="not_selected">Not Selected</option>
                              <option value="not_required">No Holder Required</option>
                              <option value="required">Holder Required</option>
                              <option value="attach_later">To Be Attached Later</option>
                            </Select>
                          </FormField>

                          {item.holder_requirement === "required" ? (
                            <FormField id={`holder-opt-${index}`} label="Holder Type">
                              <div className="space-y-1">
                                <Select
                                  id={`holder-opt-${index}`}
                                  value={item.holder_option || ""}
                                  onChange={(e) =>
                                    updateItem(item.localId, (prev) => ({
                                      ...prev,
                                      holder_option: e.target.value || null,
                                    }))
                                  }
                                >
                                  <option value="">— Select Holder —</option>
                                  {(catalog?.holders || []).map((h) => (
                                    <option key={h.id} value={h.id}>
                                      {h.name}
                                    </option>
                                  ))}
                                </Select>
                                <button
                                  type="button"
                                  onClick={() => openQuickAddCatalog("holder", item.localId)}
                                  className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:underline"
                                >
                                  <Plus className="h-3 w-3" />
                                  Add custom holder
                                </button>
                              </div>
                            </FormField>
                          ) : null}

                          {!isCard ? (
                            <>
                              <FormField id={`hook-req-${index}`} label="Hook Decision">
                                <Select
                                  id={`hook-req-${index}`}
                                  value={item.hook_requirement || "not_selected"}
                                  onChange={(e) => {
                                    const req = e.target.value as AccessoryRequirement;
                                    updateItem(item.localId, (prev) => ({
                                      ...prev,
                                      hook_requirement: req,
                                      hook_option:
                                        req === "required"
                                          ? prev.hook_option || catalog?.hooks?.[0]?.id || null
                                          : null,
                                    }));
                                  }}
                                >
                                  <option value="not_selected">Not Selected</option>
                                  <option value="not_required">No Hook Required</option>
                                  <option value="required">Hook Required</option>
                                  <option value="attach_later">To Be Attached Later</option>
                                </Select>
                              </FormField>

                              {item.hook_requirement === "required" ? (
                                <FormField id={`hook-opt-${index}`} label="Hook Type">
                                  <div className="space-y-1">
                                    <Select
                                      id={`hook-opt-${index}`}
                                      value={item.hook_option || ""}
                                      onChange={(e) =>
                                        updateItem(item.localId, (prev) => ({
                                          ...prev,
                                          hook_option: e.target.value || null,
                                        }))
                                      }
                                    >
                                      <option value="">— Select Hook —</option>
                                      {(catalog?.hooks || []).map((hk) => (
                                        <option key={hk.id} value={hk.id}>
                                          {hk.name}
                                        </option>
                                      ))}
                                    </Select>
                                    <button
                                      type="button"
                                      onClick={() => openQuickAddCatalog("hook", item.localId)}
                                      className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:underline"
                                    >
                                      <Plus className="h-3 w-3" />
                                      Add custom hook
                                    </button>
                                  </div>
                                </FormField>
                              ) : null}

                              <FormField id={`attachment-party-${index}`} label="Attachment Responsibility">
                                <Select
                                  id={`attachment-party-${index}`}
                                  value={item.attachment_party || "not_decided"}
                                  onChange={(e) =>
                                    updateItem(item.localId, (prev) => ({
                                      ...prev,
                                      attachment_party: e.target.value as AttachmentParty,
                                    }))
                                  }
                                >
                                  <option value="completed_by_adarsh">
                                    Attachment Completed by Adarsh
                                  </option>
                                  <option value="completed_by_client">
                                    Attachment Completed by Client
                                  </option>
                                  <option value="not_decided">Pending Decision</option>
                                  <option value="not_applicable">Not Applicable</option>
                                </Select>
                              </FormField>
                            </>
                          ) : null}
                        </div>

                        {/* Additional Accessories (Multi-Select Chips from Catalog) */}
                        <div className="rounded-lg border border-slate-200/80 bg-slate-50/50 p-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-700">
                              Additional Accessories (Optional — carries automatically to Labour Materials)
                            </span>
                            <button
                              type="button"
                              onClick={() => openQuickAddCatalog("accessory", item.localId)}
                              className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline"
                            >
                              <Plus className="h-3 w-3" />
                              Add Accessory
                            </button>
                          </div>
                          {eligibleAccessories.length > 0 ? (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {eligibleAccessories.map((acc) => {
                                const selected = selectedAccessoryIds.includes(acc.id);
                                return (
                                  <button
                                    key={acc.id}
                                    type="button"
                                    onClick={() =>
                                      updateItem(item.localId, (prev) => {
                                        const cur = prev.accessory_ids || [];
                                        return {
                                          ...prev,
                                          accessory_ids: cur.includes(acc.id)
                                            ? cur.filter((id) => id !== acc.id)
                                            : [...cur, acc.id],
                                        };
                                      })
                                    }
                                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition ${
                                      selected
                                        ? "border-blue-500 bg-blue-50 text-blue-800"
                                        : "border-slate-200 bg-white text-slate-700 hover:border-slate-300"
                                    }`}
                                  >
                                    {selected ? <CheckCircle2 className="h-3.5 w-3.5 text-blue-600" /> : null}
                                    <span>{acc.name}</span>
                                  </button>
                                );
                              })}
                            </div>
                          ) : (
                            <p className="mt-1 text-xs text-slate-400">
                              No accessories configured yet — click &ldquo;Add Accessory&rdquo; to create one.
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })()}
                </CardContent>
              </Card>
            );
          })}
        </div>

        {/* BOTTOM ACTION BAR */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-white px-5 py-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
          <div className="text-[13.5px] text-slate-600 tabular-nums">
            {resolvedExistingClient ? (
              <span>Order for <strong className="text-slate-900">{resolvedExistingClient.name}</strong></span>
            ) : clientSearchText.trim() ? (
              <span>New client <strong className="text-slate-900">&ldquo;{clientSearchText.trim()}&rdquo;</strong></span>
            ) : (
              <span>Enter client name above</span>
            )}
            <span className="mx-2 text-slate-300">&middot;</span>
            <span className="font-semibold text-slate-900">{items.length} item(s)</span>
            <span className="mx-2 text-slate-300">&middot;</span>
            <span className="font-semibold text-blue-600">{totalUnits.toLocaleString("en-IN")} units</span>
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => navigate("/orders")}
              disabled={createOrderMutation.isPending}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={createOrderMutation.isPending}
              data-testid="submit-create-order-btn"
            >
              <Save className="h-4 w-4" />
              {createOrderMutation.isPending ? "Saving..." : "Save Order"}
            </Button>
          </div>
        </div>
      </form>

      {/* Quick Add Custom Catalog Option Drawer */}
      <Drawer
        open={Boolean(catalogModal)}
        onOpenChange={(open) => {
          if (!open) setCatalogModal(null);
        }}
        title={catalogModal ? `Add ${catalogModal.categoryLabel}` : "Add Catalog Option"}
        description="Creates a reusable specification option available for Orders and Labour Raw Materials."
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
            <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-700">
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
              label="Pieces Per Printing Batch"
              hint="Used by the Lanyard Batch Calculator (e.g. 30 for 16 mm, 25 for 20 mm)."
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

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
            <Button type="button" variant="outline" onClick={() => setCatalogModal(null)}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={createCatalogOptionMutation.isPending || !newOptionName.trim()}
            >
              {createCatalogOptionMutation.isPending ? "Saving..." : "Save Option"}
            </Button>
          </div>
        </form>
      </Drawer>
    </div>
  );
}
