/**
 * Product specification catalog API service (`/api/v1/catalog/`).
 */
import { apiRequest } from "@/services/apiClient";
import type { CatalogOverviewResponse } from "@/types/orders";

export const catalogService = {
  async getCatalogOverview(): Promise<CatalogOverviewResponse> {
    return apiRequest<CatalogOverviewResponse>("/catalog/", {
      method: "GET",
    });
  },
};
