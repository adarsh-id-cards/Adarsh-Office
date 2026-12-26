import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider } from "@/app/providers/AuthProvider";
import { TopHeader } from "@/app/layouts/TopHeader";
import { EmployeeDetailPage } from "@/modules/employees/EmployeeDetailPage";
import { authService } from "@/services/authService";
import { employeeService } from "@/services/employeeService";
import { orderService } from "@/services/orderService";
import type { AuthUser } from "@/types/auth";
import type { EmployeeReportResponse } from "@/types/employee";

vi.mock("@/services/authService", () => ({
  authService: {
    getCurrentUser: vi.fn(),
    login: vi.fn(),
    logout: vi.fn(),
    changePassword: vi.fn(),
    listUsers: vi.fn(),
  },
}));

vi.mock("@/services/orderService", () => ({
  orderService: {
    getPendingSummary: vi.fn(),
  },
}));

vi.mock("@/services/employeeService", () => ({
  employeeService: {
    getEmployeeReport: vi.fn(),
    listRules: vi.fn(),
  },
}));

const OWNER_USER: AuthUser = {
  id: "u-owner",
  username: "owner",
  email: "owner@adarshbhopal.in",
  full_name: "Adarsh Owner",
  role: "owner_admin",
  role_label: "Owner / Admin",
  is_owner_admin: true,
  is_active: true,
  can_manage_employees: true,
  permissions: ["orders.view", "employees.manage"],
  last_login: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

function makeReport(): EmployeeReportResponse {
  const hourly = Array.from({ length: 24 }, (_, hour) =>
    hour === 11
      ? {
          hour,
          productive_seconds: 1800,
          neutral_seconds: 300,
          idle_seconds: 300,
          unproductive_seconds: 600,
          untracked_seconds: 600,
          working_reasons: [{ reason: "Microsoft Word (Excel Sheet)", seconds: 1800 }],
          not_working_reasons: [{ reason: "PC Idle (no mouse/keyboard)", seconds: 600 }],
          wasting_reasons: [{ reason: "YouTube (Entertainment)", seconds: 600 }],
          segments: [
            {
              start_minute: 0,
              end_minute: 15,
              minutes: 15,
              status: "working" as const,
              seconds: 900,
              reasons: [{ reason: "Microsoft Word (Excel Sheet)", seconds: 900 }],
            },
            {
              start_minute: 15,
              end_minute: 25,
              minutes: 10,
              status: "wasting" as const,
              seconds: 600,
              reasons: [{ reason: "YouTube (Entertainment)", seconds: 600 }],
            },
            {
              start_minute: 25,
              end_minute: 35,
              minutes: 10,
              status: "not_working" as const,
              seconds: 600,
              reasons: [{ reason: "PC Idle (no mouse/keyboard)", seconds: 600 }],
            },
            {
              start_minute: 35,
              end_minute: 50,
              minutes: 15,
              status: "working" as const,
              seconds: 900,
              reasons: [{ reason: "CorelDRAW", seconds: 900 }],
            },
            {
              start_minute: 50,
              end_minute: 60,
              minutes: 10,
              status: "off" as const,
              seconds: 600,
              reasons: [],
            },
          ],
        }
      : {
          hour,
          productive_seconds: 0,
          neutral_seconds: 0,
          idle_seconds: 0,
          unproductive_seconds: 0,
          untracked_seconds: 3600,
          working_reasons: [],
          not_working_reasons: [],
          wasting_reasons: [],
        },
  );

  return {
    date: "2026-12-26",
    employee: {
      id: "emp-1",
      user: null,
      user_username: null,
      employee_code: "EMP-GD-001",
      full_name: "Roshan Damor",
      department: "Design",
      designation: "Operator",
      email: "roshan@adarshbhopal.in",
      phone: "",
      work_shift_hours: "9.00",
      track_only_shift_hours: true,
      shift_start_time: "10:00",
      shift_end_time: "19:00",
      idle_threshold_seconds: 300,
      is_active: true,
      is_archived: false,
      notes: "",
      devices_count: 1,
      live_status: "active",
      current_app: "Microsoft Word",
      current_window_title: "School List.docx",
      last_seen_at: "2026-12-26T06:30:00Z",
      created_at: "2026-12-01T00:00:00Z",
      updated_at: "2026-12-26T06:30:00Z",
      today_summary: {
        productive_seconds: 1800,
        neutral_seconds: 300,
        unproductive_seconds: 600,
        idle_seconds: 300,
        working_seconds: 1800,
        not_working_seconds: 600,
        wasting_seconds: 600,
        total_active_seconds: 2700,
        total_tracked_seconds: 3000,
        productive_hours: 0.5,
        total_hours: 0.83,
        productivity_score: 60,
        first_seen_at: "2026-12-26T04:30:00Z",
        last_seen_at: "2026-12-26T06:30:00Z",
        pc_started_at: "2026-12-26T04:30:00Z",
        pc_ended_at: null,
      },
    },
    devices: [
      {
        id: "dev-1",
        device_name: "ROSHAN-PC",
        machine_guid: "guid-1",
        os_version: "Windows 11",
        agent_version: "1.5.0-etrk",
        token_prefix: "ETRK_1234",
        is_active: true,
        last_seen_at: "2026-12-26T06:30:00Z",
        last_ip: "127.0.0.1",
        current_app: "Microsoft Word",
        current_window_title: "School List.docx",
        current_status: "active",
        live_status: "active",
        installed_software: [],
        created_at: "2026-12-01T00:00:00Z",
      },
    ],
    hourly_breakdown: hourly,
    work_conclusion: {
      verdict: "working",
      verdict_label: "Working",
      summary: "Focused on document tasks.",
      engagement_score: 85,
      working_seconds: 1800,
      not_working_seconds: 600,
      wasting_seconds: 600,
      genuine_work_seconds: 1800,
      light_work_seconds: 0,
      passive_open_seconds: 600,
      repetitive_seconds: 0,
      measured_seconds: 3000,
      sessions: [],
    },
    top_apps: [
      { app: "Microsoft Word", category: "productive", seconds: 1800, minutes: 30, share_percent: 60 },
    ],
    trend: [],
    weekly_report: {
      label: "Dec 20 – Dec 26",
      start_date: "2026-12-20",
      end_date: "2026-12-26",
      productive_seconds: 1800,
      neutral_seconds: 300,
      unproductive_seconds: 600,
      idle_seconds: 300,
      total_active_seconds: 2700,
      total_tracked_seconds: 3000,
      productive_hours: 0.5,
      productivity_score: 60,
      days_active: 1,
      days: [],
    },
    monthly_report: {
      month: "2026-12",
      label: "December 2026",
      start_date: "2026-12-01",
      end_date: "2026-12-31",
      productive_seconds: 1800,
      neutral_seconds: 300,
      unproductive_seconds: 600,
      idle_seconds: 300,
      total_active_seconds: 2700,
      total_tracked_seconds: 3000,
      productive_hours: 0.5,
      productivity_score: 60,
      days_active: 1,
      weeks: [],
    },
    recent_samples: [],
  };
}

function renderDetail() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <AuthProvider>
        <MemoryRouter initialEntries={["/employees/emp-1"]}>
          <TopHeader />
          <Routes>
            <Route path="/employees/:employeeId" element={<EmployeeDetailPage />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </QueryClientProvider>,
  );
}

