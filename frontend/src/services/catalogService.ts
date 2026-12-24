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
    strict?: boolean;
  }): Promise<CatalogOption> {
    return apiRequest<CatalogOption>("/catalog/", {
      method: "POST",
      body: payload,
    });
  },

  async updateOption(
    optionId: string,
    payload: {
      name?: string;
      description?: string;
      batch_capacity?: number | null;
    },
  ): Promise<CatalogOption> {
    return apiRequest<CatalogOption>(`/catalog/${optionId}/`, {
      method: "PATCH",
      body: payload,
    });
  },

  async deleteOption(optionId: string): Promise<void> {
    return apiRequest<void>(`/catalog/${optionId}/`, {
      method: "DELETE",
    });
  },
};
