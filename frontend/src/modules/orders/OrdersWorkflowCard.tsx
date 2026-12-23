import * as React from "react";
import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  CreditCard,
  Eye,
  FilePlus2,
  FileSpreadsheet,
  Filter,
  HardHat,
  PackageCheck,
  Pencil,
  Tag,
  Trash2,
  UserCheck,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useUiShellStore } from "@/hooks/useToastStore";
import { ApiClientError } from "@/services/apiClient";
import { orderService, type OrderSortKey } from "@/services/orderService";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { SearchInput } from "@/components/ui/input";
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
import { ConfirmDeleteDialog } from "@/components/shared/ConfirmDeleteDialog";
import { cn } from "@/lib/utils";
import { CreateOrderDrawer } from "@/modules/orders/CreateOrderDrawer";
import { OrderDetailDrawer } from "@/modules/orders/OrderDetailDrawer";
import { OrderDispatchDrawer } from "@/modules/orders/OrderDispatchDrawer";
import { OrderStageDropdown, getItemStageMeta } from "@/modules/orders/OrderStageDropdown";
import { SendToLabourDrawer } from "@/modules/orders/SendToLabourDrawer";
import type { OrderAudience, OrderListItem, OrderListSummaryItem } from "@/types/orders";

function getAudienceBadgeStyle(audience?: OrderAudience): { label: string; badgeClass: string } {
  if (audience === "staff") {
    return {
      label: "Staff",
      badgeClass: "border-amber-700 bg-amber-600 text-white",
    };
  }
  if (audience === "other") {
    return {
      label: "Others",
      badgeClass: "border-slate-700 bg-slate-600 text-white",
    };
  }
  return {
    label: "Students",
    badgeClass: "border-sky-700 bg-sky-600 text-white",
  };
}

const OFFICE_ELIGIBLE_STAGES = new Set([
  "ready_to_dispatch",
  "partial_dispatch",
  "completed",
]);

export function getItemOfficeInfo(
  order: OrderListItem,
  item: OrderListSummaryItem,
): { eligible: boolean; left: number } {
  const stageMeta = getItemStageMeta(order, item);
  const eligible =
    OFFICE_ELIGIBLE_STAGES.has(stageMeta.stageKey) ||
    Boolean(item.production_job?.is_ready_for_dispatch);
  const left = Math.max(
    0,
    item.ordered_quantity - item.dispatched_quantity - (item.nil_quantity ?? 0),
  );
  return { eligible, left };
}

export function getOrderOfficeRemaining(order: OrderListItem): {
  eligible: boolean;
  total: number;
  idCards: number;
  lanyards: number;
} {
  const items = order.items_summary || [];
  if (items.length === 0) {
    if (!order.stage_key || !OFFICE_ELIGIBLE_STAGES.has(order.stage_key)) {
      return { eligible: false, total: 0, idCards: 0, lanyards: 0 };
    }
    const total = Math.max(
      0,
      order.total_ordered_quantity -
        order.total_dispatched_quantity -
        (order.total_nil_quantity ?? 0),
    );
    return { eligible: true, total, idCards: 0, lanyards: 0 };
  }

  let eligible = false;
  let idCards = 0;
  let lanyards = 0;
  let total = 0;
  for (const item of items) {
    const info = getItemOfficeInfo(order, item);
    if (!info.eligible) continue;
    eligible = true;
    total += info.left;
    if (item.category === "id_card") {
      idCards += info.left;
    } else if (item.category === "lanyard") {
      lanyards += info.left;
    }
  }
  return { eligible, total, idCards, lanyards };
}

function hasOrderActiveLabour(order: OrderListItem): number {
  const items = order.items_summary || [];
  let rank = 0;
  for (const item of items) {
    if (item.category !== "lanyard" || !item.production_job) continue;
    if (
      item.production_job.printing_status === "completed" &&
      !item.production_job.is_production_completed &&
      item.production_job.making_location === "by_labour"
    ) {
      return 2;
    }
    if (item.production_job.making_location === "by_labour") {
      rank = 1;
    }
  }
  return rank;
}

function hasOrderDispatchReady(order: OrderListItem): number {
  if (order.status === "cancelled" || order.status === "draft") return 0;
  const items = order.items_summary || [];
  for (const item of items) {
    const info = getItemOfficeInfo(order, item);
    if (info.eligible && info.left > 0) return 1;
  }
  return 0;
}

function getOrderNumericId(orderNumber: string): number {
  const parsed = Number.parseInt(orderNumber.replace(/\D+/g, ""), 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

function isOrderUndispatched(order: OrderListItem): boolean {
  return (
    order.status !== "completed" &&
    order.status !== "cancelled" &&
    order.stage_key !== "completed" &&
    order.stage_key !== "cancelled"
  );
}

interface OrderRemarksCellProps {
  order: OrderListItem;
  canEdit: boolean;
  onSaved: () => void;
}

function OrderRemarksCell({ order, canEdit, onSaved }: OrderRemarksCellProps): React.ReactElement {
  const addToast = useUiShellStore((s) => s.addToast);
  const [isEditing, setIsEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(order.notes || "");
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);
  const cancelledByEscRef = React.useRef(false);
  const saveSubmittedRef = React.useRef(false);

  React.useEffect(() => {
    if (!isEditing) {
      setDraft(order.notes || "");
      saveSubmittedRef.current = false;
    }
  }, [order.notes, isEditing]);

  React.useEffect(() => {
    if (isEditing && textareaRef.current) {
      cancelledByEscRef.current = false;
      saveSubmittedRef.current = false;
      textareaRef.current.focus();
      const len = textareaRef.current.value.length;
      textareaRef.current.setSelectionRange(len, len);
    }
  }, [isEditing]);

  const saveMutation = useMutation({
    mutationFn: (nextNotes: string) =>
      orderService.updateOrder(order.id, { notes: nextNotes }),
    onSuccess: () => {
      setIsEditing(false);
      onSaved();
      addToast({
        title: "Remarks Saved",
        description: `Updated remarks for ${order.order_number}.`,
        variant: "success",
      });
    },
    onError: (err) => {
      saveSubmittedRef.current = false;
      addToast({
        title: "Could Not Save Remarks",
        description: err instanceof ApiClientError ? err.message : "Failed to save remarks.",
        variant: "error",
      });
    },
  });

  const handleSave = () => {
    if (saveMutation.isPending || saveSubmittedRef.current) {
      return;
    }
    const cleaned = draft.trim();
    if (cleaned === (order.notes || "").trim()) {
      setIsEditing(false);
      return;
    }
    saveSubmittedRef.current = true;
    saveMutation.mutate(cleaned);
  };

  const editable = canEdit && order.status !== "cancelled";

  if (isEditing && editable) {
    return (
      <div
        className="min-w-[7rem] max-w-[12rem] xl:max-w-[14rem]"
        onClick={(e) => e.stopPropagation()}
      >
        <textarea
          ref={textareaRef}
          rows={2}
          value={draft}
          disabled={saveMutation.isPending}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            if (cancelledByEscRef.current) {
              cancelledByEscRef.current = false;
              return;
            }
            handleSave();
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              handleSave();
            } else if (e.key === "Escape") {
              e.preventDefault();
              cancelledByEscRef.current = true;
              setDraft(order.notes || "");
              setIsEditing(false);
            }
          }}
          placeholder="Press Enter to save..."
          title="Press Enter to save, Esc to cancel"
          aria-label={`Remarks for ${order.order_number}`}
          data-testid={`remarks-input-${order.order_number}`}
          className="w-full resize-none rounded-[4px] border border-blue-500 bg-white px-2 py-1 text-xs leading-snug text-slate-900 shadow-2xs focus:outline-none focus:ring-2 focus:ring-blue-500/30"
        />
      </div>
    );
  }

  const trimmedNotes = (order.notes || "").trim();

  if (!editable) {
    return (
      <div className="min-w-[4.5rem] max-w-[8.5rem] xl:max-w-[9.5rem] 2xl:max-w-[13rem] whitespace-normal break-words text-xs leading-snug text-slate-600">
        {trimmedNotes || <span className="text-slate-300">—</span>}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        setDraft(order.notes || "");
        setIsEditing(true);
      }}
      data-testid={`remarks-btn-${order.order_number}`}
      title={trimmedNotes ? `${trimmedNotes} (click to edit)` : "Click to add remarks"}
      className={cn(
        "group flex w-full min-w-[4.5rem] max-w-[8.5rem] xl:max-w-[9.5rem] 2xl:max-w-[13rem] items-start justify-between gap-1 rounded-[4px] border border-transparent px-1 py-1 text-left text-xs leading-snug transition-colors hover:border-slate-300/80 hover:bg-white/85 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600",
        trimmedNotes ? "font-medium text-slate-900" : "text-slate-600",
      )}
    >
      <span className="min-w-0 flex-1 whitespace-normal break-words">
        {trimmedNotes || "Add remark..."}
      </span>
      <Pencil className="mt-0.5 h-3 w-3 shrink-0 text-slate-500 opacity-75 transition-opacity group-hover:text-blue-700 group-hover:opacity-100" />
    </button>
  );
}

