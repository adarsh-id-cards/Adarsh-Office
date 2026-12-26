import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider } from "@/app/providers/AuthProvider";
import { AppRouter } from "@/app/router/AppRouter";
import { authService } from "@/services/authService";
import { systemService } from "@/services/systemService";
import { clientService } from "@/services/clientService";
import { orderService } from "@/services/orderService";
import { catalogService } from "@/services/catalogService";
import { labourService } from "@/services/labourService";
import { ApiClientError } from "@/services/apiClient";
import { Select } from "@/components/ui/select";
import { DatePicker } from "@/components/ui/date-picker";
import { Dialog } from "@/components/ui/dialog";
import { Drawer } from "@/components/ui/drawer";
import type { AuthUser } from "@/types/auth";

vi.mock("@/services/authService", () => ({
  authService: {
    getCurrentUser: vi.fn(),
    checkIdentifier: vi.fn().mockResolvedValue({ exists: true }),
    login: vi.fn(),
    logout: vi.fn(),
    changePassword: vi.fn(),
    listUsers: vi.fn(),
  },
}));

vi.mock("@/services/systemService", () => ({
  systemService: {
    getHealth: vi.fn(),
    getAuditLogs: vi.fn(),
  },
}));

vi.mock("@/services/clientService", () => ({
  clientService: {
    listClients: vi.fn(),
    getClient: vi.fn(),
    createClient: vi.fn(),
    updateClient: vi.fn(),
    listClientOrders: vi.fn(),
  },
}));

vi.mock("@/services/orderService", () => ({
  orderService: {
    listOrders: vi.fn(),
    getOrder: vi.fn(),
    createOrder: vi.fn(),
    updateOrder: vi.fn(),
    deleteOrder: vi.fn(),
    deleteOrderItem: vi.fn(),
    updateOrderItemQuantities: vi.fn(),
    getPendingSummary: vi.fn(),
  },
}));

vi.mock("@/services/productionService", () => ({
  productionService: {
    getOverview: vi.fn().mockResolvedValue({
      total_active_jobs: 0,
      awaiting_design: 0,
      under_design: 0,
      awaiting_printing: 0,
      currently_printing: 0,
      incomplete_production: 0,
    }),
    listQueue: vi.fn().mockResolvedValue({ count: 0, next: null, previous: null, page_size: 25, results: [] }),
    createPrintingRun: vi.fn(),
    updateMaking: vi.fn(),
    updatePrintingStatus: vi.fn(),
    setMakingAssignments: vi.fn(),
    updateMakingAssignmentStatus: vi.fn(),
  },
}));

vi.mock("@/services/labourService", () => ({
  labourService: {
    listLabourers: vi.fn().mockResolvedValue({ count: 0, results: [] }),
    createLabourer: vi.fn(),
    getLabourer: vi.fn(),
    updateLabourer: vi.fn(),
    getLabourerJobs: vi.fn(),
    getLabourerMaterials: vi.fn().mockResolvedValue({ balances: [], transactions: [], suggested_units: [] }),
    recordLabourerMaterial: vi.fn(),
    updateLabourerMaterial: vi.fn(),
    deleteLabourerMaterial: vi.fn(),
  },
}));

vi.mock("@/services/catalogService", () => ({
  catalogService: {
    getCatalogOverview: vi.fn().mockResolvedValue({
      card_types: [],
      lanyard_sizes: [],
      holders: [],
      hooks: [],
      accessories: [],
    }),
    createOption: vi.fn(),
    updateOption: vi.fn(),
    deleteOption: vi.fn(),
  },
}));

const mockAdminUser: AuthUser = {
  id: "6f84a62e-4f88-420e-a761-101010101010",
  username: "admin",
  email: "admin@adarshidcards.local",
  full_name: "Adarsh Administrator",
  role: "owner_admin",
  role_label: "Owner / Admin",
  is_owner_admin: true,
  is_active: true,
  permissions: [
    "dashboard.view",
    "clients.view",
    "clients.manage",
    "orders.view",
    "orders.manage",
    "orders.create",
    "orders.delete",
    "catalog.manage",
    "employees.view",
    "production.view",
    "production.manage",
    "labour.view",
    "users.view",
    "audit_logs.view",
  ],
  last_login: "2026-11-24T08:00:00+05:30",
  created_at: "2026-11-24T07:00:00+05:30",
  updated_at: "2026-11-24T08:00:00+05:30",
};

