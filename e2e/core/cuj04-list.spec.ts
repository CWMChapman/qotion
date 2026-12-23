// CUJ-4 list view and database description: two accounts, desktop 1400 and phone 390.
import { type Page, test } from "@playwright/test";
import { iphone14 } from "../helpers/mobile.ts";
import { addView, bundle, def, expect, listTitles, longPress, open, opt, rows, selectView, taskDb, team, viewSettings } from "./cuj04-helpers.ts";

test.use({ timezoneId: "UTC" });
test.setTimeout(240_000);

const SEED: [string, string, number][] = [["Alpha", "Todo", 1], ["Bravo", "Doing", 3], ["Charlie", "Todo", 2]];
const item = (page: Page, title: string) => page.locator(".list-row", { hasText: title });

test.describe("desktop", () => {
  test.use({ viewport: { width: 1400, height: 900 } });

  test("a list view shows, sorts, filters and groups rows, creates in a group and shows live to a second user", async ({ browser, page, context }) => {
    const t = await team(browser, page, context);
    try {
      const db = await taskDb(t, SEED);
      await open(t, t.b, db);
      await addView(page, "List");
      await expect(listTitles(page)).toHaveText(["Alpha", "Bravo", "Charlie"]);
      await expect(page.locator(".list-values")).toHaveCount(0);
      for (const title of ["Alpha", "Bravo", "Charlie"]) await expect(item(page, title).locator("svg.row-icon")).toBeVisible();

      await test.step("the second user sees the new view live", async () => {
        await selectView(t.b.page, "List");
        await expect(listTitles(t.b.page)).toHaveCount(3);
      });

      await test.step("visible properties sit on the right of the same line", async () => {
        const settings = await viewSettings(page);
        await settings.getByRole("menuitem", { name: /^Property visibility/ }).click();
        await settings.getByRole("button", { name: "Show Status", exact: true }).click();
        await settings.getByRole("button", { name: "Show Points", exact: true }).click();
        await page.keyboard.press("Escape");
        await expect(item(page, "Alpha").locator(".list-value")).toHaveText(["Todo", "1"]);
        const row = await item(page, "Alpha").boundingBox();
        const title = await item(page, "Alpha").locator(".list-name").boundingBox();
        const values = await item(page, "Alpha").locator(".list-values").boundingBox();
        if (row === null || title === null || values === null) throw new Error("no boxes");
        expect(row.x + row.width - (values.x + values.width), "values end at the right edge").toBeLessThan(24);
        expect(Math.abs(title.y + title.height / 2 - (values.y + values.height / 2)), "one line").toBeLessThan(8);

        const again = await viewSettings(page);
        await again.getByRole("menuitem", { name: /^Property visibility/ }).click();
        await again.getByRole("button", { name: "Hide Status", exact: true }).click();
        await page.keyboard.press("Escape");
        await expect(item(page, "Alpha").locator(".list-value")).toHaveText(["1"]);
        await expect(page.locator(".list-value", { hasText: "Todo" })).toHaveCount(0);
      });

      await test.step("sort", async () => {
        await page.locator(".view-tools").getByRole("button", { name: "Sort" }).click();
        await page.getByText("Add sort", { exact: true }).click();
        await page.getByRole("button", { name: "Sort property" }).click();
        await page.locator(".picker-menu").getByRole("menuitem", { name: "Points", exact: true }).click();
        await page.getByRole("button", { name: "Sort direction" }).click();
        await page.locator(".picker-menu").getByRole("menuitem", { name: "Descending" }).click();
        await page.keyboard.press("Escape");
        await expect(listTitles(page)).toHaveText(["Bravo", "Charlie", "Alpha"]);
        await expect(listTitles(t.b.page)).toHaveText(["Bravo", "Charlie", "Alpha"]);
      });

      await test.step("filter", async () => {
        // The sort's chip row is already open, so the filter is added from there.
        await page.locator(".filter-bar").getByRole("button", { name: "Filter", exact: true }).click();
        await page.getByRole("menuitem", { name: "Status", exact: true }).click();
        await page.locator(".rules").getByRole("button", { name: "Option", exact: true }).click();
        await page.locator(".picker-menu").getByRole("menuitem", { name: "Todo", exact: true }).click();
        await expect(listTitles(page)).toHaveText(["Charlie", "Alpha"]);
        await page.locator(".rules").getByRole("button", { name: "Remove rule" }).click();
        await expect(listTitles(page)).toHaveCount(3);
        await page.keyboard.press("Escape");
      });

      const { defs } = await bundle(t, db);
      const status = def(defs, "Status");
      const doing = page.locator(`[data-list-group="${opt(status, "Doing")}"]`);
      await test.step("group by Status and add a page inside a group", async () => {
        const settings = await viewSettings(page);
        await settings.getByRole("menuitem", { name: /^Group/ }).click();
        await page.getByRole("button", { name: "Group by property" }).click();
        await page.locator(".picker-menu").getByRole("menuitem", { name: "Status", exact: true }).click();
        await page.keyboard.press("Escape");
        await expect(doing.locator(".list-name")).toHaveText(["Bravo"]);
        await doing.getByRole("button", { name: "New page" }).click();
        const input = page.getByRole("textbox", { name: "Row title" });
        await expect(input).toBeFocused();
        await input.fill("Delta");
        await input.press("Enter");
        await expect.poll(async () => (await rows(t, db)).find((r) => r.title === "Delta")?.props[status.id]).toBe(opt(status, "Doing"));
        await expect(t.b.page.locator(`[data-list-group="${opt(status, "Doing")}"] .list-name`)).toHaveText(["Bravo", "Delta"]);
      });

      await page.reload();
      await selectView(page, "List");
      await expect(doing.locator(".list-name")).toHaveText(["Bravo", "Delta"]);
    } finally {
      await t.b.context.close();
    }
  });

  test("the database description is edited, hidden and shown again for both users", async ({ browser, page, context }) => {
    const t = await team(browser, page, context);
    try {
      const db = await taskDb(t, []);
      await open(t, t.b, db);
      const field = (p: Page) => p.getByRole("textbox", { name: "Database description" });
      await page.locator(".db-header").hover();
      await page.getByRole("button", { name: "Add description" }).click();
      await field(page).fill("Use this to track tasks.");
      await field(page).press("Enter");
      await expect(field(t.b.page)).toHaveValue("Use this to track tasks.");
      const title = await page.locator(".db-title").boundingBox();
      const desc = await field(page).boundingBox();
      expect(desc?.y ?? 0, "under the title").toBeGreaterThan(title?.y ?? Infinity);
      await page.reload();
      await expect(field(page)).toHaveValue("Use this to track tasks.");

      await page.locator(".db-header").hover();
      await page.getByRole("button", { name: "Hide description" }).click();
      await expect(field(page)).toHaveCount(0);
      await expect(field(t.b.page)).toHaveCount(0);
      await page.reload();
      await expect(page.getByRole("tab").first()).toBeVisible();
      await expect(field(page)).toHaveCount(0);

      await page.locator(".db-header").hover();
      await page.getByRole("button", { name: "Show description" }).click();
      await expect(field(page)).toHaveValue("Use this to track tasks.");
      await expect(field(t.b.page)).toHaveValue("Use this to track tasks.");
    } finally {
      await t.b.context.close();
    }
  });
});