export type OrderScopeFilter = "all" | "active" | "completed";
export type ItemCategoryFilter = "all" | "id_card" | "lanyard";

export interface OrdersWorkflowCardProps {
  title?: string;
  orders: OrderListItem[];
  totalCount?: number;
  scopeTotals?: {
    all: number;
    active: number;
    completed: number;
  };
  isLoading: boolean;
  isFetching?: boolean;
  isError: boolean;
  errorMessage?: string;
  onRetry: () => void;
  showClientColumn?: boolean;
  showInOfficeSummary?: boolean;
  preselectedClientId?: string | null;
  searchValue?: string;
  onSearchChange?: (value: string) => void;
  onClearSearch?: () => void;
  defaultScope?: OrderScopeFilter;
  orderScope?: OrderScopeFilter;
  onOrderScopeChange?: (scope: OrderScopeFilter) => void;
  stageFilter?: string;
  onStageFilterChange?: (value: string) => void;
  audienceFilter?: OrderAudience | "all";
  onAudienceFilterChange?: (value: OrderAudience | "all") => void;
  itemCategoryFilter?: ItemCategoryFilter;
  onItemCategoryFilterChange?: (value: ItemCategoryFilter) => void;
  onlyInOfficeRemaining?: boolean;
  onOnlyInOfficeRemainingChange?: (next: boolean) => void;
  sortBy?: OrderSortKey;
  onSortChange?: (next: OrderSortKey) => void;
  onFilteredMetaChange?: (meta: { filteredCount: number; hasActiveFilters: boolean }) => void;
  tableFooter?: React.ReactNode;
  testId?: string;
}

