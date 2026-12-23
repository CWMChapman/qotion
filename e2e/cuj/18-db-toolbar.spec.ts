import { expect, test } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test.describe("CUJ-18 database toolbar", () => {
  test("renders sample toolbar controls, creates a row via New, and toggles the chip bar only when filters exist", async ({
    page,
    context,
  }) => {
    const user = await signIn(context, { email: uniqueEmail("cuj18"), name: "Toolbar Tester" });
    await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);

    const newPageBtn = page.getByRole("button", { name: "New page in General" });
    await expect(newPageBtn).toBeVisible();
    await newPageBtn.click();
    await expect(page).toHaveURL(new RegExp(`/u/${user.accountIndex}/w/${user.slug}/p/.+`));

    const editor = page.locator('.bn-editor[contenteditable="true"]');
    await expect(editor).toBeVisible({ timeout: 15_000 });
    await editor.click();
    await page.keyboard.type("/database");
    const dbOption = page.getByRole("option", { name: /Full-page database/i }).first();
    await expect(dbOption).toBeVisible();
    const dbCreated = page.waitForResponse(
      (res) => res.request().method() === "POST" && res.url().includes("/collections") && res.ok(),
    );
    await dbOption.click();
    await dbCreated;

    await expect(page.getByRole("tab", { name: "Table" })).toBeVisible();
    const dbUrl = page.url();

    // 1. Assert toolbar controls and absence of stray bubbles / + Property.
    const tools = page.locator(".view-tools");
    await expect(tools.getByRole("button", { name: "Filter" })).toBeVisible();
    await expect(tools.getByRole("button", { name: "Sort" })).toBeVisible();
    await expect(tools.getByRole("button", { name: "Automations" })).toHaveCount(0);
    await expect(tools.getByRole("button", { name: "Search" })).toBeVisible();
    await expect(tools.getByRole("button", { name: "More" })).toBeVisible();
    await expect(tools.getByRole("button", { name: "New", exact: true })).toBeVisible();

    await expect(page.getByRole("button", { name: "+ Property" })).toBeVisible();
    await expect(page.getByRole("button", { name: "View options" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Add view" })).toBeVisible();

    // Chip bar is hidden when the view has no filters or sorts.
    await expect(page.locator(".filter-bar")).toHaveCount(0);

    // 2. Click New and assert a row is created.
    const rowCreated = page.waitForResponse(
      (res) => res.request().method() === "POST" && res.url().includes("/rows") && res.ok(),
    );
    await tools.getByRole("button", { name: "New", exact: true }).click();
    await rowCreated;

    await page.goto(dbUrl);
    await expect(page.locator(".table .t-row:not(.t-head)")).toHaveCount(1);
    await expect(page.locator(".t-count")).toContainText("1");

    // 3. Add a filter -> chip bar appears; clear the filter -> chip bar disappears.
    await tools.getByRole("button", { name: "Filter" }).click();
    const filterBar = page.locator(".filter-bar");
    await expect(filterBar).toBeVisible();

    const viewSavedAdd = page.waitForResponse(
      (res) => res.request().method() === "PUT" && res.url().includes("/views/") && res.ok(),
    );
    await page.getByRole("menuitem", { name: "Name", exact: true }).click();
    await viewSavedAdd;
    await expect(filterBar.getByRole("button", { name: /1 rule/ })).toBeVisible();

    const viewSavedClear = page.waitForResponse(
      (res) => res.request().method() === "PUT" && res.url().includes("/views/") && res.ok(),
    );
    await page.getByRole("button", { name: "Remove rule" }).click();
    await viewSavedClear;
    await expect(page.locator(".filter-bar")).toHaveCount(0);

    // 4. Calendar and board toolbars have no "+ Property".
    for (const view of ["Calendar", "Board"]) {
      await page.getByRole("button", { name: "Add view" }).click();
      await page.getByRole("menuitem", { name: view }).click();
      await expect(page.getByRole("tab", { name: view, selected: true })).toBeVisible();
      await expect(tools.getByRole("button", { name: "Filter" })).toBeVisible();
      await expect(page.locator(".view-bar").getByRole("button", { name: "+ Property" })).toHaveCount(0);
    }
  });
});
