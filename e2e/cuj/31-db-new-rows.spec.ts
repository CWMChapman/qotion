import { type Page, expect, test } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

async function createDatabase(page: Page): Promise<void> {
  await page.getByRole("button", { name: "New page in General", exact: true }).click();
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  const editor = page.locator('.bn-editor[contenteditable="true"]');
  await expect(editor).toBeVisible({ timeout: 15_000 });
  await editor.click();
  await page.keyboard.type("/database");
  await page.getByRole("option", { name: /Full-page database/i }).first().click();
  await expect(page.getByRole("tab", { name: "Table" })).toBeVisible();
}

async function addProperty(page: Page, label: string): Promise<void> {
  await page.getByRole("button", { name: "+ Property" }).click();
  await page.locator(".prop-editor__type-menu").getByRole("button", { name: label, exact: true }).click();
  await expect(page.locator(".t-head").getByText(label, { exact: true })).toBeVisible();
}

async function addView(page: Page, label: string): Promise<void> {
  await page.getByRole("button", { name: "Add view" }).click();
  await page.getByRole("menuitem", { name: label }).click();
  await expect(page.getByRole("tab", { name: label, selected: true })).toBeVisible();
}

async function typeTitle(page: Page, title: string): Promise<void> {
  const input = page.getByRole("textbox", { name: "Row title" });
  await expect(input).toBeFocused();
  await page.keyboard.type(title);
  await page.keyboard.press("Enter");
  await expect(input).toHaveCount(0);
}

test.describe("CUJ-31 database new rows", () => {
  test.use({ viewport: { width: 1300, height: 850 } });
  test.setTimeout(120_000);

  test("new rows and cards take a title at once; cards open the peek; row menu", async ({ page, context }) => {
    const user = await signIn(context, { email: uniqueEmail("cuj31"), name: "New Rows Tester" });
    await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
    await createDatabase(page);
    await addProperty(page, "Select");
    await addProperty(page, "Date");

    // Table: the new title cell has focus; Enter commits and no blank row appears.
    const rows = page.locator(".t-row.t-body");
    await page.locator("button.t-new").click();
    await typeTitle(page, "Row A");
    await page.keyboard.press("Enter");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("Row A");
    await expect(rows.first().locator(".t-title svg.row-icon")).toBeVisible();

    // Typing starts while the create is still on the wire: nothing is lost, Enter included.
    const createRoute = /\/rows(\?|$)/;
    await page.route(createRoute, async (route) => {
      if (route.request().method() === "POST") await new Promise((resolve) => setTimeout(resolve, 1500));
      await route.continue();
    });
    await page.locator("button.t-new").click();
    // The delay is in effect: there is no input yet.
    await expect(page.getByRole("textbox", { name: "Row title" })).toHaveCount(0);
    await page.keyboard.type("Fast row");
    await page.keyboard.press("Enter");
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(1)).toContainText("Fast row");
    await expect(page.getByRole("textbox", { name: "Row title" })).toHaveCount(0);
    await page.locator("button.t-new").click();
    await page.keyboard.type("Half ");
    const slowInput = page.getByRole("textbox", { name: "Row title" });
    await expect(slowInput).toBeFocused();
    await page.keyboard.type("typed");
    await page.keyboard.press("Enter");
    await expect(rows.nth(2)).toContainText("Half typed");
    await page.unroute(createRoute);
    for (const left of [2, 1]) {
      await rows.nth(left).click({ button: "right" });
      await page.getByRole("menuitem", { name: "Move to Trash" }).click();
      await expect(rows).toHaveCount(left);
    }

    // Escape keeps an empty row, shown as "Untitled".
    await page.locator("button.t-new").click();
    await expect(page.getByRole("textbox", { name: "Row title" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(rows.nth(1).locator(".t-title .placeholder")).toHaveText("Untitled");

    // Hovering shows OPEN over the cell without narrowing the title.
    const text = rows.first().locator(".t-title .editable");
    await page.mouse.move(0, 0);
    const before = (await text.boundingBox())?.width;
    await rows.first().locator(".t-title").hover();
    await expect(rows.first().getByRole("button", { name: "OPEN" })).toBeVisible();
    expect((await text.boundingBox())?.width).toBe(before);

    // Row context menu.
    await rows.nth(1).click({ button: "right" });
    await expect(page.getByRole("menuitem", { name: "Open in new tab" })).toBeVisible();
    await page.getByRole("menuitem", { name: "Move to Trash" }).click();
    await expect(rows).toHaveCount(1);

    // Board: "+ New page" in a column raises its count by one.
    await addView(page, "Board");
    const column = page.locator(".b-col").first();
    await expect(column.locator(".b-count")).toHaveText("1");
    await column.locator("button.b-new").click();
    await typeTitle(page, "Card A");
    await expect(column.locator(".b-card", { hasText: "Card A" })).toHaveCount(1);
    await expect(column.locator(".b-count")).toHaveText("2");
    await column.locator(".b-head").hover();
    await expect(column.getByRole("button", { name: "More" })).toHaveCount(0);

    // Calendar: the day "+" focuses the new card; a long title clamps at two lines; a card click opens the peek.
    await addView(page, "Calendar");
    const day = page.locator(".cal-day:not(.out)").nth(9);
    await day.hover();
    await day.getByRole("button", { name: "New page on this day" }).click();
    await typeTitle(page, "A rather long calendar card title that has to wrap");
    const card = day.locator(".cal-card");
    await expect(card).toHaveCount(1);
    const title = card.locator(".cal-card-title");
    const lineHeight = await title.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
    expect((await title.boundingBox())?.height ?? 999).toBeLessThanOrEqual(2 * lineHeight + 2);
    await title.click();
    await expect(page.locator(".peek")).toBeVisible();
    await expect(page.locator(".popover")).toHaveCount(0);
  });
});
