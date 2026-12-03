/**
 * API service for the office-managed Labour directory and labour making assignments (`/api/v1/labourers/`).
 */
import { apiRequest } from "@/services/apiClient";
import type { LabourerRecord, LabourMakingAssignmentRecord } from "@/types/labour";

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

  async listAssignments(params?: {
    labourer?: string;
    status?: "active" | "completed" | "all";
    search?: string;
  }): Promise<{ count: number; results: LabourMakingAssignmentRecord[] }> {
    const sp = new URLSearchParams();
    if (params?.labourer) sp.set("labourer", params.labourer);
    if (params?.status) sp.set("status", params.status);
    if (params?.search) sp.set("search", params.search);
    const qs = sp.toString();
    return apiRequest<{ count: number; results: LabourMakingAssignmentRecord[] }>(
      qs ? `/labourers/assignments/?${qs}` : "/labourers/assignments/",
      { method: "GET" },
    );
  },
};