test.describe("phone", () => {
  test.use(iphone14);

  test("list rows are at least 44px with values on a second line; long press drags or opens the actions", async ({ browser, page, context }) => {
    const t = await team(browser, page, context);
    try {
      const db = await taskDb(t, SEED);
      await open(t, t.b, db);
      await addView(t.b.page, "List");
      await expect(listTitles(t.b.page)).toHaveCount(3);
      const settings = await viewSettings(t.b.page);
      await settings.getByRole("menuitem", { name: /^Property visibility/ }).click();
      await settings.getByRole("button", { name: "Show Points", exact: true }).click();
      await t.b.page.keyboard.press("Escape");
      await expect.poll(async () => (await bundle(t, db)).views.find((v) => v.type === "list")?.visible.length).toBe(2);

      await page.reload();
      await selectView(page, "List");
      await expect(listTitles(page)).toHaveText(["Alpha", "Bravo", "Charlie"]);
      const title = await item(page, "Alpha").locator(".list-name").boundingBox();
      const values = await item(page, "Alpha").locator(".list-values").boundingBox();
      if (title === null || values === null) throw new Error("no boxes");
      expect(values.y, "second line").toBeGreaterThanOrEqual(title.y + title.height - 1);
      for (const row of await page.locator(".list-row").all()) {
        expect((await row.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      }
      expect((await page.locator(".list-new").boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);

      const first = await item(page, "Alpha").boundingBox();
      if (first === null) throw new Error("no first row");
      await longPress(page, item(page, "Charlie"), { x: first.x + first.width / 2, y: first.y + 6 });
      await expect(listTitles(page)).toHaveText(["Charlie", "Alpha", "Bravo"]);
      await expect.poll(async () => (await rows(t, db)).map((r) => r.title)).toEqual(["Charlie", "Alpha", "Bravo"]);

      await longPress(page, item(page, "Alpha"));
      await expect(page.getByRole("menuitem", { name: "Move to Trash" })).toBeVisible();
      await expect(listTitles(page)).toHaveText(["Charlie", "Alpha", "Bravo"]);
    } finally {
      await t.b.context.close();
    }
  });
});