function renderWithRouter(initialEntries: string[] = ["/dashboard"]) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <MemoryRouter initialEntries={initialEntries}>
          <AppRouter />
        </MemoryRouter>
      </AuthProvider>
    </QueryClientProvider>,
  );
}

async function enterConfirmationPin(user: ReturnType<typeof userEvent.setup>) {
  const submitBtn = screen.getByTestId("confirm-delete-submit-btn");
  expect(submitBtn).toBeDisabled();
  const displayedPin = (screen.getByTestId("confirm-delete-pin-display").textContent || "").trim();
  expect(displayedPin).toMatch(/^\d{6}$/);

  // Entering a wrong PIN must keep delete disabled
  const wrongPin = displayedPin === "000000" ? "111111" : "000000";
  for (let i = 0; i < 6; i += 1) {
    await user.clear(screen.getByTestId(`confirm-delete-pin-box-${i}`));
    await user.type(screen.getByTestId(`confirm-delete-pin-box-${i}`), wrongPin.charAt(i));
  }
  expect(submitBtn).toBeDisabled();

  // Clear and enter the matching 6-digit PIN
  for (let i = 0; i < 6; i += 1) {
    await user.clear(screen.getByTestId(`confirm-delete-pin-box-${i}`));
    await user.type(screen.getByTestId(`confirm-delete-pin-box-${i}`), displayedPin.charAt(i));
  }
  expect(submitBtn).toBeEnabled();
}