describe("EmployeeDetailPage top navbar tabs & segment-only hover popover", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(authService.getCurrentUser).mockResolvedValue(OWNER_USER);
    vi.mocked(orderService.getPendingSummary).mockResolvedValue({
      total_id_card_remaining: 0,
      total_lanyard_remaining: 0,
      total_remaining_quantity: 0,
      client_count: 0,
      order_count: 0,
      clients: [],
    });
    vi.mocked(employeeService.getEmployeeReport).mockResolvedValue(makeReport());
  });

  it("renders section tabs inside the top navbar without snap-scrolling and swaps views cleanly", async () => {
    const user = userEvent.setup();
    renderDetail();

    await waitFor(() => {
      expect(screen.getByText("Roshan Damor")).toBeInTheDocument();
    });

    // Overview is active by default; Conclusion / Devices are NOT stacked below
    expect(screen.getByText("Hourly Activity (60m / bar)")).toBeInTheDocument();
    expect(screen.queryByText("Work Conclusion")).not.toBeInTheDocument();
    expect(screen.queryByTestId("employee-snap-container")).not.toBeInTheDocument();

    // Top navbar portal tabs exist inside <header>
    const header = document.querySelector("header");
    expect(header).not.toBeNull();
    expect(within(header!).getByTestId("employee-tab-overview")).toBeInTheDocument();
    expect(within(header!).getByTestId("employee-tab-conclusion")).toBeInTheDocument();
    expect(within(header!).getByTestId("employee-tab-activity")).toBeInTheDocument();
    expect(within(header!).getByTestId("employee-tab-reports")).toBeInTheDocument();
    expect(within(header!).getByTestId("employee-tab-devices")).toBeInTheDocument();

    // Switch to Conclusion tab
    await user.click(within(header!).getByTestId("employee-tab-conclusion"));
    expect(screen.getByText("Work Conclusion")).toBeInTheDocument();
    expect(screen.queryByText("Hourly Activity (60m / bar)")).not.toBeInTheDocument();

    // Switch to PCs tab
    await user.click(within(header!).getByTestId("employee-tab-devices"));
    expect(screen.getByText("Registered Windows PCs (1)")).toBeInTheDocument();
    expect(screen.queryByText("Work Conclusion")).not.toBeInTheDocument();
  });

  it("shows floating popover ONLY for the specific progress-bar segment hovered", async () => {
    const user = userEvent.setup();
    renderDetail();

    await waitFor(() => {
      expect(screen.getByTestId("bar-11-working")).toBeInTheDocument();
    });

    // Hover Green (Working) segment -> only Working reasons appear
    await user.hover(screen.getByTestId("bar-11-working"));
    let tooltip = screen.getByTestId("segment-hover-tooltip");
    expect(within(tooltip).getByText("Working")).toBeInTheDocument();
    expect(within(tooltip).getByText("Microsoft Word (Excel Sheet)")).toBeInTheDocument();
    expect(within(tooltip).queryByText("YouTube (Entertainment)")).not.toBeInTheDocument();
    expect(within(tooltip).queryByText("PC Idle (no mouse/keyboard)")).not.toBeInTheDocument();

    // Hover Red (Time Wasting) slice -> shows exact clock range & ONLY that slice's reason
    await user.hover(screen.getByTestId("bar-11-wasting"));
    tooltip = screen.getByTestId("segment-hover-tooltip");
    expect(within(tooltip).getByText("Time Wasting")).toBeInTheDocument();
    expect(within(tooltip).getByText("11:15 – 11:25")).toBeInTheDocument();
    expect(within(tooltip).getByText("YouTube (Entertainment)")).toBeInTheDocument();
    expect(within(tooltip).queryByText("Microsoft Word (Excel Sheet)")).not.toBeInTheDocument();
    expect(within(tooltip).queryByText("PC Idle (no mouse/keyboard)")).not.toBeInTheDocument();

    // Hover second scattered Green (Working) slice -> shows 11:35 – 11:50 CorelDRAW only
    await user.hover(screen.getByTestId("bar-11-working-3"));
    tooltip = screen.getByTestId("segment-hover-tooltip");
    expect(within(tooltip).getByText("Working")).toBeInTheDocument();
    expect(within(tooltip).getByText("11:35 – 11:50")).toBeInTheDocument();
    expect(within(tooltip).getByText("CorelDRAW")).toBeInTheDocument();
    expect(within(tooltip).queryByText("YouTube (Entertainment)")).not.toBeInTheDocument();

    // Hover Grey (Not Working) segment -> only Not Working reasons appear
    await user.hover(screen.getByTestId("bar-11-not-working"));
    tooltip = screen.getByTestId("segment-hover-tooltip");
    expect(within(tooltip).getByText("Not Working")).toBeInTheDocument();
    expect(within(tooltip).getByText("PC Idle (no mouse/keyboard)")).toBeInTheDocument();
    expect(within(tooltip).queryByText("Microsoft Word (Excel Sheet)")).not.toBeInTheDocument();
    expect(within(tooltip).queryByText("YouTube (Entertainment)")).not.toBeInTheDocument();
  });
});
