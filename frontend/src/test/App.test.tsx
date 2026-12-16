import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider } from "@/app/providers/AuthProvider";
import { AppRouter } from "@/app/router/AppRouter";
import { authService } from "@/services/authService";
import { labourService } from "@/services/labourService";
import { systemService } from "@/services/systemService";
import { clientService } from "@/services/clientService";
import { orderService } from "@/services/orderService";
import { ApiClientError } from "@/services/apiClient";
import { productionService } from "@/services/productionService";
import { Select } from "@/components/ui/select";
import { DatePicker } from "@/components/ui/date-picker";
import { Dialog } from "@/components/ui/dialog";
import { Drawer } from "@/components/ui/drawer";
import { OrderItemWorkflowTable } from "@/modules/orders/OrderItemWorkflowTable";
import type { AuthUser } from "@/types/auth";
import type { OrderDetailRecord } from "@/types/orders";

vi.mock("@/services/authService", () => ({
  authService: {
    getCurrentUser: vi.fn(),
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
    confirmOrder: vi.fn(),
    cancelOrder: vi.fn(),
    transitionOrderStatus: vi.fn(),
    getOrderHistory: vi.fn(),
    createReplacementOrder: vi.fn(),
    listOrderReplacements: vi.fn(),
    listOrderItemReplacements: vi.fn(),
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
    deleteLabourerMaterial: vi.fn(),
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

  it("renders workflow dashboard, primary client and order modules, and secondary administration", async () => {
    vi.mocked(authService.getCurrentUser).mockResolvedValue(mockAdminUser);

    renderWithRouter(["/dashboard"]);

    await waitFor(() => {
      expect(screen.getByTestId("orders-dashboard-panel")).toBeInTheDocument();
    });

    expect(screen.getByTestId("qa-new-order")).toBeInTheDocument();
    expect(screen.getByTestId("navbar-add-client-btn")).toBeInTheDocument();
    expect(await screen.findByText("Sunrise Academy")).toBeInTheDocument();
    expect(screen.getByText("ORD-2001")).toBeInTheDocument();
    expect(screen.getByTestId("orders-in-office-totals")).toHaveTextContent("250 left");
    expect(screen.getByTestId("orders-in-office-totals")).toHaveTextContent("ID 100");
    expect(screen.getByTestId("orders-in-office-totals")).toHaveTextContent("Lanyards 150");

    expect(screen.getByText("Active Orders")).toBeInTheDocument();
    expect(screen.getByText("Registered Clients")).toBeInTheDocument();
    expect(screen.getByText("Jobs in Production")).toBeInTheDocument();
    expect(screen.getByText("Completed Orders")).toBeInTheDocument();

    expect(screen.queryByText(/Notifications \(Planned\)/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Application & Infrastructure Health/i)).not.toBeInTheDocument();

    // Primary nav uses Clients and Labour cleanly; Orders are managed from Dashboard
    expect(screen.getAllByRole("link", { name: /^Clients$/i }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("link", { name: /^Labour$/i }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: /^Orders$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /^Stock$/i })).not.toBeInTheDocument();
    expect(screen.getAllByText("Administration").length).toBeGreaterThan(0);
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
    await user.type(screen.getByLabelText(/Password/i), "StrongPassword123!");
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

  it("completes unprinted ID card via Mark Printed by recording printing run then completing production", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient();
    const mockOrder: OrderDetailRecord = {
      id: "ord-1",
      order_number: "ORD-1001",
      order_type: "original",
      order_type_label: "Original Order",
      client: "cli-1",
      client_name: "Test School",
      client_is_archived: false,
      original_order: null,
      original_order_number: null,
      order_date: "2026-12-01",
      expected_completion_date: null,
      status: "in_progress",
      status_label: "In Progress",
      allowed_transitions: [],
      notes: "",
      cancel_reason: "",
      total_ordered_quantity: 100,
      total_prepared_quantity: 0,
      total_dispatched_quantity: 0,
      total_remaining_quantity: 100,
      total_replacement_quantity: 0,
      items: [
        {
          id: "item-1",
          order: "ord-1",
          line_number: 1,
          item_name: "Student Cards",
          category: "id_card",
          category_label: "ID Card",
          status: "in_progress",
          status_label: "In Progress",
          original_item: null,
          original_item_name: "",
          original_item_ordered_quantity: null,
          replacement_reason: "",
          replacement_reason_label: "",
          replacement_reason_notes: "",
          ordered_quantity: 100,
          original_ordered_quantity: 100,
          replacement_quantity: 0,
          prepared_quantity: 0,
          dispatched_quantity: 0,
          replacement_dispatched_quantity: 0,
          remaining_quantity: 100,
          card_orientation: "vertical",
          card_orientation_label: "Vertical",
          card_printing: "double_sided",
          card_printing_label: "Double Sided",
          card_type_option: null,
          card_type_option_detail: null,
          card_type_custom_name: "",
          lanyard_size_option: null,
          lanyard_size_option_detail: null,
          lanyard_design_requirements: "",
          lanyard_printing_specs: "",
          holder_requirement: "not_selected",
          holder_requirement_label: "Not Selected",
          holder_option: null,
          holder_option_detail: null,
          hook_requirement: "not_required",
          hook_requirement_label: "Not Required",
          hook_option: null,
          hook_option_detail: null,
          attachment_party: "not_applicable",
          attachment_party_label: "N/A",
          accessories_detail: [],
          extra_specifications: {},
          notes: "",
          replacement_items: [],
          production_job: {
            id: "job-1",
            current_stage: "printing",
            current_stage_label: "Printing",
            design_status: "approved",
            design_status_label: "Approved",
            printing_status: "not_started",
            printing_status_label: "Not Started",
            assembly_status: "not_applicable",
            assembly_status_label: "N/A",
            is_assembly_ready: false,
            making_location: "in_office",
            making_location_label: "In Office",
            making_status: "not_started",
            making_status_label: "Not Started",
            is_production_completed: false,
            is_ready_for_dispatch: false,
            required_quantity: 100,
            batch_capacity: 1,
            calculated_batches: 1,
            calculated_planned_quantity: 100,
            calculated_expected_surplus: 0,
            planned_batches: 1,
            planned_printing_quantity: 100,
            expected_surplus_quantity: 0,
            is_plan_overridden: false,
            total_printed_quantity: 20,
            successful_printed_quantity: 20,
            total_rejected_quantity: 0,
            actual_printed_surplus: 0,
            planned_assembly_quantity: 0,
            completed_assembly_quantity: 0,
            ready_for_packing_quantity: 0,
            production_quantity_available: 100,
            quantity_completed: 20,
            quantity_pending: 80,
            updated_at: "2026-12-01T10:00:00Z",
          },
          created_at: "2026-12-01T10:00:00Z",
          updated_at: "2026-12-01T10:00:00Z",
        },
      ],
      replacement_orders: [],
      status_history: [],
      created_by: null,
      created_by_username: "admin",
      updated_by: null,
      updated_by_username: "admin",
      created_at: "2026-12-01T10:00:00Z",
      updated_at: "2026-12-01T10:00:00Z",
    };

    vi.mocked(productionService.createPrintingRun).mockResolvedValueOnce({} as never);
    vi.mocked(productionService.updateMaking).mockResolvedValueOnce({} as never);
    vi.mocked(productionService.updatePrintingStatus).mockResolvedValueOnce({} as never);

    // Part A: Sent to print (not_started) -> clicks Send to Print
    const { rerender } = render(
      <MemoryRouter>
        <QueryClientProvider client={queryClient}>
          <OrderItemWorkflowTable
            order={mockOrder}
            expandedItemLines={{}}
            onToggleItemExpansion={vi.fn()}
            onOpenDispatchModal={vi.fn()}
          />
        </QueryClientProvider>
      </MemoryRouter>,
    );

    const sendBtn = screen.getByTestId("send-to-print-btn-1");
    await user.click(sendBtn);

    await waitFor(() => {
      expect(productionService.createPrintingRun).toHaveBeenCalledWith("job-1", {
        planned_batches: 1,
        planned_quantity: 100,
        actual_printed_quantity: 0,
        rejected_quantity: 0,
        complete_immediately: false,
        notes: "Sent for printing",
      });
    });

    // Part B: Partially printed -> clicks Mark Printed; assigns Labour & Done
    const printedReadyOrder = {
      ...mockOrder,
      items: [
        {
          ...mockOrder.items[0]!,
          production_job: {
            ...mockOrder.items[0]!.production_job!,
            printing_status: "completed" as const,
            printing_status_label: "Completed",
            successful_printed_quantity: 100,
          },
        },
      ],
    };

    rerender(
      <MemoryRouter>
        <QueryClientProvider client={queryClient}>
          <OrderItemWorkflowTable
            order={printedReadyOrder}
            expandedItemLines={{}}
            onToggleItemExpansion={vi.fn()}
            onOpenDispatchModal={vi.fn()}
          />
        </QueryClientProvider>
      </MemoryRouter>,
    );

    await user.click(screen.getByTestId("making-done-btn-1"));
    await waitFor(() => {
      expect(productionService.updateMaking).toHaveBeenCalledWith("job-1", {
        making_location: "in_office",
        making_status: "completed",
      });
    });

    // Part C: Undo Done on Making and Undo on Printing
    const doneOrder = {
      ...printedReadyOrder,
      items: [
        {
          ...printedReadyOrder.items[0]!,
          production_job: {
            ...printedReadyOrder.items[0]!.production_job!,
            making_status: "completed" as const,
            making_status_label: "Done",
            is_production_completed: true,
            is_ready_for_dispatch: true,
          },
        },
      ],
    };

    vi.mocked(productionService.updateMaking).mockResolvedValueOnce({} as never);
    rerender(
      <MemoryRouter>
        <QueryClientProvider client={queryClient}>
          <OrderItemWorkflowTable
            order={doneOrder}
            expandedItemLines={{}}
            onToggleItemExpansion={vi.fn()}
            onOpenDispatchModal={vi.fn()}
          />
        </QueryClientProvider>
      </MemoryRouter>,
    );

    await user.click(screen.getByTestId("making-undo-btn-1"));
    await waitFor(() => {
      expect(productionService.updateMaking).toHaveBeenCalledWith("job-1", {
        making_location: "in_office",
        making_status: "in_progress",
      });
    });

    // Part D: Assign specific labourer via Labour modal
    vi.mocked(labourService.listLabourers).mockResolvedValueOnce({
      count: 1,
      results: [
        {
          id: "lab-1",
          name: "Ramesh Kumar",
          contact_number: "9876543210",
          is_active: true,
          is_archived: false,
          joined_date: "2026-12-01",
          notes: "Lanyards",
          active_jobs_count: 1,
          completed_jobs_count: 2,
          active_pieces_count: 500,
          created_at: "2026-12-01T10:00:00Z",
          updated_at: "2026-12-01T10:00:00Z",
        },
      ],
    });
    vi.mocked(productionService.updateMaking).mockResolvedValueOnce({} as never);

    const unassignedOrder = {
      ...printedReadyOrder,
      items: [
        {
          ...printedReadyOrder.items[0]!,
          production_job: {
            ...printedReadyOrder.items[0]!.production_job!,
            making_location: "" as const,
          },
        },
      ],
    };
    rerender(
      <MemoryRouter>
        <QueryClientProvider client={queryClient}>
          <OrderItemWorkflowTable
            order={unassignedOrder}
            expandedItemLines={{}}
            onToggleItemExpansion={vi.fn()}
            onOpenDispatchModal={vi.fn()}
          />
        </QueryClientProvider>
      </MemoryRouter>,
    );

    await user.click(screen.getByTestId("making-assign-btn-1"));
    const labOption = await screen.findByTestId("select-labourer-lab-1");
    await user.click(labOption);
    await user.click(screen.getByTestId("confirm-making-assign-btn"));

    await waitFor(() => {
      expect(productionService.updateMaking).toHaveBeenCalledWith("job-1", {
        making_location: "by_labour",
        making_labourer: "lab-1",
        making_status: "in_progress",
        making_notes: "",
      });
    });

    // Part E: Divide across 2 labourers using Split Mode
    vi.mocked(labourService.listLabourers).mockResolvedValue({
      count: 2,
      results: [
        {
          id: "lab-1",
          name: "Ramesh Kumar",
          contact_number: "9876543210",
          is_active: true,
          is_archived: false,
          joined_date: "2026-12-01",
          notes: "",
          active_jobs_count: 0,
          completed_jobs_count: 0,
          active_pieces_count: 0,
          created_at: "2026-12-01T10:00:00Z",
          updated_at: "2026-12-01T10:00:00Z",
        },
        {
          id: "lab-2",
          name: "Suresh Patel",
          contact_number: "9988776655",
          is_active: true,
          is_archived: false,
          joined_date: "2026-12-01",
          notes: "",
          active_jobs_count: 0,
          completed_jobs_count: 0,
          active_pieces_count: 0,
          created_at: "2026-12-01T10:00:00Z",
          updated_at: "2026-12-01T10:00:00Z",
        },
      ],
    });
    vi.mocked(productionService.setMakingAssignments).mockResolvedValueOnce({} as never);

    await user.click(screen.getByTestId("making-assign-btn-1"));
    await user.click(screen.getByTestId("making-split-mode-btn"));
    await user.selectOptions(screen.getByTestId("split-labourer-select-0"), "lab-1");
    await user.selectOptions(screen.getByTestId("split-labourer-select-1"), "lab-2");
    await user.click(screen.getByTestId("confirm-split-assign-btn"));

    await waitFor(() => {
      expect(productionService.setMakingAssignments).toHaveBeenCalledWith("job-1", [
        { id: undefined, location: "by_labour", labourer: "lab-1", quantity: 50, status: undefined, notes: "" },
        { id: undefined, location: "by_labour", labourer: "lab-2", quantity: 50, status: undefined, notes: "" },
      ]);
    });
  });
});