describe("Pro Office Application Shell & Phase 3-4 Placeholders", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(systemService.getHealth).mockResolvedValue({
      status: "healthy",
      service: "pro-office-api",
      version: "1.1.0-phase2",
      timezone: "Asia/Kolkata",
      checks: {
        application: "up",
        database: "connected",
      },
      timestamp: "2026-11-24T14:00:00+05:30",
    });
    vi.mocked(clientService.listClients).mockResolvedValue({
      count: 1,
      next: null,
      previous: null,
      page_size: 25,
      results: [],
    });
    vi.mocked(orderService.listOrders).mockResolvedValue({
      count: 1,
      next: null,
      previous: null,
      page_size: 100,
      results: [
        {
          id: "ord-pending-1",
          order_number: "ORD-2001",
          order_type: "original",
          order_type_label: "Original Order",
          client: "cli-pending-1",
          client_name: "Sunrise Academy",
          original_order: null,
          original_order_number: null,
          order_date: "2026-12-02",
          expected_completion_date: null,
          status: "confirmed",
          status_label: "Confirmed",
          stage_key: "ready_to_dispatch",
          stage_label: "Ready to Dispatch",
          item_count: 2,
          total_ordered_quantity: 250,
          total_dispatched_quantity: 0,
          replacement_orders_count: 0,
          items_summary: [
            {
              id: "item-1",
              item_name: "ID Cards",
              category: "id_card",
              category_label: "ID Card",
              ordered_quantity: 100,
              dispatched_quantity: 0,
            },
            {
              id: "item-2",
              item_name: "Lanyards",
              category: "lanyard",
              category_label: "Lanyard",
              ordered_quantity: 150,
              dispatched_quantity: 0,
            },
          ],
          notes: "",
          created_by_username: "admin",
          created_at: "2026-12-02T08:00:00+05:30",
          updated_at: "2026-12-02T08:00:00+05:30",
        },
      ],
    });
    vi.mocked(orderService.getPendingSummary).mockResolvedValue({
      total_remaining_quantity: 250,
      total_id_card_remaining: 100,
      total_lanyard_remaining: 150,
      client_count: 1,
      order_count: 1,
      clients: [
        {
          client_id: "cli-pending-1",
          client_name: "Sunrise Academy",
          client_is_archived: false,
          total_remaining_quantity: 250,
          id_card_remaining_quantity: 100,
          lanyard_remaining_quantity: 150,
          pending_orders_count: 1,
          orders: [
            {
              id: "ord-pending-1",
              order_number: "ORD-2001",
              order_type: "original",
              order_type_label: "Original Order",
              order_date: "2026-12-02",
              status: "confirmed",
              status_label: "Confirmed",
              stage_key: "ready_to_dispatch",
              stage_label: "Ready to Dispatch",
              total_remaining_quantity: 250,
              id_card_remaining_quantity: 100,
              lanyard_remaining_quantity: 150,
              items: [],
            },
          ],
        },
      ],
    });
  });

  it("redirects unauthenticated visitors from protected routes to /login", async () => {
    vi.mocked(authService.getCurrentUser).mockRejectedValue(
      new ApiClientError("Not authenticated", 403, "authentication_error"),
    );

    renderWithRouter(["/dashboard"]);

    await waitFor(() => {
      expect(screen.getByText("Internal Staff Sign In")).toBeInTheDocument();
    });
    expect(screen.getByLabelText(/Username or Work Email/i)).toBeInTheDocument();
  });

  it("renders Orders home page cleanly, shows order delete only with permission & hides item delete / audience badges, and supports PIN-confirmed Order Details editing + timeline reversal", async () => {
    vi.mocked(authService.getCurrentUser).mockResolvedValue(mockAdminUser);
    vi.mocked(orderService.updateOrder).mockResolvedValue({} as never);
    vi.mocked(orderService.getOrder).mockResolvedValue({
      id: "ord-pending-1",
      order_number: "ORD-2001",
      order_type: "original",
      order_type_label: "Original Order",
      audience_type: "student",
      audience_type_label: "Students",
      client: "cli-pending-1",
      client_name: "Sunrise Academy",
      client_is_archived: false,
      original_order: null,
      original_order_number: null,
      order_date: "2026-12-02",
      expected_completion_date: null,
      status: "confirmed",
      status_label: "Confirmed",
      stage_key: "ready_to_dispatch",
      stage_label: "Ready to Dispatch",
      allowed_transitions: ["in_progress", "cancelled"],
      notes: "Urgent Monday delivery",
      cancel_reason: "",
      total_ordered_quantity: 250,
      total_prepared_quantity: 250,
      total_dispatched_quantity: 0,
      total_remaining_quantity: 250,
      total_replacement_quantity: 0,
      items: [
        {
          id: "item-1",
          order: "ord-pending-1",
          line_number: 1,
          item_name: "ID Cards",
          category: "id_card",
          category_label: "ID Card",
          status: "confirmed",
          status_label: "Confirmed",
          original_item: null,
          original_item_name: "",
          original_item_ordered_quantity: null,
          replacement_reason: "",
          replacement_reason_label: "",
          replacement_reason_notes: "",
          ordered_quantity: 100,
          original_ordered_quantity: 100,
          replacement_quantity: 0,
          prepared_quantity: 100,
          dispatched_quantity: 0,
          nil_quantity: 0,
          replacement_dispatched_quantity: 0,
          remaining_quantity: 100,
          card_orientation: "vertical",
          card_orientation_label: "Vertical",
          card_printing: "double_sided",
          card_printing_label: "Double Sided",
          card_type_option: "opt-pvc",
          card_type_option_detail: {
            id: "opt-pvc",
            category: "card_type",
            category_label: "Card Type",
            code: "pvc",
            name: "PVC Glossy Card",
            description: "",
            applicable_to: "id_card",
            sort_order: 1,
            is_archived: false,
          },
          card_type_custom_name: "",
          lanyard_size_option: null,
          lanyard_size_option_detail: null,
          lanyard_design_requirements: "",
          lanyard_printing_specs: "",
          holder_requirement: "required",
          holder_requirement_label: "Required",
          holder_option: "opt-holder",
          holder_option_detail: {
            id: "opt-holder",
            category: "holder",
            category_label: "Holder",
            code: "rigid",
            name: "Rigid Clear Holder",
            description: "",
            applicable_to: "both",
            sort_order: 1,
            is_archived: false,
          },
          hook_requirement: "not_selected",
          hook_requirement_label: "Not Selected",
          hook_option: null,
          hook_option_detail: null,
          attachment_party: "completed_by_adarsh",
          attachment_party_label: "Completed by Adarsh",
          accessories_detail: [],
          extra_specifications: {},
          notes: "",
          replacement_items: [],
          production_job: null,
          created_at: "2026-12-02T08:00:00+05:30",
          updated_at: "2026-12-02T08:00:00+05:30",
        },
      ],
      replacement_orders: [],
      status_history: [
        {
          id: "hist-1",
          order: "ord-pending-1",
          previous_status: "draft",
          previous_status_label: "Draft",
          new_status: "confirmed",
          new_status_label: "Confirmed",
          changed_by: null,
          changed_by_username: "admin",
          reason: "Order moved to active queue",
          created_at: "2026-12-03T09:00:00+05:30",
        },
      ],
      created_by: null,
      created_by_username: "admin",
      updated_by: null,
      updated_by_username: "admin",
      created_at: "2026-12-02T08:00:00+05:30",
      updated_at: "2026-12-02T08:00:00+05:30",
    });

    const user = userEvent.setup();
    renderWithRouter(["/orders"]);

    await waitFor(() => {
      expect(screen.getByTestId("orders-dashboard-panel")).toBeInTheDocument();
    });

    expect(screen.getByTestId("qa-new-order")).toBeInTheDocument();
    expect(await screen.findByText("Sunrise Academy")).toBeInTheDocument();
    expect(screen.getByTestId("orders-scope-btn")).toHaveTextContent(/Active Orders/i);
    expect(screen.getByTestId("table-sticky-footer")).toHaveTextContent(/Showing all 1/i);
    expect(screen.getByText("ORD-2001")).toBeInTheDocument();
    expect(screen.getByTestId("navbar-in-office-totals")).toHaveTextContent("250 left");
    expect(screen.getByTestId("navbar-in-office-totals")).toHaveTextContent("ID 100");
    expect(screen.getByTestId("navbar-in-office-totals")).toHaveTextContent("Lanyards 150");
    expect(screen.getByTestId("navbar-in-office-totals")).not.toHaveTextContent(/Students/i);

    // Item-level Delete buttons and Students/Staff audience badges stay hidden; Order Delete shows for orders.delete permission
    expect(screen.queryByTestId("delete-item-btn-ORD-2001-id_card")).not.toBeInTheDocument();
    expect(screen.getByTestId("delete-order-btn-ORD-2001")).toBeInTheDocument();
    expect(screen.queryByTestId("order-audience-badge-ORD-2001")).not.toBeInTheDocument();

    // Stats cards are removed from Orders home page
    expect(screen.queryByText("Registered Clients")).not.toBeInTheDocument();
    expect(screen.queryByText("Jobs in Production")).not.toBeInTheDocument();
    expect(screen.queryByText(/Notifications \(Planned\)/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Application & Infrastructure Health/i)).not.toBeInTheDocument();

    // Primary nav uses Orders directly (no Dashboard, no Settings in sidebar), plus Clients and Labour
    expect(screen.getAllByRole("link", { name: /^Orders$/i }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: /^Dashboard$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /^Settings$/i })).not.toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /^Clients$/i }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("link", { name: /^Labour$/i }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("link", { name: /^Items$/i }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: /^Stock$/i })).not.toBeInTheDocument();
    expect(screen.getAllByText("Administration").length).toBeGreaterThan(0);

    // Far-right Details button opens Order Details drawer with BOTH editable sections, no Students badge, no totals bar, & Latest-First timeline
    await user.click(screen.getByTestId("view-order-btn-ORD-2001"));
    const drawer = await screen.findByTestId("order-detail-drawer");
    expect(drawer).toBeInTheDocument();
    expect(screen.getByTestId("order-detail-item-id_card")).toBeInTheDocument();
    expect(screen.getByTestId("order-detail-item-lanyard")).toBeInTheDocument();
    expect(screen.getByTestId("detail-id_card-card-type")).toHaveValue("opt-pvc");
    expect(screen.getByTestId("detail-id_card-printing")).toHaveValue("double_sided");
    expect(screen.getByTestId("detail-id_card-holder")).toHaveValue("opt-holder");
    expect(drawer).not.toHaveTextContent(/^Students$/i);

    // Timeline defaults Latest -> Oldest and can be reversed
    const timeline = screen.getByTestId("order-activity-timeline");
    expect(timeline).toHaveTextContent(/Order Created/i);
    const sortToggleBtn = screen.getByTestId("timeline-sort-toggle-btn");
    expect(sortToggleBtn).toHaveTextContent(/Newest First/i);
    const timelineItemsDesc = timeline.querySelectorAll("ol > li");
    expect(timelineItemsDesc[0]).toHaveTextContent(/Order moved to active queue/i);
    expect(timelineItemsDesc[1]).toHaveTextContent(/Order created/i);
    await user.click(sortToggleBtn);
    expect(sortToggleBtn).toHaveTextContent(/Oldest First/i);
    const timelineItemsAsc = timeline.querySelectorAll("ol > li");
    expect(timelineItemsAsc[0]).toHaveTextContent(/Order created/i);
    expect(timelineItemsAsc[1]).toHaveTextContent(/Order moved to active queue/i);

    // Editing in Order Details reveals Save Changes which requires 6-digit PIN confirmation
    const lanyardQtyInput = screen.getByTestId("detail-lanyard-qty");
    await user.clear(lanyardQtyInput);
    await user.type(lanyardQtyInput, "40");
    await user.click(screen.getByTestId("order-detail-save-btn"));
    expect(await screen.findByTestId("order-detail-save-pin-dialog")).toBeInTheDocument();
    expect(orderService.updateOrder).not.toHaveBeenCalled();
    await enterConfirmationPin(user);
    await user.click(screen.getByTestId("confirm-delete-submit-btn"));
    await waitFor(() => {
      expect(orderService.updateOrder).toHaveBeenCalledWith(
        "ord-pending-1",
        expect.objectContaining({
          items: expect.arrayContaining([
            expect.objectContaining({ id: "item-1", category: "id_card", ordered_quantity: 100 }),
            expect.objectContaining({ category: "lanyard", ordered_quantity: 40 }),
          ]),
        }),
      );
    });
    await user.click(screen.getByTestId("order-detail-close-btn"));

    // 3-click Items type filter cycles Items -> ID Card Only -> Lanyard Only -> Items
    const catFilterBtn = screen.getByTestId("filter-item-category-header");
    expect(catFilterBtn).toHaveTextContent(/Items/i);
    await user.click(catFilterBtn);
    expect(catFilterBtn).toHaveTextContent(/ID Card Only/i);
    await user.click(catFilterBtn);
    expect(catFilterBtn).toHaveTextContent(/Lanyard Only/i);
    await user.click(catFilterBtn);
    expect(catFilterBtn).toHaveTextContent(/Items/i);

    // Remarks column inline edit works with Enter (no Cancel/Save buttons)
    vi.mocked(orderService.updateOrder).mockClear();
    await user.click(screen.getByTestId("remarks-btn-ORD-2001"));
    const remarksInput = screen.getByTestId("remarks-input-ORD-2001");
    expect(screen.queryByTestId("remarks-save-ORD-2001")).not.toBeInTheDocument();
    expect(screen.queryByTestId("remarks-cancel-ORD-2001")).not.toBeInTheDocument();
    await user.type(remarksInput, "Urgent Monday delivery{Enter}");
    await waitFor(() => {
      expect(orderService.updateOrder).toHaveBeenCalledWith("ord-pending-1", {
        notes: "Urgent Monday delivery",
      });
    });
  });

  it("hides admin-only links from Office Worker and shows System Health under Settings", async () => {
    vi.mocked(authService.getCurrentUser).mockResolvedValue({
      ...mockAdminUser,
      role: "office_worker",
      role_label: "Office Worker",
      is_owner_admin: false,
      permissions: ["dashboard.view", "clients.view", "orders.view", "production.view"],
    });

    renderWithRouter(["/system/settings"]);

    expect(await screen.findByText(/System Healthy/i)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /^Users$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /^Logs$/i })).not.toBeInTheDocument();
  });

  it("routes /orders/new and renders separate ID Card and Lanyard forms", async () => {
    vi.mocked(authService.getCurrentUser).mockResolvedValue(mockAdminUser);

    renderWithRouter(["/orders/new"]);

    await waitFor(() => {
      expect(screen.getByTestId("id-card-form-section")).toBeInTheDocument();
      expect(screen.getByTestId("lanyard-form-section")).toBeInTheDocument();
    });
    expect(screen.getByTestId("submit-create-order-btn")).toBeInTheDocument();
  });

  it("stays on step 1 and shows error when username does not exist in DB", async () => {
    vi.mocked(authService.getCurrentUser).mockRejectedValueOnce(
      new ApiClientError("Not authenticated", 403, "authentication_error"),
    );
    vi.mocked(authService.checkIdentifier).mockResolvedValueOnce({
      exists: false,
      detail: "No account found with this username or work email.",
    });

    const user = userEvent.setup();
    renderWithRouter(["/login"]);

    await waitFor(() => {
      expect(screen.getByText("Internal Staff Sign In")).toBeInTheDocument();
    });

    await user.type(screen.getByLabelText(/Username or Work Email/i), "nobody");
    await user.click(screen.getByRole("button", { name: /^Continue$/i }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("No account found with this username or work email.");
    });
    expect(screen.queryByLabelText(/^Password$/i)).not.toBeInTheDocument();
  });

  it("completes login form submission and transitions to dashboard", async () => {
    vi.mocked(authService.getCurrentUser).mockRejectedValueOnce(
      new ApiClientError("Not authenticated", 403, "authentication_error"),
    );
    vi.mocked(authService.login).mockResolvedValueOnce(mockAdminUser);

    const user = userEvent.setup();
    renderWithRouter(["/login"]);

    await waitFor(() => {
      expect(screen.getByText("Internal Staff Sign In")).toBeInTheDocument();
    });

    await user.type(screen.getByLabelText(/Username or Work Email/i), "admin");
    await user.click(screen.getByRole("button", { name: /^Continue$/i }));
    await user.type(await screen.findByLabelText(/^Password$/i), "StrongPassword123!");
    await user.click(screen.getByRole("button", { name: /Sign In to Pro Office/i }));

    await waitFor(() => {
      expect(authService.login).toHaveBeenCalledWith({
        username: "admin",
        password: "StrongPassword123!",
      });
      expect(screen.getByTestId("orders-dashboard-panel")).toBeInTheDocument();
    });
  });

  it("redirects unauthorized users away from /system/activity-logs and renders System Degraded state", async () => {
    vi.mocked(authService.getCurrentUser).mockResolvedValue({
      ...mockAdminUser,
      role: "office_worker",
      role_label: "Office Worker",
      is_owner_admin: false,
      permissions: ["dashboard.view", "clients.view", "orders.view", "production.view"],
    });
    vi.mocked(systemService.getHealth).mockResolvedValueOnce({
      status: "degraded",
      service: "pro-office-api",
      version: "1.1.0-phase2",
      timezone: "Asia/Kolkata",
      checks: {
        application: "up",
        database: "unavailable",
      },
      timestamp: "2026-11-24T14:00:00+05:30",
    });

    renderWithRouter(["/system/activity-logs"]);

    await waitFor(() => {
      expect(screen.getByTestId("orders-dashboard-panel")).toBeInTheDocument();
    });
    expect(systemService.getAuditLogs).not.toHaveBeenCalled();

    renderWithRouter(["/system/settings"]);
    expect(await screen.findByText(/System Degraded/i)).toBeInTheDocument();
  });

  it("handles Select disabled options, Escape inside Dialog, and invalid DatePicker dates safely", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    const onSelectChange = vi.fn();

    render(
      <div>
        <DatePicker value="2026-02-31" onChange={vi.fn()} placeholder="Pick date" ariaLabel="Invalid date check" />
        <Dialog open={true} onOpenChange={onOpenChange} title="Test Modal">
          <Select aria-label="Test select" defaultValue="opt1" onChange={onSelectChange}>
            <option value="opt1">Option 1</option>
            <option value="opt2" disabled>
              Disabled Option
            </option>
            <option value="opt3">Option 3</option>
          </Select>
        </Dialog>
      </div>,
    );

    // Invalid calendar date should not roll over to March
    expect(screen.getByRole("button", { name: /Invalid date check/i })).toHaveTextContent("Pick date");

    // Open Select inside Dialog, ArrowDown should skip disabled Option 2 -> Option 3, Escape closes Select only
    const trigger = screen.getByRole("button", { name: "Test select" });
    await user.click(trigger);
    await user.keyboard("{ArrowDown}{Escape}");

    expect(onOpenChange).not.toHaveBeenCalled();
    await user.click(trigger);
    await user.keyboard("{ArrowDown}{Enter}");
    expect(onSelectChange).toHaveBeenCalled();
  });

  it("closes only the top-most Drawer on Escape when nested Drawers are open", async () => {
    const user = userEvent.setup();
    const onParentChange = vi.fn();
    const onChildChange = vi.fn();

    render(
      <div>
        <Drawer open={true} onOpenChange={onParentChange} title="Parent Drawer" size="lg">
          <p>Parent content</p>
        </Drawer>
        <Drawer open={true} onOpenChange={onChildChange} title="Nested Drawer" size="sm">
          <input aria-label="Nested input" />
        </Drawer>
      </div>,
    );

    await user.keyboard("{Escape}");
    expect(onChildChange).toHaveBeenCalledWith(false);
    expect(onParentChange).not.toHaveBeenCalled();
  });

  it("renders /items catalog workspace with unique option enforcement, editing, and PIN-protected removal", async () => {
    vi.mocked(authService.getCurrentUser).mockResolvedValue(mockAdminUser);
    vi.mocked(catalogService.getCatalogOverview).mockResolvedValue({
      card_types: [],
      lanyard_sizes: [],
      holders: [],
      hooks: [
        {
          id: "hk-1",
          category: "hook",
          category_label: "Lanyard Hook / Fitting",
          code: "dog_hook",
          name: "Dog Hook",
          description: "",
          applicable_to: "lanyard",
          sort_order: 1,
          is_archived: false,
        },
      ],
      accessories: [],
    });
    vi.mocked(catalogService.createOption).mockResolvedValue({
      id: "hk-2",
      category: "hook",
      category_label: "Lanyard Hook / Fitting",
      code: "england_hook",
      name: "England Hook",
      description: "",
      applicable_to: "lanyard",
      sort_order: 2,
      is_archived: false,
    });
    vi.mocked(catalogService.updateOption).mockResolvedValue({
      id: "hk-1",
      category: "hook",
      category_label: "Lanyard Hook / Fitting",
      code: "dog_hook",
      name: "Heavy Dog Hook",
      description: "",
      applicable_to: "lanyard",
      sort_order: 1,
      is_archived: false,
    });
    vi.mocked(catalogService.deleteOption).mockResolvedValue(undefined);

    const user = userEvent.setup();
    renderWithRouter(["/items"]);

    expect(await screen.findByTestId("items-page")).toBeInTheDocument();
    expect(await screen.findByText("Dog Hook")).toBeInTheDocument();

    // Duplicate name inside same category shows uniqueness warning and disables Save
    await user.click(screen.getByTestId("open-add-item-drawer-btn"));
    await user.type(screen.getByTestId("item-name-input"), "  dog hook ");
    expect(screen.getByTestId("item-duplicate-warning")).toBeInTheDocument();
    expect(screen.getByTestId("save-item-opt-btn")).toBeDisabled();

    // Valid unique name creates item with strict flag
    await user.clear(screen.getByTestId("item-name-input"));
    await user.type(screen.getByTestId("item-name-input"), "England Hook");
    await user.click(screen.getByTestId("save-item-opt-btn"));
    await waitFor(() => {
      expect(catalogService.createOption).toHaveBeenCalledWith(
        expect.objectContaining({ category: "hook", name: "England Hook", strict: true }),
      );
    });

    // Edit existing item option
    await user.click(screen.getByTestId("edit-item-opt-hk-1"));
    const editInput = screen.getByTestId("item-name-input");
    await user.clear(editInput);
    await user.type(editInput, "Heavy Dog Hook");
    await user.click(screen.getByTestId("save-item-opt-btn"));
    await waitFor(() => {
      expect(catalogService.updateOption).toHaveBeenCalledWith(
        "hk-1",
        expect.objectContaining({ name: "Heavy Dog Hook" }),
      );
    });

    // Remove requires 6-digit PIN confirmation
    await user.click(screen.getByTestId("remove-item-opt-hk-1"));
    expect(await screen.findByTestId("delete-item-option-confirm-dialog")).toBeInTheDocument();
    await enterConfirmationPin(user);
    await user.click(screen.getByTestId("confirm-delete-submit-btn"));
    await waitFor(() => {
      expect(catalogService.deleteOption).toHaveBeenCalledWith("hk-1");
    });
  });

  it("renders /labour with subdivided raw material rows (up to 5 per labourer), qty/status, and per-row Give prefill", async () => {
    vi.mocked(authService.getCurrentUser).mockResolvedValue(mockAdminUser);
    vi.mocked(labourService.listLabourers).mockResolvedValue({
      count: 1,
      results: [
        {
          id: "lab-1",
          name: "Ramesh Kumar",
          contact_number: "9876543210",
          is_active: true,
          is_archived: false,
          joined_date: "2026-11-01",
          notes: "",
          active_jobs_count: 1,
          completed_jobs_count: 4,
          active_pieces_count: 500,
          active_jobs: [
            {
              assignment_id: "asg-1",
              job_id: "job-1",
              order_id: "ord-1",
              order_number: "ORD-3001",
              client_name: "Sunrise Academy",
              item_name: "16 mm Lanyard",
              assigned_quantity: 500,
              ordered_quantity: 500,
              printing_status: "completed",
              printing_status_label: "Printed",
              making_status: "in_progress",
              making_status_label: "In Progress",
              making_assigned_at: "2026-12-20T10:00:00+05:30",
              updated_at: "2026-12-20T10:00:00+05:30",
            },
          ],
          material_balances: [
            {
              key: "jointer (16 mm)::pcs",
              name: "Jointer (16 mm)",
              unit: "pcs",
              is_custom: false,
              required_quantity: 500,
              on_hand_quantity: 100,
              total_given_quantity: 100,
              total_returned_quantity: 0,
              total_used_quantity: 0,
              more_to_give_quantity: 400,
              extra_on_hand_quantity: 0,
            },
            {
              key: "dog hook::pcs",
              name: "Dog Hook",
              unit: "pcs",
              is_custom: false,
              required_quantity: 500,
              on_hand_quantity: 200,
              total_given_quantity: 200,
              total_returned_quantity: 0,
              total_used_quantity: 0,
              more_to_give_quantity: 300,
              extra_on_hand_quantity: 0,
            },
            {
              key: "rigid holder::pcs",
              name: "Rigid Holder",
              unit: "pcs",
              is_custom: false,
              required_quantity: 500,
              on_hand_quantity: 500,
              total_given_quantity: 500,
              total_returned_quantity: 0,
              total_used_quantity: 0,
              more_to_give_quantity: 0,
              extra_on_hand_quantity: 0,
            },
            {
              key: "rivet::pcs",
              name: "Rivet",
              unit: "pcs",
              is_custom: false,
              required_quantity: 500,
              on_hand_quantity: 500,
              total_given_quantity: 500,
              total_returned_quantity: 0,
              total_used_quantity: 0,
              more_to_give_quantity: 0,
              extra_on_hand_quantity: 0,
            },
            {
              key: "safety clip::pcs",
              name: "Safety Clip",
              unit: "pcs",
              is_custom: false,
              required_quantity: 500,
              on_hand_quantity: 500,
              total_given_quantity: 500,
              total_returned_quantity: 0,
              total_used_quantity: 0,
              more_to_give_quantity: 0,
              extra_on_hand_quantity: 0,
            },
            {
              key: "extra buckle::pcs",
              name: "Extra Buckle",
              unit: "pcs",
              is_custom: false,
              required_quantity: 500,
              on_hand_quantity: 500,
              total_given_quantity: 500,
              total_returned_quantity: 0,
              total_used_quantity: 0,
              more_to_give_quantity: 0,
              extra_on_hand_quantity: 0,
            },
          ],
          created_at: "2026-11-01T10:00:00+05:30",
          updated_at: "2026-12-20T10:00:00+05:30",
        },
      ],
    });
    vi.mocked(labourService.getLabourerMaterials).mockResolvedValue({
      balances: [
        {
          key: "jointer (16 mm)::pcs",
          name: "Jointer (16 mm)",
          unit: "pcs",
          is_custom: false,
          required_quantity: 500,
          on_hand_quantity: 100,
          total_given_quantity: 100,
          total_returned_quantity: 0,
          total_used_quantity: 0,
          more_to_give_quantity: 400,
          extra_on_hand_quantity: 0,
        },
      ],
      transactions: [],
      suggested_units: ["pcs"],
    });

    const user = userEvent.setup();
    renderWithRouter(["/labour"]);

    expect(await screen.findByTestId("labour-row-lab-1")).toBeInTheDocument();
    expect(screen.getByTestId("labour-subrow-lab-1-4")).toBeInTheDocument();
    expect(screen.queryByTestId("labour-subrow-lab-1-5")).not.toBeInTheDocument();
    expect(screen.getByText("Jointer (16 mm)")).toBeInTheDocument();
    expect(screen.getByText("Need +400 pcs")).toBeInTheDocument();
    expect(screen.getByText("+1 more")).toBeInTheDocument();

    await user.click(screen.getByTestId("give-material-subbtn-lab-1-0"));
    expect(await screen.findByText(/Give Fitting Items — Ramesh Kumar/i)).toBeInTheDocument();
    expect(screen.getByTestId("fitting-row-qty-jointer-16-mm-")).toHaveValue(400);
  });
});
