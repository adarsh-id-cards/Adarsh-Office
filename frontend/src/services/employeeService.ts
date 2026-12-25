import { envConfig } from "@/lib/env";
import { apiRequest } from "@/services/apiClient";
import type {
  DeviceEnrollmentResponse,
  EmployeeDto,
  EmployeeListResponse,
  EmployeeReportResponse,
  EmployeeWritePayload,
  ProductivityRuleDto,
} from "@/types/employee";

function readCsrfCookie(): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.match(/(^|;\s*)(pro_office_csrftoken|csrftoken)=([^;]*)/);
  return match && match[3] ? decodeURIComponent(match[3]) : null;
}

async function triggerFileDownload(path: string, method: "GET" | "POST", fallbackFilename: string): Promise<void> {
  const headers: Record<string, string> = {};
  if (method === "POST") {
    const csrf = readCsrfCookie();
    if (csrf) headers["X-CSRFToken"] = csrf;
  }

  const resp = await fetch(`${envConfig.apiBaseUrl}${path}`, {
    method,
    credentials: "include",
    headers,
  });
  if (!resp.ok) {
    let detail = "Failed to download file.";
    try {
      const json = (await resp.json()) as { detail?: string };
      if (json.detail) detail = json.detail;
    } catch {
      // ignore non-json error body
    }
    throw new Error(detail);
  }

  const blob = await resp.blob();
  const disposition = resp.headers.get("Content-Disposition") || "";
  const fnMatch = disposition.match(/filename="?([^"]+)"?/i);
  const filename = fnMatch && fnMatch[1] ? fnMatch[1] : fallbackFilename;

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const employeeService = {
  async listEmployees(params?: {
    date?: string;
    search?: string;
    department?: string;
  }): Promise<EmployeeListResponse> {
    const sp = new URLSearchParams();
    if (params?.date) sp.set("date", params.date);
    if (params?.search) sp.set("search", params.search);
    if (params?.department) sp.set("department", params.department);
    const qs = sp.toString();
    return apiRequest<EmployeeListResponse>(qs ? `/employees/?${qs}` : "/employees/", {
      method: "GET",
    });
  },

  async createEmployee(payload: EmployeeWritePayload): Promise<{
    employee: EmployeeDto;
    enrollment: { device: EmployeeDto["devices"]; raw_token: string } | null;
  }> {
    return apiRequest("/employees/", {
      method: "POST",
      body: payload,
    });
  },

  async getEmployee(employeeId: string, date?: string): Promise<EmployeeDto> {
    const qs = date ? `?date=${encodeURIComponent(date)}` : "";
    return apiRequest<EmployeeDto>(`/employees/${employeeId}/${qs}`, { method: "GET" });
  },

  async updateEmployee(employeeId: string, payload: Partial<EmployeeWritePayload>): Promise<EmployeeDto> {
    return apiRequest<EmployeeDto>(`/employees/${employeeId}/`, {
      method: "PATCH",
      body: payload,
    });
  },

  async deleteEmployee(employeeId: string): Promise<void> {
    await apiRequest(`/employees/${employeeId}/`, { method: "DELETE" });
  },

  async getEmployeeReport(
    employeeId: string,
    params?: { date?: string; days?: number; month?: string },
  ): Promise<EmployeeReportResponse> {
    const sp = new URLSearchParams();
    if (params?.date) sp.set("date", params.date);
    if (params?.days) sp.set("days", String(params.days));
    if (params?.month) sp.set("month", params.month);
    const qs = sp.toString();
    return apiRequest<EmployeeReportResponse>(
      qs ? `/employees/${employeeId}/report/?${qs}` : `/employees/${employeeId}/report/`,
      { method: "GET" },
    );
  },

  async enrollDevice(employeeId: string, deviceName: string): Promise<DeviceEnrollmentResponse> {
    return apiRequest<DeviceEnrollmentResponse>(`/employees/${employeeId}/devices/`, {
      method: "POST",
      body: { device_name: deviceName },
    });
  },

  async removeDevice(deviceId: string): Promise<void> {
    await apiRequest(`/employees/devices/${deviceId}/`, { method: "DELETE" });
  },

  async rotateDeviceToken(deviceId: string): Promise<{
    device: EmployeeDeviceDto;
    raw_token: string;
    server_url: string;
  }> {
    return apiRequest(`/employees/devices/${deviceId}/rotate-token/`, {
      method: "POST",
    });
  },

  async downloadInstallerZip(deviceId: string, fallbackName = "AdarshEtrk-Installer.zip"): Promise<void> {
    await triggerFileDownload(`/employees/devices/${deviceId}/installer-bundle/`, "POST", fallbackName);
  },

  async downloadAgentExe(): Promise<void> {
    await triggerFileDownload("/employees/agent/download/", "GET", "AdarshEtrkAgent.exe");
  },

  async listRules(): Promise<{ results: ProductivityRuleDto[] }> {
    return apiRequest<{ results: ProductivityRuleDto[] }>("/employees/rules/", { method: "GET" });
  },

  async createRule(payload: {
    label: string;
    pattern: string;
    match_field: "both" | "process_name" | "window_title";
    category: "productive" | "neutral" | "unproductive";
    priority: number;
    is_active: boolean;
  }): Promise<ProductivityRuleDto> {
    return apiRequest<ProductivityRuleDto>("/employees/rules/", {
      method: "POST",
      body: payload,
    });
  },

  async updateRule(
    ruleId: string,
    payload: Partial<Omit<ProductivityRuleDto, "id" | "created_at">>,
  ): Promise<ProductivityRuleDto> {
    return apiRequest<ProductivityRuleDto>(`/employees/rules/${ruleId}/`, {
      method: "PATCH",
      body: payload,
    });
  },

  async deleteRule(ruleId: string): Promise<void> {
    await apiRequest(`/employees/rules/${ruleId}/`, { method: "DELETE" });
  },

  async recalculateRules(days = 7): Promise<{ ok: boolean; reclassified_samples: number }> {
    return apiRequest<{ ok: boolean; reclassified_samples: number }>("/employees/rules/recalculate/", {
      method: "POST",
      body: { days },
    });
  },
};

type EmployeeDeviceDto = import("@/types/employee").EmployeeDeviceDto;
