import path from "node:path";
import { expect, test } from "@playwright/test";

const ARTIFACT_DIR =
  "C:/Users/roshan/.gemini/antigravity/brain/7273e8e3-1c25-4084-8650-378a806dab61";

test.describe("Pro Office Phase 3 End-to-End Browser Smoke Suite", () => {
  test("creates multi-item order, executes independent ID card and lanyard production workflows, captures screenshots, and verifies replacement production", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });

    const uniqueSchoolName = `ABC Public School ${Date.now().toString().slice(-5)}`;

    // 1. Visiting protected route redirects to /login
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/login$/);

    // 2. Sign in as System Administrator
    await page.getByLabel(/Username or Work Email/i).fill("admin");
    await page.getByLabel(/Password/i).fill("AdarshPhase1Admin#2026");
    await page.getByRole("button", { name: /Sign In to Pro Office/i }).click();

    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(
      page.getByText("Recent Orders"),
    ).toBeVisible();

    // 3. Create Order (Student ID Cards 1,000 + School Lanyards 16mm 1,000)
    await page.getByRole("link", { name: /^Orders$/i }).first().click();
    await page.getByTestId("create-order-button").click();
    await page.getByLabel(/Client Name/i).fill(uniqueSchoolName);

    // ID Card form: 1,000
    await page.getByTestId("card-qty-input").fill("1000");

    // Lanyard form: 1,000 (16 mm)
    await page.getByTestId("lanyard-qty-input").fill("1000");
    await page.locator("#lanyard-size").selectOption({ label: "16 mm" });

    await page.getByTestId("submit-create-order-btn").click();
    await expect(page).toHaveURL(/\/orders\/[0-9a-f-]+$/);
    await expect(page.getByText("1,000").first()).toBeVisible();

    // 4. Open Lanyard Production inline tab inside Order Detail (Line 2)
    await page.getByTestId("open-production-job-2").click();
    await expect(page).toHaveURL(/\/orders\/[0-9a-f-]+\?tab=production/);
    await expect(page.getByTestId("lanyard-batch-calculator-panel")).toBeVisible();

    // Verify Lanyard Batch Calculator displays ceil(1000/30) = 34 batches, 1,020 pcs, 20 surplus
    const calcPanel = page.getByTestId("lanyard-batch-calculator-panel");
    await expect(calcPanel).toContainText("30 pcs / batch");
    await expect(calcPanel).toContainText("34 batches");
    await expect(calcPanel).toContainText("1,020 pcs");
    await expect(calcPanel).toContainText("20 pcs");

    // Step 1: Printing (no Design step; record Lanyard Printing Run: 34 batches = 1,020 gross, 5 rejected waste = 1,015 good)
    await expect(page.getByTestId("record-printing-run-btn")).toBeEnabled();
    await page.locator("#run-rejected-qty").fill("5");
    await page.getByTestId("record-printing-run-btn").click();
    await expect(page.getByText("1,015").first()).toBeVisible();

    // Capture screenshot of Lanyard Production inline workspace
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "phase3_lanyard_production_detail.png"),
      fullPage: true,
    });

    // Step 2: Making (click Assign -> By Labour -> Mark Done)
    await page.getByTestId("panel-making-assign-btn").click();
    await page.getByTestId("panel-assign-labour-btn").click();
    await page.getByTestId("making-complete-panel-btn").click();

    // 5. Verify Order Stage & close Line 3 details drawer before opening Line 1
    await page.getByRole("button", { name: "Close drawer" }).click();
    await expect(page.getByText("At Making").first()).toBeVisible();

    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(500);

    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "order_table_checklist_view.png"),
      fullPage: true,
    });

    await page.getByTestId("open-production-job-1").click();
    await expect(page.getByTestId("record-printing-run-btn")).toBeEnabled();

    // Batch 1: 400 cards
    await page.locator("#run-actual-qty").fill("400");
    await page.getByTestId("record-printing-run-btn").click();
    await expect(page.getByText("Partially Printed").first()).toBeVisible();

    // Batch 2: 600 cards (reaching 1,000 required)
    await page.locator("#run-actual-qty").fill("600");
    await page.getByTestId("record-printing-run-btn").click();

    // Step 2 Making (click Assign -> In Office -> Done)
    await page.getByTestId("panel-making-assign-btn").click();
    await page.getByTestId("panel-assign-office-btn").click();
    await page.getByTestId("making-complete-panel-btn").click();
    await expect(page.getByText(/Ready for Dispatch/i).first()).toBeVisible();

    // Capture screenshot of ID Card Production Detail with multiple printing runs
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "phase3_id_card_production_detail.png"),
      fullPage: true,
    });

    // 6. Verify backward-compatible Production Queue permalink still resolves
    await page.goto("/production");
    await expect(page).toHaveURL(/\/production$/);
    await expect(
      page.getByRole("heading", { name: "Production Management" }),
    ).toBeVisible();
    await expect(page.getByText("ID Cards").first()).toBeVisible();
    await expect(page.getByText("Lanyards").first()).toBeVisible();

    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "phase3_production_dashboard.png"),
      fullPage: true,
    });

    // 7. Sign out cleanly
    await page.getByTestId("user-profile-menu-trigger").click();
    await page.getByTestId("logout-button").click();
    await expect(page).toHaveURL(/\/login$/);

    expect(consoleErrors).toEqual([]);
  });
});
