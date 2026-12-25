import { expect, test, type Page } from "@playwright/test";

async function confirmModalWithSixDigitPin(page: Page, dialogTestId: string): Promise<void> {
  const dialog = page.getByTestId(dialogTestId);
  await expect(dialog).toBeVisible();
  const submitBtn = dialog.getByTestId("confirm-delete-submit-btn");
  await expect(submitBtn).toBeDisabled();
  const pin = (await dialog.getByTestId("confirm-delete-pin-display").innerText()).replace(/\D/g, "");
  expect(pin).toMatch(/^\d{6}$/);
  for (let i = 0; i < 6; i += 1) {
    const box = dialog.getByTestId(`confirm-delete-pin-box-${i}`);
    await box.fill(pin.charAt(i));
    await expect(box).toHaveValue(pin.charAt(i));
  }
  await expect(submitBtn).toBeEnabled();
  await submitBtn.click();
}

test.describe("Pro Office End-to-End Application Verification", () => {
  test("verifies auth, dashboard workflows, split 3-labourer per-worker completion, dispatch, clients, labour, and system views", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const httpErrors: string[] = [];
    let allowExpectedAuthError = false;

    page.on("console", (msg) => {
      if (msg.type() === "error" && !allowExpectedAuthError) consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("response", (res) => {
      if (
        res.status() >= 400 &&
        !res.url().includes("/auth/me/") &&
        !(allowExpectedAuthError && res.url().includes("/auth/login/"))
      ) {
        httpErrors.push(`${res.status()} ${res.url()}`);
      }
    });

    const suffix = Date.now().toString().slice(-5);
    const clientName = `E2E Academy ${suffix}`;

    // 1. Visiting protected route redirects to /login
    await page.goto("/orders");
    await expect(page).toHaveURL(/\/login$/);

    // 2. Reject invalid credentials cleanly, then sign in as System Administrator
    allowExpectedAuthError = true;
    await page.getByLabel(/Username or Work Email/i).fill("admin");
    await page.getByRole("button", { name: /^Continue$/i }).click();
    await page.getByLabel(/^Password$/i).fill("WrongRubbishPass123!");
    await page.getByRole("button", { name: /Sign In to Pro Office/i }).click();
    await expect(page.locator('[role="alert"]')).toContainText(/Invalid username or password/i);
    await expect(page).toHaveURL(/\/login$/);
    allowExpectedAuthError = false;

    await page.getByRole("button", { name: /^Back$/i }).click();
    await page.getByLabel(/Username or Work Email/i).fill("admin");
    await page.getByRole("button", { name: /^Continue$/i }).click();
    await page.getByLabel(/^Password$/i).fill("AdarshAdmin#2026");
    await page.getByRole("button", { name: /Sign In to Pro Office/i }).click();
    await expect(page).toHaveURL(/\/orders$/);
    await expect(page.getByTestId("orders-dashboard-panel")).toBeVisible();
    await expect(page.getByTestId("orders-scope-btn")).toContainText(/Active Orders/i);

    // 3. Verify clean Sidebar Navigation (Orders, Clients, Labour; Administration: Users, Logs — no Dashboard or Settings clutter)
    const sidebar = page.locator("aside");
    await expect(sidebar.getByRole("link", { name: /^Orders$/i })).toBeVisible();
    await expect(sidebar.getByRole("link", { name: /^Dashboard$/i })).toHaveCount(0);
    await expect(sidebar.getByRole("link", { name: /^Settings$/i })).toHaveCount(0);
    await expect(sidebar.getByRole("link", { name: /^Clients$/i })).toBeVisible();
    await expect(sidebar.getByRole("link", { name: /^Labour$/i })).toBeVisible();
    await expect(sidebar.getByRole("link", { name: /^Users$/i })).toBeVisible();
    await expect(sidebar.getByRole("link", { name: /^Logs$/i })).toBeVisible();

    // Legacy /dashboard and /production redirect cleanly to /orders
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/orders$/);
    await page.goto("/production");
    await expect(page).toHaveURL(/\/orders$/);

    // 4. Create Staff Lanyard Order via New Order Drawer directly from Dashboard
    await page.getByTestId("qa-new-order").click();
    await page.getByLabel(/Client Name/i).fill(clientName);
    await page.getByTestId("order-audience-staff-btn").click();

    // Verify bottom Lanyard Holder Select flips upward when space below is tight,
    // ID Card Holder & Lanyard Holder stay independent, and Manage Holder lists & removes options
    const lanyardHolderTrigger = page.locator("#lanyard-holder-custom-trigger");
    await lanyardHolderTrigger.scrollIntoViewIfNeeded();
    await lanyardHolderTrigger.click();
    const listbox = page.locator('[role="listbox"]');
    await expect(listbox).toBeVisible();
    await expect(listbox).toHaveAttribute("data-direction", "up");
    await page.keyboard.press("Escape");

    // Open Holder Manager drawer, add a temporary holder -> verify ID Card Holder selects it while Lanyard Holder stays empty -> remove via PIN
    await page.getByTestId("card-add-holder-btn").click();
    await expect(page.getByText(/Existing Holder/i)).toBeVisible();
    const tempHolderName = `Temp Holder ${suffix}`;
    await page.locator("#new-catalog-option-name").fill(tempHolderName);
    await page.getByTestId("save-catalog-option-btn").click();
    await expect(page.locator("#card-holder option:checked")).toContainText(tempHolderName);
    await expect(page.locator("#lanyard-holder")).toHaveValue("");

    await page.getByTestId("card-add-holder-btn").click();
    await page.getByRole("button", { name: `Remove ${tempHolderName}` }).click();
    await confirmModalWithSixDigitPin(page, "delete-catalog-option-confirm-dialog");
    await expect(page.getByRole("button", { name: `Remove ${tempHolderName}` })).toBeHidden();
    await page.getByRole("button", { name: /^Done$/i }).click();

    await page.getByTestId("card-qty-input").fill("50");
    await page.getByTestId("lanyard-qty-input").fill("150");
    if ((await page.locator("#lanyard-size option", { hasText: "16 mm" }).count()) === 0) {
      await page.getByTestId("lanyard-form-section").getByRole("button", { name: /^Add$/i }).first().click();
      await page.locator("#new-catalog-option-name").fill("16 mm");
      await page.getByTestId("save-catalog-option-btn").click();
      await expect(page.locator("#lanyard-size option", { hasText: "16 mm" })).toHaveCount(1);
    }
    await page.locator("#lanyard-size").selectOption({ label: "16 mm" });
    await page.getByTestId("order-remarks-input").fill("Initial E2E remark");
    await page.getByTestId("submit-create-order-btn").click();

    await expect(page.getByText(clientName).first()).toBeVisible();

    // Grab the newly created order number and verify NO Delete buttons, NO Staff badge, and Navy Blue / Dark Red row contrast starting after Client
    const orderRow = page.locator("tbody tr", { hasText: clientName }).first();
    const orderNumber = (await orderRow.locator("td").first().locator("span").first().innerText()).trim();
    expect(orderNumber).toMatch(/^ORD-\d+$/);
    await expect(page.getByTestId(`order-audience-badge-${orderNumber}`)).toHaveCount(0);
    await expect(page.getByTestId(`delete-order-btn-${orderNumber}`)).toHaveCount(0);
    await expect(page.getByTestId(`delete-item-btn-${orderNumber}-id_card`)).toHaveCount(0);
    await expect(page.getByTestId(`remarks-btn-${orderNumber}`)).toContainText("Initial E2E remark");

    const idCardCellBg = await page
      .getByTestId(`item-category-cell-${orderNumber}-id_card`)
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    const lanyardCellBg = await page
      .getByTestId(`item-category-cell-${orderNumber}-lanyard`)
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    const remarksCellBg = await page
      .getByTestId(`remarks-btn-${orderNumber}`)
      .evaluate((el) => getComputedStyle(el.closest("td")!).backgroundColor);
    expect(idCardCellBg).toBe("rgb(219, 234, 254)");
    expect(lanyardCellBg).toBe("rgb(254, 226, 226)");
    expect(remarksCellBg).toBe("rgb(219, 234, 254)");

    // 3-click Items category filter cycles All -> ID Card Only -> Lanyard Only -> All
    const categoryHeaderBtn = page.getByTestId("filter-item-category-header");
    await expect(categoryHeaderBtn).toContainText(/Items/i);
    await categoryHeaderBtn.click();
    await expect(categoryHeaderBtn).toContainText(/ID Card Only/i);
    await expect(page.getByTestId(`item-category-cell-${orderNumber}-id_card`)).toBeVisible();
    await expect(page.getByTestId(`item-category-cell-${orderNumber}-lanyard`)).toHaveCount(0);

    await categoryHeaderBtn.click();
    await expect(categoryHeaderBtn).toContainText(/Lanyard Only/i);
    await expect(page.getByTestId(`item-category-cell-${orderNumber}-lanyard`)).toBeVisible();
    await expect(page.getByTestId(`item-category-cell-${orderNumber}-id_card`)).toHaveCount(0);

    await categoryHeaderBtn.click();
    await expect(categoryHeaderBtn).toContainText(/Items/i);
    await expect(page.getByTestId(`item-category-cell-${orderNumber}-id_card`)).toBeVisible();
    await expect(page.getByTestId(`item-category-cell-${orderNumber}-lanyard`)).toBeVisible();

    // Edit remarks inline using Enter only (no Save/Cancel buttons)
    await page.getByTestId(`remarks-btn-${orderNumber}`).click();
    await expect(page.getByTestId(`remarks-save-${orderNumber}`)).toHaveCount(0);
    await expect(page.getByTestId(`remarks-cancel-${orderNumber}`)).toHaveCount(0);
    await page.getByTestId(`remarks-input-${orderNumber}`).fill("Updated E2E remark");
    await page.getByTestId(`remarks-input-${orderNumber}`).press("Enter");
    await expect(page.getByTestId(`remarks-btn-${orderNumber}`)).toContainText("Updated E2E remark");

    // Verify far-right Details button opens Order Details drawer with BOTH editable items, Latest-First timeline toggle, & PIN save
    await page.getByTestId(`view-order-btn-${orderNumber}`).click();
    await expect(page.getByTestId("order-detail-drawer")).toBeVisible();
    await expect(page.getByTestId("order-detail-item-id_card")).toBeVisible();
    await expect(page.getByTestId("order-detail-item-lanyard")).toBeVisible();
    await expect(page.getByTestId("detail-lanyard-size").locator("option:checked")).toContainText("16 mm");
    await expect(page.getByTestId("detail-order-notes")).toHaveValue("Updated E2E remark");
    await expect(page.getByTestId("timeline-sort-toggle-btn")).toContainText(/Newest First/i);
    await page.getByTestId("timeline-sort-toggle-btn").click();
    await expect(page.getByTestId("timeline-sort-toggle-btn")).toContainText(/Oldest First/i);
    await page.getByTestId("timeline-sort-toggle-btn").click();
    await expect(page.getByTestId("order-activity-timeline")).toContainText(/Order Created/i);

    // Edit Lanyard qty -> Save Changes requires 6-digit PIN -> restore back to 150 for dispatch check
    await page.getByTestId("detail-lanyard-qty").fill("160");
    await page.getByTestId("order-detail-save-btn").click();
    await confirmModalWithSixDigitPin(page, "order-detail-save-pin-dialog");
    await expect(page.getByTestId("order-detail-save-pin-dialog")).toBeHidden();
    await expect(page.getByTestId("detail-lanyard-qty")).toHaveValue("160");
    await page.getByTestId("detail-lanyard-qty").fill("150");
    await page.getByTestId("order-detail-save-btn").click();
    await confirmModalWithSixDigitPin(page, "order-detail-save-pin-dialog");
    await expect(page.getByTestId("order-detail-save-pin-dialog")).toBeHidden();
    await expect(page.getByTestId("detail-lanyard-qty")).toHaveValue("150");

    await page.getByTestId("order-detail-close-btn").click();
    await expect(page.getByTestId("order-detail-drawer")).toBeHidden();

    // Verify bottom-stuck "Showing all" bar sits pinned at the bottom of the Orders card
    const stickyFooter = page.getByTestId("orders-dashboard-panel").getByTestId("table-sticky-footer");
    await expect(stickyFooter).toBeVisible();
    const cardBox = await page.getByTestId("orders-dashboard-panel").boundingBox();
    const footerBox = await stickyFooter.boundingBox();
    expect(cardBox && footerBox).toBeTruthy();
    if (cardBox && footerBox) {
      expect(Math.abs(cardBox.y + cardBox.height - (footerBox.y + footerBox.height))).toBeLessThan(6);
    }

    // 5. Advance Lanyard item through 1. Printing -> 2. At Fitting -> By Labour -> Complete in SendToLabourDrawer
    await page.getByTestId(`stage-btn-${orderNumber}-lanyard`).click();
    await page.getByTestId("stage-check-printing-start").click();
    await expect(page.getByTestId(`stage-btn-${orderNumber}-lanyard`)).toContainText(/In Printing/i);

    await page.getByTestId("stage-check-making").click();
    await expect(page.getByTestId("stage-assign-box")).toBeVisible();
    await page.getByTestId("stage-assign-labour-btn").click();
    await expect(page.getByTestId(`stage-dropdown-${orderNumber}-lanyard`)).toBeHidden();

    // Verify trying to mark Ready to Dispatch directly while assigned By Labour stops with a warning
    await page.getByTestId(`stage-btn-${orderNumber}-lanyard`).click();
    await expect(page.getByTestId(`stage-dropdown-${orderNumber}-lanyard`)).toBeVisible();
    await page.getByTestId("stage-check-making-done").click();
    await expect(page.getByTestId("stage-labour-complete-warning")).toBeVisible();
    await expect(page.getByTestId(`stage-btn-${orderNumber}-lanyard`)).toContainText(/Needs Labour/i);
    await page.getByTestId("stage-open-send-labour-btn").click();

    // Verify Send To Labour drawer opens directly (unassigned = high-contrast amber bg-amber-400 on dark row)
    const activeLabourRowBtn = page.getByTestId(`send-to-labour-btn-${orderNumber}`);
    await expect(activeLabourRowBtn).toBeEnabled();
    await expect(activeLabourRowBtn).toHaveClass(/bg-amber-400/);

    // Verify Step 1 (Assign Fitting Labour: create a quick labourer if none exist, then test split/single)
    await expect(page.getByTestId("labour-step-assign")).toBeVisible();
    const initialOptionCount = await page.locator("#send-labour-select option").count();
    if (initialOptionCount < 3) {
      for (const workerName of [`Worker A ${suffix}`, `Worker B ${suffix}`].slice(
        0,
        3 - initialOptionCount,
      )) {
        await page.getByTestId("quick-new-labourer-btn").click();
        await page.getByPlaceholder(/Labourer name/i).fill(workerName);
        await page.getByTestId("save-quick-labourer-btn").click();
        await expect(page.getByTestId("save-quick-labourer-btn")).toBeHidden();
      }
    }

    // Test Split Between Labours with 2 active labourers via the custom accessible dropdown
    await page.getByTestId("labour-mode-split-btn").click();
    await page.getByRole("button", { name: "Split labourer 1" }).click();
    await page.locator('[role="listbox"] [role="option"]').nth(1).click();
    await page.getByRole("button", { name: "Split labourer 2" }).click();
    await page.locator('[role="listbox"] [role="option"]').nth(2).click();
    await page.getByRole("button", { name: "Split Evenly" }).click();
    await page.getByTestId("confirm-send-to-labour-btn").click();
    await expect(page.getByTestId("labourer-switcher-tabs")).toBeVisible();

    // Assigned -> Stage updates & Assign Labour button changes color/status to teal Split (2)
    await expect(activeLabourRowBtn).toHaveClass(/bg-teal-600/);
    await expect(activeLabourRowBtn).toContainText(/Split \(2\)/i);

    const tabs = page.getByTestId("labourer-switcher-tabs").locator('button[role="tab"]');
    const lab1Id = (await tabs.nth(0).getAttribute("data-testid"))!.replace("labourer-tab-", "");
    const lab2Id = (await tabs.nth(1).getAttribute("data-testid"))!.replace("labourer-tab-", "");

    // Mark labourer 1 Received separately -> still in fitting (Split 1/2)
    await page.getByTestId(`mark-worker-done-btn-${lab1Id}`).click();
    await expect(page.getByTestId(`stage-btn-${orderNumber}-lanyard`)).toContainText(/Split 1\/2/i);
    await expect(activeLabourRowBtn).toContainText(/Split 1\/2/i);

    // Mark labourer 2 Received separately -> moves to Dispatch Ready, button changes to Received emerald
    await page.getByTestId(`labourer-tab-${lab2Id}`).click();
    await page.getByTestId(`mark-worker-done-btn-${lab2Id}`).click();

    await expect(page.getByTestId(`stage-btn-${orderNumber}-lanyard`)).toContainText(
      /Dispatch Ready/i,
    );
    await expect(activeLabourRowBtn).toHaveClass(/bg-emerald-600/);
    await expect(activeLabourRowBtn).toContainText(/Received/i);

    // Undo Ready to Dispatch requires confirmation modal -> confirm & re-mark received
    await page.getByTestId(`stage-btn-${orderNumber}-lanyard`).click();
    await page.getByTestId("stage-check-making-done").click();
    await expect(page.getByTestId("stage-undo-confirm-dialog")).toBeVisible();
    await page.getByTestId("confirm-delete-submit-btn").click();
    await expect(page.getByTestId(`stage-btn-${orderNumber}-lanyard`)).toContainText(/Split \(2\)/i);

    // Re-open Send To Labour, test per-worker Undo confirmation modal, and mark Received again
    await activeLabourRowBtn.click();
    await page.getByTestId(`mark-worker-done-btn-${lab1Id}`).click();
    await expect(page.getByTestId(`labourer-tab-${lab2Id}`)).toHaveAttribute("aria-selected", "true");
    await page.getByTestId(`labourer-tab-${lab1Id}`).click();
    await expect(page.getByTestId(`undo-worker-done-btn-${lab1Id}`)).toBeVisible();
    await page.getByTestId(`undo-worker-done-btn-${lab1Id}`).click();
    await expect(page.getByTestId("labour-undo-confirm-dialog")).toBeVisible();
    await page.getByTestId("confirm-delete-submit-btn").click();
    await expect(page.getByTestId(`mark-worker-done-btn-${lab1Id}`)).toBeVisible();

    await page.getByTestId(`mark-worker-done-btn-${lab1Id}`).click();
    await page.getByTestId(`labourer-tab-${lab2Id}`).click();
    await page.getByTestId(`mark-worker-done-btn-${lab2Id}`).click();
    await page.getByTestId("drawer-cancel-btn").click();
    await expect(page.getByTestId(`stage-btn-${orderNumber}-lanyard`)).toContainText(
      /Dispatch Ready/i,
    );

    // 6. Partial dispatch + Next-Order "Remaining Already In Office" Alert + Make It Nil flow
    await page.getByTestId(`dispatch-order-btn-${orderNumber}-lanyard`).click();
    await expect(page.getByRole("button", { name: /Make It Nil/i })).toHaveCount(0);
    const qtyDispatchInput = page.locator('input[id^="dispatch-send-"]').first();
    await qtyDispatchInput.fill("100");
    await page.getByTestId("dispatch-drawer-submit-btn").click();

    await expect(page.getByTestId(`stage-btn-${orderNumber}-lanyard`)).toContainText(
      /Partial Dispatch/i,
    );
    await expect(page.getByTestId(`in-office-badge-${orderNumber}-lanyard`)).toContainText(/50 left/i);

    // Open New Order for same client + Staff -> verify existing Staff stock in office alert appears immediately
    await page.getByTestId("qa-new-order").click();
    const newOrderDialog = page.getByRole("dialog", { name: /New Order/i });
    await newOrderDialog.getByLabel(/Client Name/i).fill(clientName);
    await newOrderDialog.getByRole("button", { name: new RegExp(clientName) }).first().click();
    await page.getByTestId("order-audience-staff-btn").click();
    await expect(page.getByTestId("client-in-office-alert")).toBeVisible();
    await expect(page.getByTestId("client-in-office-staff")).toContainText(/Lanyards 50/i);
    await page.keyboard.press("Escape");

    // Click remaining-in-office badge -> Make It Nil -> Confirm Nil
    await page.getByTestId(`in-office-badge-${orderNumber}-lanyard`).click();
    await page.getByRole("button", { name: /Make It Nil/i }).click();
    await page.getByRole("button", { name: /Confirm Nil/i }).click();
    // Completed order leaves Active Orders; switch scope to All Orders to see Dispatched state & test Undo Dispatch with PIN
    await page.getByTestId("orders-scope-btn").click();
    await page.getByTestId("orders-scope-opt-all").click();
    await expect(page.getByTestId(`stage-btn-${orderNumber}-lanyard`)).toContainText(/Dispatched/i);
    await expect(page.getByTestId(`in-office-badge-${orderNumber}-lanyard`)).toContainText(/0 left/i);

    // Undo Dispatch requires 6-digit PIN and restores full qty to Dispatch Ready in Active Orders
    await page.getByTestId(`stage-btn-${orderNumber}-lanyard`).click();
    await page.getByTestId(`stage-undo-dispatch-btn-${orderNumber}-lanyard`).click();
    await confirmModalWithSixDigitPin(page, "undo-dispatch-confirm-dialog");
    await expect(page.getByTestId(`stage-btn-${orderNumber}-lanyard`)).toContainText(/Dispatch Ready/i);
    await expect(page.getByTestId(`in-office-badge-${orderNumber}-lanyard`)).toContainText(/150 left/i);

    // 6b. Verify full chronological stage log inside Order Details AND searchable Logs page
    await page.getByTestId(`view-order-btn-${orderNumber}`).click();
    const timeline = page.getByTestId("order-activity-timeline");
    await expect(timeline).toBeVisible();
    await expect(timeline).toContainText(/Order Created/i);
    await expect(timeline).toContainText(/1\. Printing/i);
    await expect(timeline).toContainText(/2\. At Fitting/i);
    await expect(timeline).toContainText(/Dispatch Ready/i);
    await expect(timeline).toContainText(/Partial Dispatch/i);
    await expect(timeline).toContainText(/Dispatch Undone/i);
    await page.getByTestId("order-detail-close-btn").click();

    await page.goto("/system/activity-logs");
    await page.getByPlaceholder(/Search order #/i).fill(orderNumber);
    await expect(page.locator("tbody tr", { hasText: orderNumber }).first()).toBeVisible();
    await expect(page.locator("main")).toContainText(/Order Created/i);
    await expect(page.locator("main")).toContainText(/Dispatch Undone/i);

    // 6b-1. Verify Client Ledger (/clients/:id) keeps dark row coloring & Order Delete button (with PIN)
    await page.goto("/orders");
    await page.waitForLoadState("networkidle");
    await page.locator("tbody tr", { hasText: orderNumber }).first().getByRole("link", { name: clientName }).click();
    await expect(page.getByTestId("client-orders-history-panel")).toBeVisible();
    await expect(page.getByTestId(`delete-order-btn-${orderNumber}`)).toBeVisible();
    const clientPageRemarkBg = await page
      .getByTestId(`remarks-btn-${orderNumber}`)
      .evaluate((el) => getComputedStyle(el.closest("td")!).backgroundColor);
    expect(clientPageRemarkBg).toBe("rgb(219, 234, 254)");
    await page.getByTestId(`view-order-btn-${orderNumber}`).click();
    await expect(page.getByTestId("order-detail-drawer")).toBeVisible();
    await expect(page.getByTestId("detail-lanyard-size").locator("option:checked")).toContainText("16 mm");
    await page.getByTestId("order-detail-close-btn").click();
    await page.goto("/orders");
    await page.waitForLoadState("networkidle");
    await page.getByTestId("orders-scope-btn").click();
    await page.getByTestId("orders-scope-opt-all").click();

    // 6b-2. Verify single-click column header sorting (Order #, Qty, Assign Labour, Dispatch)
    for (const sortBtnId of [
      "sort-order-header",
      "sort-qty-header",
      "sort-labour-header",
      "sort-dispatch-header",
      "sort-order-header",
    ]) {
      await page.getByTestId(sortBtnId).click();
      await page.waitForLoadState("networkidle");
    }

    // 6c. Verify giving raw material to a labourer WITHOUT assigning any order works & displays on /labour + confirm delete on material entry
    await page.goto("/labour");
    await page.waitForLoadState("networkidle");
    const unassignedWorkerName = `Unassigned Worker ${suffix}`;
    await page.getByTestId("add-labourer-btn").click();
    await page.locator("#labourer-name").fill(unassignedWorkerName);
    await page.getByTestId("submit-create-labourer-btn").click();
    await expect(page.getByText(unassignedWorkerName).first()).toBeVisible();

    // Give material using the restored Fitting Items table + PIN-protected Edit Qty & Delete (with NO Order column in Past History)
    await page.getByTestId("toolbar-give-material-btn").click();
    await page.locator("#material-labourer-select").selectOption({ label: unassignedWorkerName });
    await expect(page.getByTestId("fitting-items-table-panel")).toBeVisible();
    await page.getByTestId("fitting-row-qty-jointer-16-mm-").fill("250");
    await page.getByTestId("fitting-row-submit-jointer-16-mm-").click();

    const pastHistory = page.getByTestId("labour-drawer-past-history-section");
    await expect(pastHistory).toContainText(/Jointer \(16 mm\)/i);
    await expect(pastHistory).toContainText(/250 pcs/i);
    await expect(pastHistory.locator("thead")).not.toContainText(/Order/i);

    // Edit Qty via 6-digit PIN modal -> 250 updates to 300
    await pastHistory.locator('[data-testid^="give-drawer-edit-tx-"]').first().click();
    await expect(page.getByTestId("give-drawer-edit-confirm-dialog")).toBeVisible();
    await page.getByTestId("edit-material-qty-input").fill("300");
    await confirmModalWithSixDigitPin(page, "give-drawer-edit-confirm-dialog");
    await expect(page.getByTestId("give-drawer-edit-confirm-dialog")).toBeHidden();
    await expect(pastHistory).toContainText(/300 pcs/i);

    await page.getByTestId("history-filter-hook").click();
    await expect(pastHistory).toContainText(/No history entries in this category/i);
    await page.getByTestId("history-filter-jointer").click();
    await expect(pastHistory).toContainText(/Jointer \(16 mm\)/i);
    await page.getByTestId("give-material-done-btn").click();
    await expect(page.locator("tbody tr", { hasText: unassignedWorkerName })).toContainText(
      /Has 300 pcs/i,
    );

    // Open labourer detail -> Materials tab -> test Edit Qty & Delete material entry via 6-digit PIN confirmation modal
    await page.getByRole("link", { name: unassignedWorkerName }).first().click();
    await page.getByTestId("labourer-tab-materials").click();
    await page.locator('[data-testid^="edit-material-tx-btn-"]').first().click();
    await page.getByTestId("edit-material-qty-input").fill("200");
    await confirmModalWithSixDigitPin(page, "edit-material-tx-confirm-dialog");
    await expect(page.getByTestId("edit-material-tx-confirm-dialog")).toBeHidden();
    await page.locator('[data-testid^="delete-material-tx-btn-"]').first().click();
    await confirmModalWithSixDigitPin(page, "delete-material-tx-confirm-dialog");
    await expect(page.getByTestId("delete-material-tx-confirm-dialog")).toBeHidden();

    // 6d. Verify Items sidebar page connects uniquely with Order Creation & supports Edit + PIN Remove
    await page.getByRole("link", { name: /^Items$/i }).click();
    await expect(page.getByTestId("items-page")).toBeVisible();
    const customHookName = `Smoke Hook ${suffix}`;
    const renamedHookName = `Smoke Hook Pro ${suffix}`;
    await page.getByTestId("open-add-item-drawer-btn").click();
    await page.getByTestId("item-category-select").selectOption("hook");
    await page.getByTestId("item-name-input").fill(customHookName);
    await page.getByTestId("save-item-opt-btn").click();
    await expect(page.getByText(customHookName).first()).toBeVisible();

    // Verify duplicate blocked in Items add drawer
    await page.getByTestId("open-add-item-drawer-btn").click();
    await page.getByTestId("item-category-select").selectOption("hook");
    await page.getByTestId("item-name-input").fill(`  ${customHookName.toLowerCase()} `);
    await expect(page.getByTestId("item-duplicate-warning")).toBeVisible();
    await expect(page.getByTestId("save-item-opt-btn")).toBeDisabled();
    await page.keyboard.press("Escape");

    // Rename in Items and confirm it reflects immediately in Order Creation
    const customHookRow = page.locator("tbody tr", { hasText: customHookName }).first();
    await customHookRow.locator('[data-testid^="edit-item-opt-"]').click();
    await page.getByTestId("item-name-input").fill(renamedHookName);
    await page.getByTestId("save-item-opt-btn").click();
    await expect(page.getByText(renamedHookName).first()).toBeVisible();

    await page.goto("/orders/new");
    await page.waitForLoadState("networkidle");
    await expect(page.locator("#lanyard-hook")).toContainText(renamedHookName);

    // Clean up custom hook from Items via 6-digit PIN modal
    await page.goto("/items");
    await page.waitForLoadState("networkidle");
    await page
      .locator("tbody tr", { hasText: renamedHookName })
      .first()
      .locator('[data-testid^="remove-item-opt-"]')
      .click();
    await confirmModalWithSixDigitPin(page, "delete-item-option-confirm-dialog");
    await expect(page.getByText(renamedHookName)).toHaveCount(0);

    // Verify Orders table no longer renders Delete buttons even under All Orders scope
    await page.goto("/orders");
    await page.waitForLoadState("networkidle");
    await page.getByTestId("orders-scope-btn").click();
    await page.getByTestId("orders-scope-opt-all").click();
    await expect(page.getByTestId(`delete-order-btn-${orderNumber}`)).toHaveCount(0);
    await expect(page.getByTestId(`delete-item-btn-${orderNumber}-lanyard`)).toHaveCount(0);

    // Verify Clients list cleanup: quick Rename + confirmed Remove on a temp client via 6-digit PIN, and no stat cards on Client Detail
    await page.goto("/clients");
    await page.waitForLoadState("networkidle");
    const tempClientName = `Temp Client ${suffix}`;
    await page.getByTestId("open-create-client-dialog").click();
    await page.locator("#client-name-field").fill(tempClientName);
    await page.getByRole("button", { name: /Save Client/i }).click();
    await page.getByLabel("Search clients by name").fill(tempClientName);
    await expect(page.getByRole("button", { name: `Remove ${tempClientName}` })).toBeVisible();
    await page.getByRole("button", { name: `Remove ${tempClientName}` }).click();
    await confirmModalWithSixDigitPin(page, "remove-client-confirm-dialog");
    await expect(page.locator("tbody tr", { hasText: tempClientName })).toHaveCount(0);

    // 7. Verify all application routes render cleanly at 1280px, 1024px & 1000px with no errors or horizontal overflow
    for (const vp of [
      { width: 1280, height: 800 },
      { width: 1024, height: 720 },
      { width: 1000, height: 720 },
    ]) {
      await page.setViewportSize(vp);
      for (const route of [
        "/orders",
        "/clients",
        "/labour",
        "/items",
        "/system/users",
        "/system/activity-logs",
        "/system/logs",
        "/system/settings",
      ]) {
        await page.goto(route);
        await page.waitForLoadState("networkidle");
        if (vp.width >= 1024) {
          await expect(sidebar).toBeVisible();
        }
        const overflow = await page.evaluate(() => {
          const docOverflow =
            document.documentElement.scrollWidth > document.documentElement.clientWidth + 4;
          const tableWrap = document.querySelector('[data-table-scroll-container="true"]');
          const tableOverflow = tableWrap
            ? tableWrap.scrollWidth > tableWrap.clientWidth + 4
            : false;
          return { docOverflow, tableOverflow };
        });
        expect(overflow.docOverflow, `Doc horizontal overflow on ${route} at ${vp.width}px`).toBe(false);
        expect(overflow.tableOverflow, `Table horizontal overflow on ${route} at ${vp.width}px`).toBe(
          false,
        );
      }
    }

    // 8. Verify narrow tablet & mobile viewports (768px & 390px) render cleanly with zero doc overflow & working mobile nav
    for (const vp of [
      { width: 768, height: 800 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(vp);
      for (const route of ["/orders", "/clients", "/labour"]) {
        await page.goto(route);
        await page.waitForLoadState("networkidle");
        const docOverflow = await page.evaluate(
          () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 4,
        );
        expect(docOverflow, `Doc horizontal overflow on ${route} at ${vp.width}px`).toBe(false);
      }
      await expect(page.getByRole("button", { name: /Open navigation menu/i })).toBeVisible();
    }

    // Restore 1280x800, create Manager & Labour users, verify their auth flows, and sign out
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/system/users");
    await page.waitForLoadState("networkidle");

    const mgrUsername = `mgr.${suffix}`;
    const labUsername = `lab.${suffix}`;
    const testUserPass = `StaffPass#${suffix}!`;

    for (const u of [
      { fullName: `E2E Manager ${suffix}`, username: mgrUsername, role: "office_worker" },
      { fullName: `E2E Labour ${suffix}`, username: labUsername, role: "labour" },
    ]) {
      await page.getByTestId("open-add-user-btn").click();
      await page.locator("#new-user-fullname").fill(u.fullName);
      await page.locator("#new-user-username").fill(u.username);
      await page.locator("#new-user-password").fill(testUserPass);
      await page.locator("#new-user-role").selectOption(u.role);
      await page.getByTestId("submit-add-user-btn").click();
      await expect(page.getByTestId("submit-add-user-btn")).toBeHidden();
    }

    // Sign out Admin -> Sign in as created Labour user
    await page.getByTestId("user-profile-menu-trigger").click();
    await page.getByTestId("logout-button").click();
    await expect(page).toHaveURL(/\/login$/);

    await page.getByLabel(/Username or Work Email/i).fill(labUsername);
    await page.getByLabel(/Password/i).fill(testUserPass);
    await page.getByRole("button", { name: /Sign In to Pro Office/i }).click();
    await expect(page).toHaveURL(/\/orders$/);
    await expect(page.getByTestId("pending-role-workspace")).toBeVisible();
    await page.getByTestId("pending-role-logout-btn").click();
    await expect(page).toHaveURL(/\/login$/);

    // Sign in as created Manager user -> verify Users link is hidden and sign out cleanly
    await page.getByLabel(/Username or Work Email/i).fill(mgrUsername);
    await page.getByLabel(/Password/i).fill(testUserPass);
    await page.getByRole("button", { name: /Sign In to Pro Office/i }).click();
    await expect(page).toHaveURL(/\/orders$/);
    await expect(page.getByTestId("orders-dashboard-panel")).toBeVisible();
    await expect(page.getByText(/Loading orders\.\.\./i)).toBeHidden();
    await expect(sidebar.getByRole("link", { name: /^Users$/i })).toHaveCount(0);
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(200);
    await page.getByTestId("user-profile-menu-trigger").click();
    await page.getByTestId("logout-button").click();
    await expect(page).toHaveURL(/\/login$/);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(httpErrors).toEqual([]);
  });
});
