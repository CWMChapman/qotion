// CUJ 5: the Person property: add, assign, edit, filter, sort, clear, rename, delete + undo, and the assignment notice.
import { type Locator, type Page, devices, expect, test } from "@playwright/test";
import { cell, header, makeDb, pick, rowProp, rows, saved, title, titles } from "./cuj05-helpers.ts";

test.use({ actionTimeout: 20_000, timezoneId: "America/Los_Angeles" });
test.describe.configure({ timeout: 180_000 });

const editor = (page: Page) => page.locator(".person-editor");
const chips = (scope: Locator) => scope.locator(".person-chip");

async function choose(page: Page, value: Locator, name: string): Promise<void> {
  await value.locator(".editable").click();
  const stored = saved(page, "PATCH", /\/rows\//);
  await editor(page).locator(".menu-item").filter({ hasText: name }).click();
  await stored;
}

test.describe("desktop", () => {
  test.use({ viewport: { width: 1600, height: 900 } });

  test("assign people, see them live, filter, sort, rename, delete and undo", async ({ browser, page, context }) => {
    const db = await makeDb(browser, context);
    const name = db.ids["Name"] ?? "";
    const first = await db.row({ [name]: title("r1") });
    await db.row({ [name]: title("r2") });
    await page.goto(db.url);
    await expect(rows(page)).toHaveCount(2, { timeout: 30_000 });
    const other = await db.second();
    await expect(rows(other)).toHaveCount(2, { timeout: 30_000 });

    await page.getByRole("button", { name: "+ Property" }).click();
    const viewSaved = saved(page, "PUT", /\/views\/|\/properties/);
    await page.locator(".prop-editor__type-menu").getByRole("button", { name: "Person", exact: true }).click();
    await viewSaved;
    await expect(header(page, "Person")).toBeVisible();

    await choose(page, await cell(page, "Person"), "Props Member");
    await page.keyboard.press("Escape");
    await expect(await cell(page, "Person")).toContainText("Props Member");
    await expect(await cell(other, "Person")).toContainText("Props Member", { timeout: 30_000 });

    // The row page: add myself, remove the other.
    await page.goto(db.rowUrl(first));
    const value = rowProp(page, "Person");
    await expect(chips(value)).toHaveCount(1, { timeout: 30_000 });
    await choose(page, value, "Props Owner");
    const removed = saved(page, "PATCH", /\/rows\//);
    await editor(page).getByRole("button", { name: "Remove Props Member" }).click();
    await removed;
    await page.keyboard.press("Escape");
    await expect(chips(value)).toHaveText([/Props Owner/]);

    // Filter "contains Me", then sort.
    await page.goto(db.url);
    await expect(rows(page)).toHaveCount(2, { timeout: 30_000 });
    await page.locator(".view-tools").getByRole("button", { name: "Filter" }).click();
    await expect(page.locator(".filter-bar")).toBeVisible();
    const add = page.locator(".popover").getByRole("menuitem", { name: "Person", exact: true });
    if (!(await add.isVisible())) await page.locator(".filter-bar").getByRole("button", { name: "Filter", exact: true }).click();
    await add.click();
    await expect(page.locator(".rule-edit")).toHaveCount(1);
    await expect(page.locator(".rule-edit")).toContainText("contains");
    const filtered = saved(page, "PUT", /\/views\//);
    await pick(page, "Person", "Me");
    await filtered;
    await expect.poll(() => titles(page), { timeout: 20_000 }).toEqual(["r1"]);
    const unfiltered = saved(page, "PUT", /\/views\//);
    await pick(page, "Condition", "is empty");
    await unfiltered;
    await expect.poll(() => titles(page), { timeout: 20_000 }).toEqual(["r2"]);
    const cleared = saved(page, "PUT", /\/views\//);
    await page.getByRole("button", { name: "Remove rule" }).click();
    await cleared;
    await expect(rows(page)).toHaveCount(2);
    await page.keyboard.press("Escape");

    await header(page, "Person").click();
    const sorted = saved(page, "PUT", /\/views\//);
    await page.getByRole("menuitem", { name: "Sort descending" }).click();
    await sorted;
    await expect.poll(() => titles(page)).toEqual(["r1", "r2"]);

    // Clear, then put a value back for the undo check.
    await (await cell(page, "Person")).locator(".editable").click();
    const emptied = saved(page, "PATCH", /\/rows\//);
    await editor(page).getByRole("button", { name: "Remove Props Owner" }).click();
    await emptied;
    await page.keyboard.press("Escape");
    await expect(chips(await cell(page, "Person"))).toHaveCount(0);
    await choose(page, await cell(page, "Person"), "Props Member");
    await page.keyboard.press("Escape");

    await header(page, "Person").click();
    await page.getByRole("textbox", { name: "Rename property" }).fill("Owner");
    const renamed = saved(page, "PUT", /\/properties\//);
    await page.keyboard.press("Enter");
    await renamed;
    await expect(header(other, "Owner")).toBeVisible({ timeout: 30_000 });

    await header(page, "Owner").click();
    await page.getByRole("menuitem", { name: "Delete property" }).click();
    const gone = saved(page, "DELETE", /\/properties\//);
    await page.getByRole("dialog", { name: "Delete property?" }).getByRole("button", { name: "Delete" }).click();
    await gone;
    await expect(header(page, "Owner")).toHaveCount(0);
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(header(page, "Owner")).toBeVisible({ timeout: 10_000 });
    await expect(await cell(page, "Owner")).toContainText("Props Member");

    // The assignee is told, and the entry opens the row.
    await other.reload();
    const sidebar = other.getByRole("navigation", { name: "Sidebar" });
    await expect
      .poll(async () => {
        await other.reload();
        await sidebar.getByRole("button", { name: /^Inbox/ }).click();
        return other.getByRole("complementary", { name: "Inbox" }).getByText(/assigned you to r1/).count();
      }, { timeout: 60_000, intervals: [3_000] })
      .toBeGreaterThan(0);
    await other.getByRole("complementary", { name: "Inbox" }).getByText(/assigned you to r1/).first().click();
    await expect(other).toHaveURL(new RegExp(first));
    await other.context().close();
  });
});

test.describe("phone", () => {
  const { viewport, userAgent, hasTouch, isMobile, deviceScaleFactor } = devices["iPhone 14"];
  test.use({ userAgent, hasTouch, isMobile, deviceScaleFactor, viewport: { ...viewport, height: 844 } });

  test("a person is picked from a bottom sheet on the row page", async ({ browser, page, context }) => {
    const db = await makeDb(browser, context);
    await db.add("Person", "person");
    const row = await db.row({ [db.ids["Name"] ?? ""]: title("r1") });
    await page.goto(db.rowUrl(row));
    const value = rowProp(page, "Person");
    await value.locator(".editable").tap();
    await expect(page.locator(".popover--sheet.person-editor")).toBeVisible();
    const stored = saved(page, "PATCH", /\/rows\//);
    await editor(page).locator(".menu-item").filter({ hasText: "Props Member" }).tap();
    await stored;
    await page.screenshot({ path: `${test.info().outputDir}/person-sheet.png` });
    await page.reload();
    await expect(chips(rowProp(page, "Person"))).toHaveText([/Props Member/], { timeout: 30_000 });
  });
});
