import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider } from "@/app/providers/AuthProvider";
import { ToastViewport } from "@/components/ui/toast-viewport";
import { useUiShellStore } from "@/hooks/useToastStore";
import { OrderDetailDrawer } from "@/modules/orders/OrderDetailDrawer";
import { ApiClientError } from "@/services/apiClient";
import { authService } from "@/services/authService";
import { catalogService } from "@/services/catalogService";
import { orderService } from "@/services/orderService";
import type { AuthUser } from "@/types/auth";
import type { CatalogOverviewResponse, OrderDetailRecord } from "@/types/orders";

vi.mock("@/services/authService", () => ({
  authService: {
    getCurrentUser: vi.fn(),
    login: vi.fn(),
    logout: vi.fn(),
    changePassword: vi.fn(),
    listUsers: vi.fn(),
  },
}));

vi.mock("@/services/catalogService", () => ({
  catalogService: {
    getCatalogOverview: vi.fn(),
    createOption: vi.fn(),
    updateOption: vi.fn(),
    deleteOption: vi.fn(),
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

const mockAdminUser: AuthUser = {
  id: "user-admin-1",
  username: "admin",
  email: "admin@adarshidcards.local",
  full_name: "Adarsh Admin",
  role: "owner_admin",
  role_label: "Owner / Admin",
  is_owner_admin: true,
  is_active: true,
  permissions: ["orders.view", "orders.manage", "catalog.manage"],
  last_login: "2026-12-01T08:00:00+05:30",
  created_at: "2026-12-01T08:00:00+05:30",
  updated_at: "2026-12-01T08:00:00+05:30",
};

const mockCatalog: CatalogOverviewResponse = {
  card_types: [
    {
      id: "ct-1",
      category: "card_type",
      category_label: "ID Card Type",
      code: "card_pvc",
      name: "PVC Glossy Card",
      description: "",
      applicable_to: "id_card",
      sort_order: 1,
      is_archived: false,
    },
  ],
  lanyard_sizes: [
    {
      id: "sz-1",
      category: "lanyard_size",
      category_label: "Lanyard Size",
      code: "lanyard_16mm",
      name: "16 mm",
      description: "",
      applicable_to: "lanyard",
      sort_order: 1,
      batch_capacity: 30,
      is_archived: false,
    },
  ],
  holders: [
    {
      id: "hd-1",
      category: "holder",
      category_label: "ID Card Holder",
      code: "holder_soft",
      name: "Soft PVC Holder",
      description: "",
      applicable_to: "both",
      sort_order: 1,
      is_archived: false,
    },
  ],
  hooks: [
    {
      id: "hk-1",
      category: "hook",
      category_label: "Lanyard Hook",
      code: "hook_dog",
      name: "Metal Dog Hook",
      description: "",
      applicable_to: "lanyard",
      sort_order: 1,
      is_archived: false,
    },
  ],
  accessories: [
    {
      id: "acc-1",
      category: "accessory",
      category_label: "Additional Accessory",
      code: "acc_yoyo",
      name: "Yoyo Reel",
      description: "",
      applicable_to: "both",
      sort_order: 1,
      is_archived: false,
    },
  ],
};

const mockOrder: OrderDetailRecord = {
  id: "ord-edit-1",
  order_number: "ORD-5001",
  order_type: "original",
  order_type_label: "Original Order",
  audience_type: "student",
  audience_type_label: "Students",
  client: "client-1",
  client_name: "Greenfield High",
  client_is_archived: false,
  original_order: null,
  original_order_number: null,
  order_date: "2026-12-10",
  expected_completion_date: null,
  status: "confirmed",
  status_label: "Confirmed",
  stage_key: "in_queue",
  stage_label: "In Queue",
  allowed_transitions: ["in_progress", "cancelled"],
  notes: "Initial note",
  cancel_reason: "",
  total_ordered_quantity: 200,
  total_prepared_quantity: 0,
  total_dispatched_quantity: 0,
  total_remaining_quantity: 200,
  total_replacement_quantity: 0,
  items: [
    {
      id: "item-card-1",
      order: "ord-edit-1",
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
      prepared_quantity: 0,
      dispatched_quantity: 0,
      nil_quantity: 0,
      replacement_dispatched_quantity: 0,
      remaining_quantity: 100,
      card_orientation: "vertical",
      card_orientation_label: "Vertical",
      card_printing: "double_sided",
      card_printing_label: "Double-Sided",
      card_type_option: "ct-1",
      card_type_option_detail: mockCatalog.card_types[0]!,
      card_type_custom_name: "",
      lanyard_size_option: null,
      lanyard_size_option_detail: null,
      lanyard_design_requirements: "",
      lanyard_printing_specs: "",
      holder_requirement: "required",
      holder_requirement_label: "Required",
      holder_option: "hd-1",
      holder_option_detail: mockCatalog.holders[0]!,
      hook_requirement: "not_required",
      hook_requirement_label: "Not Required",
      hook_option: null,
      hook_option_detail: null,
      attachment_party: "not_applicable",
      attachment_party_label: "Not Applicable",
      accessories_detail: [mockCatalog.accessories[0]!],
      extra_specifications: {},
      notes: "",
      replacement_items: [],
      production_job: null,
      created_at: "2026-12-10T09:00:00+05:30",
      updated_at: "2026-12-10T09:00:00+05:30",
    },
    {
      id: "item-lan-1",
      order: "ord-edit-1",
      line_number: 2,
      item_name: "Lanyards",
      category: "lanyard",
      category_label: "Lanyard",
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
      prepared_quantity: 0,
      dispatched_quantity: 0,
      nil_quantity: 0,
      replacement_dispatched_quantity: 0,
      remaining_quantity: 100,
      card_orientation: "",
      card_orientation_label: "",
      card_printing: "",
      card_printing_label: "",
      card_type_option: null,
      card_type_option_detail: null,
      card_type_custom_name: "",
      lanyard_size_option: "sz-1",
      lanyard_size_option_detail: mockCatalog.lanyard_sizes[0]!,
      lanyard_design_requirements: "",
      lanyard_printing_specs: "",
      holder_requirement: "not_required",
      holder_requirement_label: "Not Required",
      holder_option: null,
      holder_option_detail: null,
      hook_requirement: "required",
      hook_requirement_label: "Required",
      hook_option: "hk-1",
      hook_option_detail: mockCatalog.hooks[0]!,
      attachment_party: "completed_by_adarsh",
      attachment_party_label: "Completed by Adarsh",
      accessories_detail: [],
      extra_specifications: {},
      notes: "",
      replacement_items: [],
      production_job: null,
      created_at: "2026-12-10T09:00:00+05:30",
      updated_at: "2026-12-10T09:00:00+05:30",
    },
  ],
  replacement_orders: [],
  status_history: [],
  created_by: null,
  created_by_username: "admin",
  updated_by: null,
  updated_by_username: "admin",
  created_at: "2026-12-10T09:00:00+05:30",
  updated_at: "2026-12-10T09:00:00+05:30",
};

function renderDrawer() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <MemoryRouter>
          <OrderDetailDrawer
            orderId={mockOrder.id}
            orderNumber={mockOrder.order_number}
            onOpenChange={vi.fn()}
          />
          <ToastViewport />
        </MemoryRouter>
      </AuthProvider>
    </QueryClientProvider>,
  );
  return { ...utils, queryClient, invalidateSpy };
}

async function enterPinAndSave(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByTestId("order-detail-save-btn"));
  expect(await screen.findByTestId("order-detail-save-pin-dialog")).toBeInTheDocument();
  const pin = (screen.getByTestId("confirm-delete-pin-display").textContent || "").trim();
  expect(pin).toMatch(/^\d{6}$/);
  for (let i = 0; i < 6; i += 1) {
    await user.type(screen.getByTestId(`confirm-delete-pin-box-${i}`), pin.charAt(i));
  }
  await user.click(screen.getByTestId("confirm-delete-submit-btn"));
}

describe("OrderDetailDrawer inline catalog option creation & fitting edits", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    useUiShellStore.setState({ toasts: [] });
    vi.mocked(authService.getCurrentUser).mockResolvedValue(mockAdminUser);
    vi.mocked(catalogService.getCatalogOverview).mockResolvedValue(
      structuredClone(mockCatalog),
    );
    vi.mocked(orderService.getOrder).mockResolvedValue(structuredClone(mockOrder));
    vi.mocked(orderService.updateOrder).mockResolvedValue(structuredClone(mockOrder));
  });

  it("creates missing Card Type, Lanyard Size, Holder, Hook, and Accessories inline, preserves edits, invalidates catalog cache, and saves", async () => {
    const user = userEvent.setup();
    const { invalidateSpy } = renderDrawer();

    expect(await screen.findByTestId("order-detail-drawer")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId("detail-id_card-card-type")).toHaveValue("ct-1");
    });

    // Make an existing edit first (quantity + remarks) to verify inline creation never loses edits
    const qtyInput = screen.getByTestId("detail-id_card-qty");
    await user.clear(qtyInput);
    await user.type(qtyInput, "150");
    const notesInput = screen.getByTestId("detail-order-notes");
    await user.type(notesInput, " — rush");

    // 1. Add Card Type via dropdown "+ Add new Card Type..." sentinel
    vi.mocked(catalogService.createOption).mockResolvedValueOnce({
      id: "ct-new",
      category: "card_type",
      category_label: "ID Card Type",
      code: "custom_rfid",
      name: "RFID Mifare Card",
      description: "",
      applicable_to: "id_card",
      sort_order: 100,
      is_archived: false,
    });
    await user.selectOptions(screen.getByTestId("detail-id_card-card-type"), "__add_new__");
    expect(screen.getByTestId("inline-catalog-add-box")).toBeInTheDocument();
    await user.type(screen.getByTestId("inline-catalog-add-input"), "RFID Mifare Card");
    await user.click(screen.getByTestId("inline-catalog-add-submit-btn"));

    await waitFor(() => {
      expect(catalogService.createOption).toHaveBeenCalledWith({
        category: "card_type",
        name: "RFID Mifare Card",
        applicable_to: "id_card",
        batch_capacity: undefined,
        strict: true,
      });
    });
    expect(screen.getByTestId("detail-id_card-card-type")).toHaveValue("ct-new");
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["catalog", "overview"] });
    expect(await screen.findByText(/RFID Mifare Card Added/i)).toBeInTheDocument();

    // 2. Add Lanyard Size via "+ Add Lanyard Size" button with custom batch capacity
    vi.mocked(catalogService.createOption).mockResolvedValueOnce({
      id: "sz-new",
      category: "lanyard_size",
      category_label: "Lanyard Size",
      code: "custom_25mm",
      name: "25 mm",
      description: "",
      applicable_to: "lanyard",
      sort_order: 100,
      batch_capacity: 20,
      is_archived: false,
    });
    await user.click(screen.getByTestId("detail-lanyard-add-lanyard_size-btn"));
    await user.type(screen.getByTestId("inline-catalog-add-input"), "25 mm");
    const batchInput = screen.getByTestId("inline-catalog-add-batch-input");
    await user.clear(batchInput);
    await user.type(batchInput, "20");
    await user.click(screen.getByTestId("inline-catalog-add-submit-btn"));

    await waitFor(() => {
      expect(catalogService.createOption).toHaveBeenCalledWith({
        category: "lanyard_size",
        name: "25 mm",
        applicable_to: "lanyard",
        batch_capacity: 20,
        strict: true,
      });
    });
    expect(screen.getByTestId("detail-lanyard-size")).toHaveValue("sz-new");

    // 3. Add Hook inline
    vi.mocked(catalogService.createOption).mockResolvedValueOnce({
      id: "hk-new",
      category: "hook",
      category_label: "Lanyard Hook",
      code: "custom_carabiner",
      name: "Carabiner Hook",
      description: "",
      applicable_to: "lanyard",
      sort_order: 100,
      is_archived: false,
    });
    await user.click(screen.getByTestId("detail-lanyard-add-hook-btn"));
    await user.type(screen.getByTestId("inline-catalog-add-input"), "Carabiner Hook{Enter}");
    await waitFor(() => {
      expect(screen.getByTestId("detail-lanyard-hook")).toHaveValue("hk-new");
    });

    // 4. Add Holder inline on Lanyard
    vi.mocked(catalogService.createOption).mockResolvedValueOnce({
      id: "hd-new",
      category: "holder",
      category_label: "ID Card Holder",
      code: "custom_zipper",
      name: "Waterproof Zipper Pouch",
      description: "",
      applicable_to: "both",
      sort_order: 100,
      is_archived: false,
    });
    await user.click(screen.getByTestId("detail-lanyard-add-holder-btn"));
    await user.type(screen.getByTestId("inline-catalog-add-input"), "Waterproof Zipper Pouch");
    await user.click(screen.getByTestId("inline-catalog-add-submit-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("detail-lanyard-holder")).toHaveValue("hd-new");
    });

    // 5. Add Accessory inline on Lanyard and auto-select it
    vi.mocked(catalogService.createOption).mockResolvedValueOnce({
      id: "acc-new",
      category: "accessory",
      category_label: "Additional Accessory",
      code: "custom_clip",
      name: "Safety Breakaway Clip",
      description: "",
      applicable_to: "both",
      sort_order: 100,
      is_archived: false,
    });
    await user.click(screen.getByTestId("detail-lanyard-add-accessory-btn"));
    await user.type(screen.getByTestId("inline-catalog-add-input"), "Safety Breakaway Clip");
    await user.click(screen.getByTestId("inline-catalog-add-submit-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("detail-lanyard-accessory-acc-new")).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    });

    // Earlier unsaved edits are still intact
    expect(screen.getByTestId("detail-id_card-qty")).toHaveValue(150);
    expect(screen.getByTestId("detail-order-notes")).toHaveValue("Initial note — rush");

    // Save changes with PIN and verify full payload
    await enterPinAndSave(user);
    await waitFor(() => {
      expect(orderService.updateOrder).toHaveBeenCalledWith(
        "ord-edit-1",
        expect.objectContaining({
          notes: "Initial note — rush",
          items: expect.arrayContaining([
            expect.objectContaining({
              id: "item-card-1",
              category: "id_card",
              ordered_quantity: 150,
              card_type_option: "ct-new",
              holder_option: "hd-1",
              accessory_ids: ["acc-1"],
            }),
            expect.objectContaining({
              id: "item-lan-1",
              category: "lanyard",
              ordered_quantity: 100,
              lanyard_size_option: "sz-new",
              hook_option: "hk-new",
              holder_option: "hd-new",
              accessory_ids: ["acc-new"],
            }),
          ]),
        }),
      );
    });
  });

  it("enforces duplicate check with quick select-existing and surfaces API error feedback", async () => {
    const user = userEvent.setup();
    renderDrawer();

    expect(await screen.findByTestId("order-detail-drawer")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId("detail-id_card-card-type")).toHaveValue("ct-1");
    });

    // Duplicate check (case + whitespace insensitive)
    await user.click(screen.getByTestId("detail-lanyard-add-hook-btn"));
    await user.type(screen.getByTestId("inline-catalog-add-input"), "  metal  dog hook ");
    expect(screen.getByTestId("inline-catalog-add-error")).toHaveTextContent(
      "'Metal Dog Hook' already exists in Hook.",
    );
    expect(screen.getByTestId("inline-catalog-add-submit-btn")).toBeDisabled();
    expect(catalogService.createOption).not.toHaveBeenCalled();

    // "Select existing" selects it and closes the inline box
    await user.click(screen.getByTestId("inline-catalog-use-existing-btn"));
    expect(screen.queryByTestId("inline-catalog-add-box")).not.toBeInTheDocument();
    expect(screen.getByTestId("detail-lanyard-hook")).toHaveValue("hk-1");

    // API failure shows error feedback inline + error toast without closing box
    vi.mocked(catalogService.createOption).mockRejectedValueOnce(
      new ApiClientError("You do not have permission to perform this action.", 403),
    );
    await user.click(screen.getByTestId("detail-id_card-add-holder-btn"));
    await user.type(screen.getByTestId("inline-catalog-add-input"), "Rigid Acrylic Holder");
    await user.click(screen.getByTestId("inline-catalog-add-submit-btn"));

    expect(await screen.findByTestId("inline-catalog-add-error")).toHaveTextContent(
      "You do not have permission to perform this action.",
    );
    expect(screen.getByTestId("inline-catalog-add-input")).toHaveValue("Rigid Acrylic Holder");

    // Escape closes only the inline box, keeping the drawer open
    await user.keyboard("{Escape}");
    expect(screen.queryByTestId("inline-catalog-add-box")).not.toBeInTheDocument();
    expect(screen.getByTestId("order-detail-drawer")).toBeInTheDocument();
  });

  it("hides inline catalog creation controls when user lacks catalog.manage permission", async () => {
    vi.mocked(authService.getCurrentUser).mockResolvedValue({
      ...mockAdminUser,
      role: "office_worker",
      role_label: "Manager",
      is_owner_admin: false,
      permissions: ["orders.view", "orders.manage"],
    });

    renderDrawer();
    expect(await screen.findByTestId("order-detail-drawer")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId("detail-id_card-card-type")).toHaveValue("ct-1");
    });

    // User can still change existing fitting selects
    expect(screen.getByTestId("detail-id_card-card-type")).not.toBeDisabled();
    // But cannot add new catalog options
    expect(screen.queryByTestId("detail-id_card-add-card_type-btn")).not.toBeInTheDocument();
    expect(screen.queryByTestId("detail-lanyard-add-hook-btn")).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /\+ Add new/i })).not.toBeInTheDocument();
  });
});
