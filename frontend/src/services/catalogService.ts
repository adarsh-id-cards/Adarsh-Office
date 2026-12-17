/**
 * Product specification catalog API service (`/api/v1/catalog/`).
 */
import { apiRequest } from "@/services/apiClient";
import type { CatalogCategory, CatalogOption, CatalogOverviewResponse } from "@/types/orders";

export const catalogService = {
  async getCatalogOverview(): Promise<CatalogOverviewResponse> {
    return apiRequest<CatalogOverviewResponse>("/catalog/", {
      method: "GET",
    });
  },

  async createOption(payload: {
    category: CatalogCategory;
    name: string;
    applicable_to?: "id_card" | "lanyard" | "both";
    batch_capacity?: number | null;
    description?: string;
  }): Promise<CatalogOption> {
    return apiRequest<CatalogOption>("/catalog/", {
      method: "POST",
      body: payload,
    });
  },

  async deleteOption(optionId: string): Promise<void> {
    return apiRequest<void>(`/catalog/${optionId}/`, {
      method: "DELETE",
    });
  },
};
