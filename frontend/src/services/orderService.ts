/**
 * Orders, Order Items, Replacements, and Lifecycle API service (`/api/v1/orders/`).
 */
import { apiRequest } from "@/services/apiClient";
import type { PaginatedResponse } from "@/types/api";
import type {
  CreateOrderPayload,
  OrderAudience,
  OrderDetailRecord,
  OrderItemRecord,
  OrderListItem,
  OrderStageKey,
  OrderStatus,
  OrderType,
  PendingInOfficeSummaryResponse,
} from "@/types/orders";

export type OrderSortKey =
  | "order_desc"
  | "order_asc"
  | "qty_desc"
  | "qty_asc"
  | "labour_assigned"
  | "labour_unassigned"
  | "dispatch_ready"
  | "dispatch_not_ready";

export interface OrderListFilterParams {
  search?: string;
  client?: string;
  status?: OrderStatus | "active" | "";
  stage?: OrderStageKey | "";
  in_office?: boolean;
  ordering?: OrderSortKey;
  order_type?: OrderType | "";
  audience_type?: OrderAudience | "";
  category?: "id_card" | "lanyard" | "";
  date_from?: string;
  date_to?: string;
  page?: number;
  page_size?: number;
}

export interface OrderUpdatePayload {
  notes?: string;
  order_date?: string;
  expected_completion_date?: string | null;
  items?: Array<
    Partial<CreateOrderPayload["items"][number]> & {
      id?: string;
      category: "id_card" | "lanyard";
      ordered_quantity: number;
    }
  >;
}

export const orderService = {
  async listOrders(params?: OrderListFilterParams): Promise<PaginatedResponse<OrderListItem>> {
    const searchParams = new URLSearchParams();
    if (params?.search) searchParams.set("search", params.search);
    if (params?.client) searchParams.set("client", params.client);
    if (params?.status) searchParams.set("status", params.status);
    if (params?.stage) searchParams.set("stage", params.stage);
    if (params?.in_office) searchParams.set("in_office", "1");
    if (params?.ordering) searchParams.set("ordering", params.ordering);
    if (params?.order_type) searchParams.set("order_type", params.order_type);
    if (params?.audience_type) searchParams.set("audience_type", params.audience_type);
    if (params?.category) searchParams.set("category", params.category);
    if (params?.date_from) searchParams.set("date_from", params.date_from);
    if (params?.date_to) searchParams.set("date_to", params.date_to);
    if (params?.page) searchParams.set("page", String(params.page));
    if (params?.page_size) searchParams.set("page_size", String(params.page_size));

    const query = searchParams.toString();
    return apiRequest<PaginatedResponse<OrderListItem>>(
      query ? `/orders/?${query}` : "/orders/",
      { method: "GET" },
    );
  },

  async getOrder(orderId: string): Promise<OrderDetailRecord> {
    return apiRequest<OrderDetailRecord>(`/orders/${orderId}/`, {
      method: "GET",
    });
  },

  async createOrder(payload: CreateOrderPayload): Promise<OrderDetailRecord> {
    return apiRequest<OrderDetailRecord>("/orders/", {
      method: "POST",
      body: payload,
    });
  },

  async updateOrder(
    orderId: string,
    payload: OrderUpdatePayload,
  ): Promise<OrderDetailRecord> {
    return apiRequest<OrderDetailRecord>(`/orders/${orderId}/`, {
      method: "PATCH",
      body: payload,
    });
  },

  async deleteOrder(orderId: string): Promise<void> {
    await apiRequest<void>(`/orders/${orderId}/`, {
      method: "DELETE",
    });
  },

  async deleteOrderItem(orderItemId: string): Promise<{
    deleted_item_id: string;
    deleted_order: boolean;
    order_id: string;
    order_number: string;
  }> {
    return apiRequest(`/order-items/${orderItemId}/`, {
      method: "DELETE",
    });
  },

  async updateOrderItemQuantities(
    orderItemId: string,
    payload: {
      prepared_quantity?: number;
      dispatched_quantity?: number;
      nil_quantity?: number;
      make_remaining_nil?: boolean;
      undo_dispatch?: boolean;
      notes?: string;
    },
  ): Promise<OrderItemRecord> {
    return apiRequest<OrderItemRecord>(`/order-items/${orderItemId}/`, {
      method: "PATCH",
      body: payload,
    });
  },

  async getPendingSummary(clientId?: string): Promise<PendingInOfficeSummaryResponse> {
    const query = clientId ? `?client=${encodeURIComponent(clientId)}` : "";
    return apiRequest<PendingInOfficeSummaryResponse>(`/orders/pending-summary/${query}`, {
      method: "GET",
    });
  },
};
