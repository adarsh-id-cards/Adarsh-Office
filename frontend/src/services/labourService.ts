/**
 * API service for the office-managed Labour directory and labour making assignments (`/api/v1/labourers/`).
 */
import { apiRequest } from "@/services/apiClient";
import type {
  LabourerRecord,
  LabourMakingAssignmentRecord,
  LabourMaterialsLedgerResponse,
  LabourMaterialTransactionRecord,
} from "@/types/labour";

export const labourService = {
  async listLabourers(params?: {
    search?: string;
    is_active?: boolean;
    include_archived?: boolean;
  }): Promise<{ count: number; results: LabourerRecord[] }> {
    const sp = new URLSearchParams();
    if (params?.search) sp.set("search", params.search);
    if (params?.is_active !== undefined) sp.set("is_active", String(params.is_active));
    if (params?.include_archived) sp.set("include_archived", "true");
    const qs = sp.toString();
    return apiRequest<{ count: number; results: LabourerRecord[] }>(
      qs ? `/labourers/?${qs}` : "/labourers/",
      { method: "GET" },
    );
  },

  async createLabourer(payload: {
    name: string;
    contact_number?: string;
    is_active?: boolean;
    joined_date?: string;
    notes?: string;
  }): Promise<LabourerRecord> {
    return apiRequest<LabourerRecord>("/labourers/", {
      method: "POST",
      body: payload,
    });
  },

  async getLabourer(id: string): Promise<LabourerRecord> {
    return apiRequest<LabourerRecord>(`/labourers/${id}/`, {
      method: "GET",
    });
  },

  async updateLabourer(
    id: string,
    payload: {
      name?: string;
      contact_number?: string;
      is_active?: boolean;
      joined_date?: string;
      notes?: string;
      is_archived?: boolean;
      archive_reason?: string;
    },
  ): Promise<LabourerRecord> {
    return apiRequest<LabourerRecord>(`/labourers/${id}/`, {
      method: "PATCH",
      body: payload,
    });
  },

  async getLabourerJobs(
    id: string,
    params?: { status?: "active" | "completed" | "all" },
  ): Promise<{ count: number; results: LabourMakingAssignmentRecord[] }> {
    const sp = new URLSearchParams();
    if (params?.status) sp.set("status", params.status);
    const qs = sp.toString();
    return apiRequest<{ count: number; results: LabourMakingAssignmentRecord[] }>(
      qs ? `/labourers/${id}/jobs/?${qs}` : `/labourers/${id}/jobs/`,
      { method: "GET" },
    );
  },

  async getLabourerMaterials(id: string): Promise<LabourMaterialsLedgerResponse> {
    return apiRequest<LabourMaterialsLedgerResponse>(`/labourers/${id}/materials/`, {
      method: "GET",
    });
  },

  async recordLabourerMaterial(
    id: string,
    payload: {
      material_name: string;
      unit?: string;
      quantity: number;
      transaction_type?: "given" | "returned";
      notes?: string;
      production_job?: string | null;
    },
  ): Promise<{ transaction: LabourMaterialTransactionRecord; labourer: LabourerRecord }> {
    return apiRequest<{ transaction: LabourMaterialTransactionRecord; labourer: LabourerRecord }>(
      `/labourers/${id}/materials/`,
      {
        method: "POST",
        body: payload,
      },
    );
  },

  async updateLabourerMaterial(
    id: string,
    txId: string,
    payload: {
      quantity: number;
      notes?: string;
    },
  ): Promise<{ transaction: LabourMaterialTransactionRecord; labourer: LabourerRecord }> {
    return apiRequest<{ transaction: LabourMaterialTransactionRecord; labourer: LabourerRecord }>(
      `/labourers/${id}/materials/${txId}/`,
      {
        method: "PATCH",
        body: payload,
      },
    );
  },

  async deleteLabourerMaterial(id: string, txId: string): Promise<void> {
    await apiRequest<void>(`/labourers/${id}/materials/${txId}/`, {
      method: "DELETE",
    });
  },
};