export function OrdersWorkflowCard({
  title,
  orders,
  totalCount,
  scopeTotals,
  isLoading,
  isFetching = false,
  isError,
  errorMessage = "Unable to load orders.",
  onRetry,
  showClientColumn = true,
  showInOfficeSummary = false,
  preselectedClientId = null,
  searchValue,
  onSearchChange,
  onClearSearch,
  defaultScope = "all",
  orderScope,
  onOrderScopeChange,
  stageFilter,
  onStageFilterChange,
  audienceFilter,
  onAudienceFilterChange,
  itemCategoryFilter,
  onItemCategoryFilterChange,
  onlyInOfficeRemaining,
  onOnlyInOfficeRemainingChange,
  sortBy,
  onSortChange,
  onFilteredMetaChange,
  tableFooter,
  testId = "orders-dashboard-panel",
}: OrdersWorkflowCardProps): React.ReactElement {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const addToast = useUiShellStore((s) => s.addToast);
  const canViewOrders = hasPermission("orders.view");
  const canManageOrders = hasPermission("orders.manage");
  const canManageProduction = hasPermission("production.manage");

  const [internalSearch, setInternalSearch] = React.useState("");
  const [internalScope, setInternalScope] = React.useState<OrderScopeFilter>(defaultScope);
  const [internalStageFilter, setInternalStageFilter] = React.useState("all");
  const [internalAudienceFilter, setInternalAudienceFilter] = React.useState<OrderAudience | "all">("all");
  const [internalItemCategoryFilter, setInternalItemCategoryFilter] =
    React.useState<ItemCategoryFilter>("all");
  const [internalOnlyInOffice, setInternalOnlyInOffice] = React.useState(false);
  const [internalSortBy, setInternalSortBy] = React.useState<OrderSortKey>("order_desc");
  const [isScopeMenuOpen, setIsScopeMenuOpen] = React.useState(false);
  const scopeMenuRef = React.useRef<HTMLDivElement>(null);

  const [isNewOrderOpen, setIsNewOrderOpen] = React.useState(false);
  const [detailTargetOrder, setDetailTargetOrder] = React.useState<{
    id: string;
    order_number: string;
  } | null>(null);
  const [dispatchTargetOrder, setDispatchTargetOrder] = React.useState<{
    id: string;
    order_number: string;
  } | null>(null);
  const [sendLabourTargetOrder, setSendLabourTargetOrder] = React.useState<{
    id: string;
    order_number: string;
  } | null>(null);
  const [deleteTargetOrder, setDeleteTargetOrder] = React.useState<OrderListItem | null>(null);
  const [deleteTargetItem, setDeleteTargetItem] = React.useState<{
    order: OrderListItem;
    item: OrderListSummaryItem;
    isLastItem: boolean;
  } | null>(null);
  const [deleteError, setDeleteError] = React.useState<string | null>(null);

  const invalidateOrderQueries = React.useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["orders"] });
    void queryClient.invalidateQueries({ queryKey: ["clients"] });
    void queryClient.invalidateQueries({ queryKey: ["production"] });
    void queryClient.invalidateQueries({ queryKey: ["labourers"] });
    void queryClient.invalidateQueries({ queryKey: ["labour"] });
  }, [queryClient]);

  const deleteOrderMutation = useMutation({
    mutationFn: (orderId: string) => orderService.deleteOrder(orderId),
    onSuccess: (_res, _orderId) => {
      const removed = deleteTargetOrder;
      setDeleteTargetOrder(null);
      setDeleteError(null);
      invalidateOrderQueries();
      addToast({
        title: "Order Deleted",
        description: removed
          ? `${removed.order_number} (${removed.client_name}) has been deleted.`
          : "Order has been deleted.",
        variant: "success",
      });
    },
    onError: (err) => {
      setDeleteError(err instanceof ApiClientError ? err.message : "Could not delete order.");
    },
  });

  const deleteItemMutation = useMutation({
    mutationFn: (itemId: string) => orderService.deleteOrderItem(itemId),
    onSuccess: (res) => {
      const target = deleteTargetItem;
      setDeleteTargetItem(null);
      setDeleteError(null);
      invalidateOrderQueries();
      addToast({
        title: res.deleted_order ? "Order & Last Item Deleted" : "Order Item Deleted",
        description: target
          ? res.deleted_order
            ? `Removed '${target.item.item_name}' and empty order ${target.order.order_number}.`
            : `Removed '${target.item.item_name}' from ${target.order.order_number}.`
          : "Order item removed.",
        variant: "success",
      });
    },
    onError: (err) => {
      setDeleteError(err instanceof ApiClientError ? err.message : "Could not delete order item.");
    },
  });

  const effectiveSearch = searchValue !== undefined ? searchValue : internalSearch;
  const effectiveScope = orderScope !== undefined ? orderScope : internalScope;
  const effectiveStageFilter = stageFilter !== undefined ? stageFilter : internalStageFilter;
  const effectiveAudienceFilter: OrderAudience | "all" =
    audienceFilter !== undefined ? audienceFilter : internalAudienceFilter;
  const effectiveItemCategoryFilter: ItemCategoryFilter =
    itemCategoryFilter !== undefined ? itemCategoryFilter : internalItemCategoryFilter;
  const effectiveOnlyInOffice =
    onlyInOfficeRemaining !== undefined ? onlyInOfficeRemaining : internalOnlyInOffice;
  const effectiveSortBy: OrderSortKey = sortBy !== undefined ? sortBy : internalSortBy;

  React.useEffect(() => {
    if (!isScopeMenuOpen) return;
    const onDocDown = (event: MouseEvent) => {
      if (scopeMenuRef.current && !scopeMenuRef.current.contains(event.target as Node)) {
        setIsScopeMenuOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsScopeMenuOpen(false);
    };
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [isScopeMenuOpen]);

  const setScopeValue = (scope: OrderScopeFilter) => {
    if (onOrderScopeChange) {
      onOrderScopeChange(scope);
    } else {
      setInternalScope(scope);
    }
  };

  const setSearch = (value: string) => {
    if (onSearchChange) {
      onSearchChange(value);
    } else {
      setInternalSearch(value);
    }
  };

  const setStageFilterValue = (value: string) => {
    if (onStageFilterChange) {
      onStageFilterChange(value);
    } else {
      setInternalStageFilter(value);
    }
  };

  const setAudienceFilterValue = (value: OrderAudience | "all") => {
    if (onAudienceFilterChange) {
      onAudienceFilterChange(value);
    } else {
      setInternalAudienceFilter(value);
    }
  };

  const cycleItemCategoryFilter = () => {
    const next: ItemCategoryFilter =
      effectiveItemCategoryFilter === "all"
        ? "id_card"
        : effectiveItemCategoryFilter === "id_card"
          ? "lanyard"
          : "all";
    if (onItemCategoryFilterChange) {
      onItemCategoryFilterChange(next);
    } else {
      setInternalItemCategoryFilter(next);
    }
  };

  const toggleOnlyInOffice = () => {
    const next = !effectiveOnlyInOffice;
    if (onOnlyInOfficeRemainingChange) {
      onOnlyInOfficeRemainingChange(next);
    } else {
      setInternalOnlyInOffice(next);
    }
  };

  const handleColumnSortToggle = (descKey: OrderSortKey, ascKey: OrderSortKey) => {
    const next: OrderSortKey = effectiveSortBy === descKey ? ascKey : descKey;
    if (onSortChange) {
      onSortChange(next);
    } else {
      setInternalSortBy(next);
    }
  };

  const handleClearSearch = () => {
    setSearch("");
    onClearSearch?.();
  };

  const handleResetFilters = () => {
    setSearch("");
    onClearSearch?.();
    setScopeValue(defaultScope);
    setStageFilterValue("all");
    setAudienceFilterValue("all");
    if (onItemCategoryFilterChange) {
      onItemCategoryFilterChange("all");
    } else {
      setInternalItemCategoryFilter("all");
    }
    if (onOnlyInOfficeRemainingChange) {
      onOnlyInOfficeRemainingChange(false);
    } else {
      setInternalOnlyInOffice(false);
    }
  };

  const hasActiveFilters =
    effectiveScope !== defaultScope ||
    effectiveSearch.trim().length > 0 ||
    effectiveStageFilter !== "all" ||
    effectiveAudienceFilter !== "all" ||
    effectiveItemCategoryFilter !== "all" ||
    effectiveOnlyInOffice;

  const scopeCounts = React.useMemo(() => {
    let active = 0;
    let completed = 0;
    for (const order of orders) {
      const isDone = order.status === "completed" || order.stage_key === "completed";
      if (isDone) completed += 1;
      else if (order.status !== "cancelled") active += 1;
    }
    return {
      all: scopeTotals?.all ?? totalCount ?? orders.length,
      active: scopeTotals?.active ?? active,
      completed: scopeTotals?.completed ?? completed,
    };
  }, [orders, scopeTotals, totalCount]);

  const officeTotals = React.useMemo(() => {
    return orders.reduce(
      (acc, order) => {
        const office = getOrderOfficeRemaining(order);
        if (!office.eligible) return acc;
        return {
          total: acc.total + office.total,
          idCards: acc.idCards + office.idCards,
          lanyards: acc.lanyards + office.lanyards,
        };
      },
      { total: 0, idCards: 0, lanyards: 0 },
    );
  }, [orders]);

  const filteredOrders = React.useMemo(() => {
    const query = effectiveSearch.trim().toLowerCase();
    const list = orders.filter((order) => {
      const isCompletedOrder = order.status === "completed" || order.stage_key === "completed";
      if (effectiveScope === "active") {
        if (isCompletedOrder || order.status === "cancelled") return false;
      } else if (effectiveScope === "completed") {
        if (!isCompletedOrder) return false;
      }
      if (effectiveOnlyInOffice) {
        const office = getOrderOfficeRemaining(order);
        if (!office.eligible || office.total <= 0) return false;
      }
      if (effectiveAudienceFilter !== "all") {
        if ((order.audience_type || "student") !== effectiveAudienceFilter) return false;
      }
      if (effectiveItemCategoryFilter !== "all") {
        const hasCat = (order.items_summary || []).some(
          (it) => it.category === effectiveItemCategoryFilter,
        );
        if (!hasCat) return false;
      }
      if (effectiveStageFilter === "active") {
        if (isCompletedOrder || order.status === "cancelled") return false;
      } else if (effectiveStageFilter !== "all") {
        const hasItemStage = (order.items_summary || []).some(
          (it) => getItemStageMeta(order, it).stageKey === effectiveStageFilter,
        );
        if (order.stage_key !== effectiveStageFilter && !hasItemStage) {
          return false;
        }
      }
      if (!query) return true;
      if (order.order_number.toLowerCase().includes(query)) return true;
      if ((order.audience_type_label || "").toLowerCase().includes(query)) return true;
      if ((order.notes || "").toLowerCase().includes(query)) return true;
      if (showClientColumn && order.client_name.toLowerCase().includes(query)) return true;
      return (order.items_summary || []).some((it) => it.item_name.toLowerCase().includes(query));
    });

    const clientLatestUndispatched = new Map<string, { date: string; createdAt: string }>();
    for (const ord of list) {
      if (!isOrderUndispatched(ord)) continue;
      const existing = clientLatestUndispatched.get(ord.client);
      if (
        !existing ||
        ord.order_date > existing.date ||
        (ord.order_date === existing.date && ord.created_at > existing.createdAt)
      ) {
        clientLatestUndispatched.set(ord.client, {
          date: ord.order_date,
          createdAt: ord.created_at,
        });
      }
    }

    return [...list].sort((a, b) => {
      if (effectiveSortBy === "order_asc") {
        const diff = a.order_date.localeCompare(b.order_date);
        return diff !== 0 ? diff : getOrderNumericId(a.order_number) - getOrderNumericId(b.order_number);
      }
      if (effectiveSortBy === "qty_desc") {
        const diff = b.total_ordered_quantity - a.total_ordered_quantity;
        return diff !== 0 ? diff : getOrderNumericId(b.order_number) - getOrderNumericId(a.order_number);
      }
      if (effectiveSortBy === "qty_asc") {
        const diff = a.total_ordered_quantity - b.total_ordered_quantity;
        return diff !== 0 ? diff : getOrderNumericId(b.order_number) - getOrderNumericId(a.order_number);
      }
      if (effectiveSortBy === "labour_assigned") {
        const diff = hasOrderActiveLabour(b) - hasOrderActiveLabour(a);
        return diff !== 0 ? diff : getOrderNumericId(b.order_number) - getOrderNumericId(a.order_number);
      }
      if (effectiveSortBy === "labour_unassigned") {
        const diff = hasOrderActiveLabour(a) - hasOrderActiveLabour(b);
        return diff !== 0 ? diff : getOrderNumericId(b.order_number) - getOrderNumericId(a.order_number);
      }
      if (effectiveSortBy === "dispatch_ready") {
        const diff = hasOrderDispatchReady(b) - hasOrderDispatchReady(a);
        return diff !== 0 ? diff : getOrderNumericId(b.order_number) - getOrderNumericId(a.order_number);
      }
      if (effectiveSortBy === "dispatch_not_ready") {
        const diff = hasOrderDispatchReady(a) - hasOrderDispatchReady(b);
        return diff !== 0 ? diff : getOrderNumericId(b.order_number) - getOrderNumericId(a.order_number);
      }
      if (effectiveOnlyInOffice) {
        return getOrderOfficeRemaining(b).total - getOrderOfficeRemaining(a).total;
      }

      // Default sort: group undispatched orders belonging to the same client consecutively
      const aUndisp = isOrderUndispatched(a) ? 1 : 0;
      const bUndisp = isOrderUndispatched(b) ? 1 : 0;
      const aGroup = aUndisp
        ? (clientLatestUndispatched.get(a.client) ?? { date: a.order_date, createdAt: a.created_at })
        : { date: a.order_date, createdAt: a.created_at };
      const bGroup = bUndisp
        ? (clientLatestUndispatched.get(b.client) ?? { date: b.order_date, createdAt: b.created_at })
        : { date: b.order_date, createdAt: b.created_at };

      const groupDateDiff = bGroup.date.localeCompare(aGroup.date);
      if (groupDateDiff !== 0) return groupDateDiff;
      const groupCreatedDiff = bGroup.createdAt.localeCompare(aGroup.createdAt);
      if (groupCreatedDiff !== 0) return groupCreatedDiff;
      if (bUndisp !== aUndisp) return bUndisp - aUndisp;
      const clientDiff = a.client.localeCompare(b.client);
      if (clientDiff !== 0) return clientDiff;
      const dateDiff = b.order_date.localeCompare(a.order_date);
      if (dateDiff !== 0) return dateDiff;
      const createdDiff = b.created_at.localeCompare(a.created_at);
      if (createdDiff !== 0) return createdDiff;
      return getOrderNumericId(b.order_number) - getOrderNumericId(a.order_number);
    });
  }, [
    orders,
    effectiveSearch,
    effectiveScope,
    effectiveStageFilter,
    effectiveAudienceFilter,
    effectiveItemCategoryFilter,
    effectiveOnlyInOffice,
    effectiveSortBy,
    showClientColumn,
  ]);

  const scopeButtonLabel =
    effectiveScope === "active"
      ? "Active Orders"
      : effectiveScope === "completed"
        ? "Completed Orders"
        : title && title !== "Orders"
          ? title
          : "All Orders";
  const isServerFiltered = Boolean(onOrderScopeChange || onSearchChange);
  const scopeDisplayCount =
    totalCount !== undefined && (isServerFiltered || !hasActiveFilters)
      ? totalCount
      : filteredOrders.length;

  React.useEffect(() => {
    onFilteredMetaChange?.({
      filteredCount: filteredOrders.length,
      hasActiveFilters,
    });
  }, [filteredOrders.length, hasActiveFilters, onFilteredMetaChange]);

  return (
    <>
      <Card
        className="flex flex-col overflow-hidden lg:min-h-0 lg:flex-1"
        data-testid={testId}
      >
        <CardHeader className="shrink-0 px-3 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative shrink-0" ref={scopeMenuRef}>
              <button
                type="button"
                onClick={() => setIsScopeMenuOpen((prev) => !prev)}
                data-testid="orders-scope-btn"
                aria-haspopup="menu"
                aria-expanded={isScopeMenuOpen}
                className={cn(
                  "inline-flex h-9 items-center gap-2 rounded-[4px] border bg-white px-3 text-[0.8125rem] font-semibold text-slate-900 transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600",
                  effectiveScope === "all"
                    ? "border-slate-300"
                    : "border-blue-300 bg-blue-50/60 text-blue-800 hover:bg-blue-50",
                )}
              >
                <span>{scopeButtonLabel}</span>
                {canViewOrders ? (
                  <span className="rounded-[3px] bg-slate-100 px-1.5 py-0.5 text-[0.6875rem] font-semibold text-slate-600 tabular-nums">
                    {scopeDisplayCount}
                  </span>
                ) : null}
                <ChevronDown
                  className={cn(
                    "h-3.5 w-3.5 text-slate-400 transition-transform duration-150",
                    isScopeMenuOpen && "rotate-180 text-slate-600",
                  )}
                />
              </button>

              {isScopeMenuOpen ? (
                <div
                  role="menu"
                  aria-label="Filter orders scope"
                  data-testid="orders-scope-menu"
                  className="animate-dropdown-pop-in absolute left-0 z-30 mt-1.5 w-52 rounded-[6px] border border-slate-200 bg-white p-1 shadow-lg"
                >
                  {(
                    [
                      { key: "all", label: "All Orders", count: scopeCounts.all },
                      { key: "active", label: "Active Orders", count: scopeCounts.active },
                      { key: "completed", label: "Completed Orders", count: scopeCounts.completed },
                    ] as const
                  ).map((opt) => {
                    const selected = effectiveScope === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        role="menuitemradio"
                        aria-checked={selected}
                        data-testid={`orders-scope-opt-${opt.key}`}
                        onClick={() => {
                          setScopeValue(opt.key);
                          setIsScopeMenuOpen(false);
                        }}
                        className={cn(
                          "flex w-full items-center justify-between rounded-[4px] px-2.5 py-1.5 text-left text-[12.5px] transition-colors",
                          selected
                            ? "bg-blue-50 font-semibold text-blue-700"
                            : "font-medium text-slate-700 hover:bg-slate-100",
                        )}
                      >
                        <span className="inline-flex items-center gap-2">
                          <Check
                            className={cn(
                              "h-3.5 w-3.5",
                              selected ? "opacity-100 text-blue-600" : "opacity-0",
                            )}
                          />
                          {opt.label}
                        </span>
                        <span className="text-[11px] font-medium text-slate-500 tabular-nums">
                          {opt.count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>

            {showInOfficeSummary && canViewOrders ? (
              <div
                className="inline-flex h-9 shrink-0 items-center gap-2 rounded-[4px] border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-600 tabular-nums"
                data-testid="orders-in-office-totals"
              >
                <span className="font-medium text-slate-500">In Office:</span>
                <span className="font-semibold text-slate-900">
                  {officeTotals.total.toLocaleString("en-IN")} left
                </span>
                <span className="text-slate-300">&bull;</span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-1.5 w-1.5 rounded-[2px] bg-indigo-500" />
                  ID {officeTotals.idCards.toLocaleString("en-IN")}
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-1.5 w-1.5 rounded-[2px] bg-violet-500" />
                  Lanyards {officeTotals.lanyards.toLocaleString("en-IN")}
                </span>
              </div>
            ) : null}

            {canViewOrders && (orders.length > 0 || hasActiveFilters) ? (
              <div className="min-w-[180px] flex-1">
                <SearchInput
                  value={effectiveSearch}
                  onChange={(e) => setSearch(e.target.value)}
                  onClear={handleClearSearch}
                  placeholder={
                    showClientColumn
                      ? "Search order #, client, item, or remarks..."
                      : "Search order #, item, or remarks..."
                  }
                />
              </div>
            ) : (
              <div className="flex-1" />
            )}

            {canViewOrders && (orders.length > 0 || hasActiveFilters) ? (
              <div className="flex shrink-0 items-center gap-2">
                <div className="w-32 shrink-0">
                  <Select
                    value={effectiveAudienceFilter}
                    onChange={(e) => setAudienceFilterValue(e.target.value as OrderAudience | "all")}
                    className="h-9"
                    aria-label="Filter orders by audience"
                    data-testid="orders-audience-filter"
                  >
                    <option value="all">All Types</option>
                    <option value="student">Students</option>
                    <option value="staff">Staff</option>
                    <option value="other">Others</option>
                  </Select>
                </div>
                <div className="w-32 shrink-0 sm:w-36">
                  <Select
                    value={effectiveStageFilter}
                    onChange={(e) => setStageFilterValue(e.target.value)}
                    className="h-9"
                    aria-label="Filter orders by stage"
                  >
                    <option value="all">All Stages</option>
                    <option value="in_queue">In Queue</option>
                    <option value="in_printing">In Printing</option>
                    <option value="in_making">At Fitting</option>
                    <option value="ready_to_dispatch">Dispatch Ready</option>
                    <option value="partial_dispatch">Partial Dispatch</option>
                    <option value="completed">Dispatched</option>
                  </Select>
                </div>
              </div>
            ) : null}

            {canManageOrders ? (
              <Button
                size="sm"
                className="h-9 shrink-0"
                onClick={() => setIsNewOrderOpen(true)}
                data-testid="qa-new-order"
              >
                <FilePlus2 className="h-3.5 w-3.5" />
                New Order
              </Button>
            ) : null}
          </div>
        </CardHeader>

        <CardContent className="relative flex flex-col p-0 lg:min-h-0 lg:flex-1">
          {isFetching ? (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 z-20 h-0.5 overflow-hidden bg-blue-100/80"
            >
              <div className="animate-subtle-progress h-full w-1/3 rounded-full bg-blue-600/85" />
            </div>
          ) : null}
          {!canViewOrders ? (
            <div className="py-12 text-center text-xs text-slate-500">
              You do not have permission to view orders.
            </div>
          ) : isLoading ? (
            <div className="py-12 text-center">
              <Spinner label="Loading orders..." />
            </div>
          ) : isError ? (
            <div className="py-12 text-center">
              <p className="text-xs text-red-600">{errorMessage}</p>
              <Button variant="outline" size="sm" className="mt-3" onClick={onRetry}>
                Retry
              </Button>
            </div>
          ) : filteredOrders.length === 0 ? (
            <div className="py-12 text-center">
              <FileSpreadsheet className="mx-auto h-8 w-8 text-slate-300" />
              <p className="mt-2 text-sm font-medium text-slate-700">
                {orders.length === 0 && !hasActiveFilters
                  ? effectiveScope === "active"
                    ? "No active orders"
                    : "No orders placed yet"
                  : "No matching orders"}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {orders.length === 0 && !hasActiveFilters
                  ? effectiveScope === "active" && scopeCounts.all > 0
                    ? "All orders are completed. Switch to All Orders to view past history, or create a new order."
                    : "Create a new order to begin operations."
                  : effectiveOnlyInOffice
                    ? "No ready/dispatched orders currently have items remaining in office."
                    : "Try clearing the search or stage filter."}
              </p>
              {orders.length === 0 && !hasActiveFilters ? (
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  {effectiveScope === "active" && scopeCounts.all > 0 ? (
                    <Button size="sm" variant="outline" onClick={() => setScopeValue("all")}>
                      View All Orders ({scopeCounts.all})
                    </Button>
                  ) : null}
                  {canManageOrders ? (
                    <Button size="sm" onClick={() => setIsNewOrderOpen(true)}>
                      <FilePlus2 className="h-3.5 w-3.5" />
                      Create Order
                    </Button>
                  ) : null}
                </div>
              ) : hasActiveFilters ? (
                <div className="mt-3">
                  <Button size="sm" variant="outline" onClick={handleResetFilters}>
                    Reset Filters
                  </Button>
                </div>
              ) : null}
            </div>
          ) : (
            <Table
              embedded
              stickyHeader
              wrapperClassName="lg:min-h-0 lg:flex-1 overflow-y-auto"
              footer={tableFooter}
            >
              <TableHeader>
                <TableRow>
                  <TableHead className="px-1.5 xl:px-2.5">
                    <button
                      type="button"
                      onClick={() => handleColumnSortToggle("order_desc", "order_asc")}
                      title={
                        effectiveSortBy === "order_asc"
                          ? "Oldest to Latest (click for Latest to Oldest)"
                          : "Latest to Oldest (click for Oldest to Latest)"
                      }
                      data-testid="sort-order-header"
                      className={cn(
                        "inline-flex items-center gap-1 rounded-[4px] px-1 py-0.5 text-[0.6875rem] font-semibold uppercase tracking-wider transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600",
                        effectiveSortBy === "order_asc" || effectiveSortBy === "order_desc"
                          ? "bg-blue-50 text-blue-700 ring-1 ring-blue-200"
                          : "text-slate-500 hover:bg-slate-100 hover:text-slate-900",
                      )}
                    >
                      <span>Order #</span>
                      {effectiveSortBy === "order_asc" ? (
                        <ArrowUp className="h-3 w-3" />
                      ) : effectiveSortBy === "order_desc" ? (
                        <ArrowDown className="h-3 w-3" />
                      ) : (
                        <ArrowUpDown className="h-3 w-3" />
                      )}
                    </button>
                  </TableHead>
                  {showClientColumn ? (
                    <TableHead className="px-1.5 xl:px-2">Client</TableHead>
                  ) : null}
                  <TableHead className="hidden px-1.5 md:table-cell xl:px-2">
                    <button
                      type="button"
                      onClick={cycleItemCategoryFilter}
                      title="Click to cycle item type: All / Combined -> ID Card Only -> Lanyard Only"
                      data-testid="filter-item-category-header"
                      className={cn(
                        "inline-flex items-center gap-1 rounded-[4px] px-1.5 py-0.5 text-[0.6875rem] font-semibold uppercase tracking-wider transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600",
                        effectiveItemCategoryFilter === "id_card"
                          ? "bg-sky-600 text-white"
                          : effectiveItemCategoryFilter === "lanyard"
                            ? "bg-violet-600 text-white"
                            : "text-slate-600 hover:bg-slate-200/70 hover:text-slate-900",
                      )}
                    >
                      <Filter className="h-3 w-3 shrink-0" />
                      <span>
                        {effectiveItemCategoryFilter === "id_card"
                          ? "ID Card Only"
                          : effectiveItemCategoryFilter === "lanyard"
                            ? "Lanyard Only"
                            : "Items"}
                      </span>
                    </button>
                  </TableHead>
                  <TableHead className="px-1.5 text-right xl:px-2">
                    <button
                      type="button"
                      onClick={() => handleColumnSortToggle("qty_desc", "qty_asc")}
                      title="Sort by Qty (Most to Less / Less to Most)"
                      data-testid="sort-qty-header"
                      className={cn(
                        "inline-flex items-center justify-end gap-1 rounded-[4px] px-1 py-0.5 text-[0.6875rem] font-semibold uppercase tracking-wider transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600",
                        effectiveSortBy === "qty_desc" || effectiveSortBy === "qty_asc"
                          ? "bg-blue-50 text-blue-700 ring-1 ring-blue-200"
                          : "text-slate-500 hover:bg-slate-100 hover:text-slate-900",
                      )}
                    >
                      <span>Qty</span>
                      {effectiveSortBy === "qty_asc" ? (
                        <ArrowUp className="h-3 w-3" />
                      ) : effectiveSortBy === "qty_desc" ? (
                        <ArrowDown className="h-3 w-3" />
                      ) : (
                        <ArrowUpDown className="h-3 w-3" />
                      )}
                    </button>
                  </TableHead>
                  <TableHead className="hidden px-1.5 text-center sm:table-cell xl:px-2">Stage</TableHead>
                  <TableHead className="px-1.5 text-left xl:px-2">
                    <button
                      type="button"
                      onClick={toggleOnlyInOffice}
                      title="Click to show only orders with items remaining in office"
                      data-testid="sort-in-office-header"
                      className={cn(
                        "inline-flex items-center gap-1 rounded-[4px] px-1 py-0.5 text-[0.6875rem] font-semibold uppercase tracking-wider transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600",
                        effectiveOnlyInOffice
                          ? "bg-blue-50 text-blue-700 ring-1 ring-blue-300"
                          : "text-slate-500 hover:bg-slate-100 hover:text-slate-900",
                      )}
                    >
                      <span>In Office</span>
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </TableHead>
                  <TableHead className="px-1.5 text-center xl:px-2">
                    <button
                      type="button"
                      onClick={() => handleColumnSortToggle("labour_assigned", "labour_unassigned")}
                      title="Sort by Assign Labour (Assigned / Not Assigned)"
                      data-testid="sort-labour-header"
                      className={cn(
                        "inline-flex items-center justify-center gap-1 rounded-[4px] px-1 py-0.5 text-[0.6875rem] font-semibold uppercase tracking-wider transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600",
                        effectiveSortBy === "labour_assigned" ||
                          effectiveSortBy === "labour_unassigned"
                          ? "bg-blue-50 text-blue-700 ring-1 ring-blue-200"
                          : "text-slate-500 hover:bg-slate-100 hover:text-slate-900",
                      )}
                    >
                      <span>Labour</span>
                      {effectiveSortBy === "labour_unassigned" ? (
                        <ArrowUp className="h-3 w-3" />
                      ) : effectiveSortBy === "labour_assigned" ? (
                        <ArrowDown className="h-3 w-3" />
                      ) : (
                        <ArrowUpDown className="h-3 w-3" />
                      )}
                    </button>
                  </TableHead>
                  <TableHead className="px-1.5 text-right xl:px-2">
                    <button
                      type="button"
                      onClick={() => handleColumnSortToggle("dispatch_ready", "dispatch_not_ready")}
                      title="Sort by Dispatch (Dispatch Ready / Not Ready)"
                      data-testid="sort-dispatch-header"
                      className={cn(
                        "inline-flex items-center justify-end gap-1 rounded-[4px] px-1 py-0.5 text-[0.6875rem] font-semibold uppercase tracking-wider transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600",
                        effectiveSortBy === "dispatch_ready" ||
                          effectiveSortBy === "dispatch_not_ready"
                          ? "bg-blue-50 text-blue-700 ring-1 ring-blue-200"
                          : "text-slate-500 hover:bg-slate-100 hover:text-slate-900",
                      )}
                    >
                      <span>Dispatch</span>
                      {effectiveSortBy === "dispatch_not_ready" ? (
                        <ArrowUp className="h-3 w-3" />
                      ) : effectiveSortBy === "dispatch_ready" ? (
                        <ArrowDown className="h-3 w-3" />
                      ) : (
                        <ArrowUpDown className="h-3 w-3" />
                      )}
                    </button>
                  </TableHead>
                  <TableHead className="px-1.5 text-left 2xl:px-2">Remarks</TableHead>
                  {canManageOrders ? (
                    <TableHead className="w-8 px-1 text-center">
                      <span className="sr-only">Delete</span>
                    </TableHead>
                  ) : null}
                  <TableHead className="w-9 px-1 text-center 2xl:w-20 2xl:px-2">
                    Details
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className={cn("transition-opacity duration-150", isFetching && "opacity-70")}>
                {filteredOrders.map((order, orderIdx) => {
                  const hasRealItems = Boolean(order.items_summary && order.items_summary.length > 0);
                  const baseRowItems: OrderListSummaryItem[] = hasRealItems
                    ? order.items_summary
                    : [
                        {
                          id: `${order.id}-fallback`,
                          item_name: "—",
                          category: "id_card",
                          category_label: "ID Card",
                          ordered_quantity: order.total_ordered_quantity,
                          dispatched_quantity: order.total_dispatched_quantity,
                          nil_quantity: order.total_nil_quantity ?? 0,
                          production_job: null,
                        },
                      ];
                  const rowItems =
                    effectiveItemCategoryFilter === "all"
                      ? baseRowItems
                      : baseRowItems.filter((it) => it.category === effectiveItemCategoryFilter);
                  if (rowItems.length === 0) return null;

                  const isStripedOrder = orderIdx % 2 === 1;
                  const audienceBadge = getAudienceBadgeStyle(order.audience_type);

                  return rowItems.map((item, idx) => {
                    const isFirstRow = idx === 0;
                    const isSingleRow = rowItems.length === 1;
                    const itemOffice = getItemOfficeInfo(order, item);
                    const job = item.production_job;
                    const isLanyard = item.category === "lanyard";
                    const itemToneBg = isLanyard
                      ? "bg-purple-200/85 text-purple-950"
                      : "bg-sky-200/75 text-sky-950";
                    const sharedRowBg = isSingleRow
                      ? itemToneBg
                      : isStripedOrder
                        ? "bg-slate-50"
                        : "bg-white";
                    const sharedBorderClass = isSingleRow
                      ? isLanyard
                        ? "border-purple-300/80"
                        : "border-sky-300/80"
                      : "border-slate-200";
                    const isPrintingDone = job?.printing_status === "completed";
                    const isMakingDone = Boolean(job?.is_production_completed || job?.making_status === "completed");
                    const makingLoc = job?.making_location || "";
                    const splitLabourAssignments = (job?.making_assignments || []).filter(
                      (a) => a.location === "by_labour" && Boolean(a.labourer),
                    );
                    const singleWorkerName =
                      splitLabourAssignments[0]?.labourer_name || job?.making_labourer_name || "";
                    const allWorkerNames =
                      splitLabourAssignments.length > 1
                        ? splitLabourAssignments.map((a) => a.labourer_name).filter(Boolean).join(", ")
                        : singleWorkerName;
                    const hasAssignedLabourer = Boolean(singleWorkerName || splitLabourAssignments.length > 0);
                    const splitDoneCount = splitLabourAssignments.filter((a) => a.status === "completed").length;

                    const isLanyardNeedsLabour =
                      canManageProduction &&
                      isLanyard &&
                      Boolean(isPrintingDone && !isMakingDone && makingLoc === "by_labour" && !hasAssignedLabourer);
                    const isLanyardWithLabour =
                      canManageProduction &&
                      isLanyard &&
                      Boolean(isPrintingDone && !isMakingDone && makingLoc === "by_labour" && hasAssignedLabourer);
                    const isLanyardLabourDone =
                      canManageProduction &&
                      isLanyard &&
                      Boolean(isMakingDone && makingLoc === "by_labour");
                    const isLanyardInOfficeFitting =
                      isLanyard && Boolean(isPrintingDone && !isMakingDone && makingLoc === "in_office");
                    const isLanyardInOfficeDone =
                      isLanyard && Boolean(isMakingDone && makingLoc === "in_office");

                    const isDispatchActive =
                      canManageOrders && itemOffice.eligible && itemOffice.left > 0;

                    return (
                      <TableRow
                        key={`${order.id}-${item.id}`}
                        className={cn(
                          "transition-colors",
                          isSingleRow
                            ? isLanyard
                              ? "bg-purple-200/85 hover:bg-purple-200"
                              : "bg-sky-200/75 hover:bg-sky-200"
                            : isStripedOrder
                              ? "bg-slate-50 hover:bg-slate-100/80"
                              : "bg-white hover:bg-slate-50/80",
                          orderIdx > 0 && isFirstRow && "[&>td]:border-t-[3px] [&>td]:border-t-slate-600/90",
                          !isFirstRow && "[&>td]:border-t-2 [&>td]:border-t-slate-400/90",
                        )}
                      >
                        {isFirstRow ? (
                          <TableCell
                            rowSpan={rowItems.length}
                            className={cn(
                              "px-1.5 py-1.5 font-semibold text-blue-700 tabular-nums whitespace-nowrap align-middle border-r xl:px-2.5",
                              sharedRowBg,
                              sharedBorderClass,
                              isSingleRow &&
                                (isLanyard
                                  ? "border-l-[6px] border-l-purple-700"
                                  : "border-l-[6px] border-l-sky-700"),
                            )}
                          >
                            <div className="flex flex-col items-start gap-0.5">
                              <span className="text-[12.5px] leading-tight">{order.order_number}</span>
                              <span
                                data-testid={`order-audience-badge-${order.order_number}`}
                                className={cn(
                                  "inline-flex items-center rounded-[3px] border px-1.5 py-0.5 text-[9.5px] font-semibold leading-none tracking-wide",
                                  audienceBadge.badgeClass,
                                )}
                              >
                                {audienceBadge.label}
                              </span>
                            </div>
                          </TableCell>
                        ) : null}

                        {showClientColumn && isFirstRow ? (
                          <TableCell
                            rowSpan={rowItems.length}
                            className={cn(
                              "px-1.5 py-1.5 font-medium text-slate-900 align-middle border-r 2xl:px-2",
                              sharedRowBg,
                              sharedBorderClass,
                            )}
                          >
                            <Link
                              to={`/clients/${order.client}`}
                              onClick={(e) => e.stopPropagation()}
                              className="block min-w-[5rem] max-w-[9rem] xl:max-w-[10.5rem] 2xl:max-w-[15rem] whitespace-normal break-words text-[12.5px] leading-snug hover:text-blue-700 hover:underline"
                              title={order.client_name}
                            >
                              {order.client_name}
                            </Link>
                          </TableCell>
                        ) : null}

                        <TableCell
                          data-testid={`item-category-cell-${order.order_number}-${item.category}`}
                          className={cn(
                            "hidden px-1.5 py-1.5 text-xs md:table-cell xl:px-2",
                            item.category === "id_card"
                              ? "border-l-[5px] border-l-sky-700 bg-sky-200 text-sky-950"
                              : "border-l-[5px] border-l-purple-700 bg-purple-200 text-purple-950",
                          )}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="inline-flex min-w-0 items-center gap-1 font-semibold leading-snug">
                              {item.category === "id_card" ? (
                                <CreditCard className="h-3.5 w-3.5 shrink-0 text-sky-700" />
                              ) : (
                                <Tag className="h-3.5 w-3.5 shrink-0 text-violet-700" />
                              )}
                              <span className="whitespace-normal break-words">{item.item_name}</span>
                            </span>
                            {canManageOrders && hasRealItems ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setDeleteError(null);
                                  setDeleteTargetItem({
                                    order,
                                    item,
                                    isLastItem: baseRowItems.length === 1,
                                  });
                                }}
                                title={`Delete item "${item.item_name}" from ${order.order_number}`}
                                aria-label={`Delete item ${item.item_name} from ${order.order_number}`}
                                data-testid={`delete-item-btn-${order.order_number}-${item.category}`}
                                className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[3px] text-slate-500 transition-colors hover:bg-red-100/90 hover:text-red-600 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-red-500"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            ) : null}
                          </div>
                        </TableCell>

                        <TableCell
                          className={cn(
                            "px-1.5 py-1.5 text-right text-[12.5px] font-semibold text-slate-800 tabular-nums whitespace-nowrap xl:px-2",
                            itemToneBg,
                          )}
                        >
                          {item.ordered_quantity.toLocaleString("en-IN")}
                        </TableCell>

                        <TableCell
                          className={cn(
                            "hidden px-1.5 py-1.5 text-center whitespace-nowrap sm:table-cell xl:px-2",
                            itemToneBg,
                          )}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <OrderStageDropdown
                            order={order}
                            item={item}
                            canManage={canManageProduction || canManageOrders}
                            onOpenSendToLabour={
                              isLanyard
                                ? () =>
                                    setSendLabourTargetOrder({
                                      id: order.id,
                                      order_number: order.order_number,
                                    })
                                : undefined
                            }
                          />
                        </TableCell>

                        <TableCell
                          className={cn("px-1.5 py-1.5 text-left whitespace-nowrap 2xl:px-2", itemToneBg)}
                        >
                          {!itemOffice.eligible ? (
                            <span className="inline-flex h-7 w-[4.25rem] 2xl:w-[5rem] items-center justify-center text-xs text-slate-400">
                              —
                            </span>
                          ) : itemOffice.left === 0 ? (
                            <span
                              data-testid={`in-office-badge-${order.order_number}-${item.category}`}
                              className="inline-flex h-7 w-[4.25rem] 2xl:w-[5rem] items-center justify-center rounded-[4px] border border-emerald-700 bg-emerald-600 px-1.5 text-[11.5px] font-semibold text-white tabular-nums whitespace-nowrap"
                            >
                              0 left
                            </span>
                          ) : canManageOrders ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setDispatchTargetOrder({
                                  id: order.id,
                                  order_number: order.order_number,
                                });
                              }}
                              title={`Click to dispatch remaining ${audienceBadge.label} items in office`}
                              data-testid={`in-office-badge-${order.order_number}-${item.category}`}
                              className="inline-flex h-7 w-[4.25rem] 2xl:w-[5rem] items-center justify-center rounded-[4px] border border-amber-700 bg-amber-600 px-1.5 text-[11.5px] font-semibold text-white transition-colors hover:bg-amber-700 tabular-nums whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600"
                            >
                              {itemOffice.left.toLocaleString("en-IN")} left
                            </button>
                          ) : (
                            <span
                              title={`Remaining ${audienceBadge.label} items in office`}
                              data-testid={`in-office-badge-${order.order_number}-${item.category}`}
                              className="inline-flex h-7 w-[4.25rem] 2xl:w-[5rem] items-center justify-center rounded-[4px] border border-amber-700 bg-amber-600 px-1.5 text-[11.5px] font-semibold text-white tabular-nums whitespace-nowrap"
                            >
                              {itemOffice.left.toLocaleString("en-IN")} left
                            </span>
                          )}
                        </TableCell>

                        <TableCell
                          className={cn("px-1.5 py-1.5 text-center whitespace-nowrap xl:px-2", itemToneBg)}
                          onClick={(e) => e.stopPropagation()}
                        >
                          {isLanyard ? (
                            isLanyardInOfficeFitting ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="default"
                                disabled
                                className="h-7 gap-1 border border-violet-700 bg-violet-600 px-2 text-[11.5px] text-white opacity-95"
                                title="Fitting assigned In Office — mark Ready to Dispatch from Stage when done"
                                data-testid={`send-to-labour-btn-${order.order_number}`}
                              >
                                <Building2 className="h-3 w-3 shrink-0" />
                                In Office
                              </Button>
                            ) : isLanyardInOfficeDone ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="default"
                                disabled
                                className="h-7 gap-1 border border-emerald-800 bg-emerald-700 px-2 text-[11.5px] text-white opacity-95"
                                title="Office fitting completed"
                                data-testid={`send-to-labour-btn-${order.order_number}`}
                              >
                                <CheckCircle2 className="h-3 w-3 shrink-0" />
                                Office Done
                              </Button>
                            ) : isLanyardLabourDone ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="default"
                                className="h-7 gap-1 border border-emerald-700 bg-emerald-600 px-2 text-[11.5px] text-white hover:bg-emerald-700"
                                onClick={() =>
                                  setSendLabourTargetOrder({
                                    id: order.id,
                                    order_number: order.order_number,
                                  })
                                }
                                title={`Received back from ${allWorkerNames || "Labour"} — click to inspect materials or undo`}
                                data-testid={`send-to-labour-btn-${order.order_number}`}
                              >
                                <CheckCircle2 className="h-3 w-3 shrink-0" />
                                Received
                              </Button>
                            ) : isLanyardWithLabour ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="default"
                                className="h-7 gap-1 border-teal-600 bg-teal-600 px-2 text-[11.5px] text-white hover:bg-teal-700"
                                onClick={() =>
                                  setSendLabourTargetOrder({
                                    id: order.id,
                                    order_number: order.order_number,
                                  })
                                }
                                title={`Assigned to ${allWorkerNames} — click to manage materials or mark received`}
                                data-testid={`send-to-labour-btn-${order.order_number}`}
                              >
                                <UserCheck className="h-3 w-3 shrink-0" />
                                <span className="max-w-[5.5rem] truncate">
                                  {splitLabourAssignments.length > 1
                                    ? splitDoneCount > 0
                                      ? `Split ${splitDoneCount}/${splitLabourAssignments.length}`
                                      : `Split (${splitLabourAssignments.length})`
                                    : singleWorkerName}
                                </span>
                              </Button>
                            ) : (
                              <Button
                                type="button"
                                size="sm"
                                variant={isLanyardNeedsLabour ? "default" : "outline"}
                                disabled={!isLanyardNeedsLabour}
                                className={
                                  isLanyardNeedsLabour
                                    ? "h-7 gap-1 border-amber-700 bg-amber-600 px-2 text-[11.5px] text-white hover:bg-amber-700"
                                    : "h-7 gap-1 px-2 text-[11.5px] text-slate-400"
                                }
                                onClick={() =>
                                  setSendLabourTargetOrder({
                                    id: order.id,
                                    order_number: order.order_number,
                                  })
                                }
                                title={
                                  isLanyardNeedsLabour
                                    ? "Send lanyards & fitting materials to labour"
                                    : "Active when lanyards are At Fitting and assigned By Labour"
                                }
                                data-testid={`send-to-labour-btn-${order.order_number}`}
                              >
                                <HardHat className="h-3 w-3 shrink-0" />
                                Send Labour
                              </Button>
                            )
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </TableCell>

                        <TableCell
                          className={cn(
                            "px-1.5 py-1.5 text-right whitespace-nowrap xl:px-2",
                            itemToneBg,
                          )}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Button
                            type="button"
                            size="sm"
                            variant={isDispatchActive ? "default" : "outline"}
                            disabled={!isDispatchActive}
                            className={cn(
                              "h-7 gap-1 px-2 text-[11.5px]",
                              !isDispatchActive && "text-slate-400",
                            )}
                            onClick={() =>
                              setDispatchTargetOrder({
                                id: order.id,
                                order_number: order.order_number,
                              })
                            }
                            data-testid={`dispatch-order-btn-${order.order_number}-${item.category}`}
                          >
                            <PackageCheck className="h-3 w-3 shrink-0" />
                            Dispatch
                          </Button>
                        </TableCell>

                        {isFirstRow ? (
                          <TableCell
                            rowSpan={rowItems.length}
                            className={cn(
                              "border-l px-1.5 py-1 align-middle xl:px-2",
                              sharedRowBg,
                              sharedBorderClass,
                            )}
                            onClick={(e) => e.stopPropagation()}
                          >
                            <OrderRemarksCell
                              order={order}
                              canEdit={canManageOrders}
                              onSaved={invalidateOrderQueries}
                            />
                          </TableCell>
                        ) : null}

                        {canManageOrders && isFirstRow ? (
                          <TableCell
                            rowSpan={rowItems.length}
                            className={cn(
                              "border-l px-1 py-1.5 text-center align-middle xl:px-1.5",
                              sharedRowBg,
                              sharedBorderClass,
                            )}
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setDeleteError(null);
                                setDeleteTargetOrder(order);
                              }}
                              title={`Delete order ${order.order_number}`}
                              aria-label={`Delete order ${order.order_number}`}
                              data-testid={`delete-order-btn-${order.order_number}`}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-[4px] bg-white/75 text-slate-600 transition-colors hover:bg-red-50 hover:text-red-600 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-red-500"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </TableCell>
                        ) : null}

                        {isFirstRow ? (
                          <TableCell
                            rowSpan={rowItems.length}
                            className={cn(
                              "border-l px-1 py-1.5 text-center align-middle whitespace-nowrap 2xl:px-2",
                              sharedRowBg,
                              sharedBorderClass,
                            )}
                            onClick={(e) => e.stopPropagation()}
                          >
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                setDetailTargetOrder({
                                  id: order.id,
                                  order_number: order.order_number,
                                })
                              }
                              title={`View full details & specs for ${order.order_number}`}
                              aria-label={`View order details ${order.order_number}`}
                              data-testid={`view-order-btn-${order.order_number}`}
                              className="h-7 gap-1 px-1.5 text-[11.5px] text-slate-700 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 2xl:px-2"
                            >
                              <Eye className="h-3.5 w-3.5 shrink-0" />
                              <span className="hidden 2xl:inline">Details</span>
                            </Button>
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

      <CreateOrderDrawer
        open={isNewOrderOpen}
        onOpenChange={setIsNewOrderOpen}
        preselectedClientId={preselectedClientId}
      />

      <OrderDetailDrawer
        orderId={detailTargetOrder?.id ?? null}
        orderNumber={detailTargetOrder?.order_number}
        onOpenChange={(open) => {
          if (!open) setDetailTargetOrder(null);
        }}
      />

      <OrderDispatchDrawer
        orderId={dispatchTargetOrder?.id ?? null}
        orderNumber={dispatchTargetOrder?.order_number}
        onOpenChange={(open) => {
          if (!open) setDispatchTargetOrder(null);
        }}
      />

      <SendToLabourDrawer
        orderId={sendLabourTargetOrder?.id ?? null}
        orderNumber={sendLabourTargetOrder?.order_number}
        onOpenChange={(open) => {
          if (!open) setSendLabourTargetOrder(null);
        }}
      />

      {/* Delete Order Confirmation Modal */}
      <ConfirmDeleteDialog
        open={Boolean(deleteTargetOrder)}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteTargetOrder(null);
            setDeleteError(null);
          }
        }}
        title={deleteTargetOrder ? `Delete Order ${deleteTargetOrder.order_number}` : "Delete Order"}
        description="Are you sure you want to permanently delete this entire order? This action cannot be undone."
        targetName={
          deleteTargetOrder
            ? `${deleteTargetOrder.order_number} — ${deleteTargetOrder.client_name}`
            : undefined
        }
        details={
          deleteTargetOrder
            ? [
                {
                  label: "Order For",
                  value: getAudienceBadgeStyle(deleteTargetOrder.audience_type).label,
                },
                {
                  label: "Items",
                  value:
                    (deleteTargetOrder.items_summary || [])
                      .map((it) => `${it.item_name} (${it.ordered_quantity.toLocaleString("en-IN")})`)
                      .join(", ") || `${deleteTargetOrder.total_ordered_quantity} pcs`,
                },
                ...(deleteTargetOrder.total_dispatched_quantity > 0
                  ? [
                      {
                        label: "Already Dispatched",
                        value: `${deleteTargetOrder.total_dispatched_quantity.toLocaleString("en-IN")} pcs`,
                      },
                    ]
                  : []),
              ]
            : undefined
        }
        warningNote="All items and production progress on this order will be permanently removed. Raw materials already given to labour will stay on the labourer's ledger."
        confirmLabel="Delete Order"
        pendingLabel="Deleting..."
        isPending={deleteOrderMutation.isPending}
        errorMessage={deleteError}
        onConfirm={() => {
          if (deleteTargetOrder) {
            setDeleteError(null);
            deleteOrderMutation.mutate(deleteTargetOrder.id);
          }
        }}
        testId="delete-order-confirm-dialog"
      />

      {/* Delete Individual Order Item Confirmation Modal */}
      <ConfirmDeleteDialog
        open={Boolean(deleteTargetItem)}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteTargetItem(null);
            setDeleteError(null);
          }
        }}
        title="Delete Order Item"
        description={
          deleteTargetItem
            ? `Are you sure you want to delete "${deleteTargetItem.item.item_name}" from ${deleteTargetItem.order.order_number}?`
            : "Are you sure you want to delete this item?"
        }
        details={
          deleteTargetItem
            ? [
                { label: "Order", value: deleteTargetItem.order.order_number },
                { label: "Client", value: deleteTargetItem.order.client_name },
                {
                  label: "Item",
                  value: `${deleteTargetItem.item.item_name} (${deleteTargetItem.item.ordered_quantity.toLocaleString("en-IN")} pcs)`,
                },
                ...(deleteTargetItem.item.dispatched_quantity > 0
                  ? [
                      {
                        label: "Already Dispatched",
                        value: `${deleteTargetItem.item.dispatched_quantity.toLocaleString("en-IN")} pcs`,
                      },
                    ]
                  : []),
              ]
            : undefined
        }
        warningNote={
          deleteTargetItem?.isLastItem
            ? `This is the only item in ${deleteTargetItem.order.order_number}. Deleting it will also permanently delete the entire order.`
            : "Only this item and its production progress will be removed. The remaining items in this order will stay intact."
        }
        confirmLabel={deleteTargetItem?.isLastItem ? "Delete Item & Order" : "Delete Item"}
        pendingLabel="Deleting..."
        isPending={deleteItemMutation.isPending}
        errorMessage={deleteError}
        onConfirm={() => {
          if (deleteTargetItem) {
            setDeleteError(null);
            deleteItemMutation.mutate(deleteTargetItem.item.id);
          }
        }}
        testId="delete-order-item-confirm-dialog"
      />
    </>
  );
}
