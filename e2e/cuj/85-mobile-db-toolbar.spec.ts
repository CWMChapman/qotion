import { randomUUID } from "node:crypto";
import { type BrowserContext, type Locator, type Page, expect, test } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, pixel7 } from "../helpers/mobile.ts";

const VIEW_NAMES = ["Everything", "Alpha board", "Beta calendar", "Gamma table", "Delta table"] as const;

/** A full-page database with five views (made through the API); the extra "Chips" case adds a sixth. */
async function seed(context: BrowserContext, withChips = false): Promise<string> {
  const user = await signIn(context, { email: uniqueEmail("cuj85"), name: "Toolbar Tester" });
  const headers = () => ({
    Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
    "X-TN-Account": String(user.accountIndex),
    "X-TN-User": user.userId,
    "X-TN-Mutation-Id": randomUUID(),
  });
  const base = `/api/v1/workspaces/${user.workspaceId}`;
  const post = async <T>(path: string, data: object): Promise<T> => {
    const res = await context.request.post(`${base}/${path}`, { headers: headers(), data });
    expect(res.ok(), await res.text()).toBe(true);
    return (await res.json()) as T;
  };
  const tree = (await (await context.request.get(`${base}/pages/tree`, { headers: headers() })).json()) as { teams: Array<{ id: string }> };
  const made = await post<{ collection: { id: string }; properties: Array<{ def: { id: string; type: string } }> }>("collections", {
    parent: { type: "team", teamId: tree.teams[0]?.id },
    inline: false,
    title: "Toolbar base",
  });
  const id = made.collection.id;
  const titleId = made.properties.find((p) => p.def.type === "title")?.def.id ?? "";
  const prop = async (name: string, type: string, config?: object) =>
    (await post<{ property: { def: { id: string } } }>(`collections/${id}/properties`, { name, type, ...(config ? { config } : {}) })).property.def.id;
  const select = await prop("Stage", "select", { options: [{ id: randomUUID(), name: "One", color: "blue" }] });
  const due = await prop("Due", "date");
  const view = (name: string, type: string, config: object) => post(`collections/${id}/views`, { name, type, config });
  const group = { propertyId: select, hideEmpty: false, sort: "manual" };
  if (withChips) {
    await view("Chips", "table", {
      visible: [titleId, select, due],
      sorts: [{ propertyId: titleId, direction: "ascending" }],
      filter: { type: "group", operator: "and", filters: [{ type: "property", propertyId: titleId, operator: "string_contains", value: { type: "exact", value: "long enough text" } }] },
      quickFilters: [select, select].map((propertyId) => ({ id: randomUUID(), propertyId, operator: "enum_is" })),
      group,
    });
  } else {
    await view("Alpha board", "board", { visible: [titleId], group });
    await view("Beta calendar", "calendar", { visible: [titleId], calendarBy: due });
    await view("Gamma table", "table", { visible: [titleId] });
    await view("Delta table", "table", { visible: [titleId] });
  }
  return `/u/${user.accountIndex}/w/${user.slug}/p/${id}`;
}

async function box(target: Locator) {
  await expect(target).toBeVisible();
  const found = await target.boundingBox();
  if (found === null) throw new Error("no box");
  return found;
}

async function expectTouchTarget(target: Locator): Promise<void> {
  const { width, height } = await box(target);
  expect(width).toBeGreaterThanOrEqual(44);
  expect(height).toBeGreaterThanOrEqual(44);
}

const noPageOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const textLeft = (target: Locator) =>
  target.evaluate((el) => el.getBoundingClientRect().left + parseFloat(getComputedStyle(el).paddingLeft));

for (const [name, device] of [["Pixel 7", pixel7], ["iPhone 14", iphone14]] as const) {
  test.describe(`CUJ-85 mobile database toolbar, ${name}`, () => {
    test.use(device);

    test("the view pill switches views; header and toolbar targets are 44px on one row", async ({ page, context }) => {
      test.setTimeout(60_000);
      await page.goto(await seed(context));
      const pill = page.locator(".view-pill");
      const firstName = (await pill.locator(".view-pill-name").textContent()) ?? "";
      await expect(page.getByRole("tab")).toHaveCount(0);

      const tools = page.locator(".view-tools");
      for (const label of ["Filter", "Sort", "Search"]) await expectTouchTarget(tools.getByRole("button", { name: label, exact: true }));
      await expectTouchTarget(tools.getByRole("button", { name: "New", exact: true }));
      await expectTouchTarget(pill);
      await expect(page.getByRole("button", { name: "+ Property" })).toBeHidden();
      expect((await box(page.locator(".view-bar"))).height).toBeLessThanOrEqual(56);

      const addIcon = page.getByRole("button", { name: "Add icon" });
      expect((await box(addIcon)).height).toBeGreaterThanOrEqual(44);
      await expect(page.locator(".db-header-controls")).toHaveCSS("opacity", "1");
      await expect(page.locator(".db-title")).toHaveCSS("font-size", "30px");
      expect(Math.abs((await textLeft(page.locator(".db-title"))) - 16)).toBeLessThanOrEqual(1);
      expect(Math.abs((await textLeft(pill)) - 16)).toBeLessThanOrEqual(1);
      expect(await noPageOverflow(page)).toBe(true);

      await pill.tap();
      const rows = page.locator(".vs-row");
      await expect(rows).toHaveCount(5);
      await expect(page.getByRole("button", { name: "Add view" })).toBeVisible();
      await expect(page.locator('.vs-select[aria-current="true"] .vs-name')).toHaveText(firstName);
      await expectTouchTarget(rows.first().locator(".vs-more"));
      const fourth = (await rows.nth(3).locator(".vs-name").textContent()) ?? "";
      await rows.nth(3).locator(".vs-select").tap();
      await expect(rows).toHaveCount(0);
      await expect(pill.locator(".view-pill-name")).toHaveText(fourth);

      await pill.tap();
      await page.getByRole("button", { name: `Actions for ${VIEW_NAMES[2]}` }).tap();
      await expect(page.getByRole("menuitem", { name: "Rename" })).toBeVisible();
      await page.getByRole("menuitem", { name: "Rename" }).tap();
      await page.getByRole("textbox", { name: "Rename view" }).fill("First name");
      await page.keyboard.press("Enter");
      await expect(rows.locator(".vs-name", { hasText: "First name" })).toBeVisible();

      // Back closes the sheet under the input, with no blur: the typed name is still saved.
      await page.getByRole("button", { name: "Actions for First name" }).tap();
      await page.getByRole("menuitem", { name: "Rename" }).tap();
      await page.getByRole("textbox", { name: "Rename view" }).fill("Renamed");
      await page.goBack();
      await expect(rows).toHaveCount(0);
      await pill.tap();
      await expect(rows.locator(".vs-name", { hasText: "Renamed" })).toBeVisible();

      for (const [view, ready] of [[VIEW_NAMES[1], ".view-board"], ["Renamed", ".view-calendar"]] as const) {
        // The first pass starts in the open sheet; a closing sheet keeps its rows until it has slid out.
        if (view !== VIEW_NAMES[1]) {
          await expect(rows).toHaveCount(0);
          await pill.tap();
        }
        await page.locator(".vs-select").filter({ hasText: view }).tap();
        await expect(page.locator(ready)).toBeVisible();
        expect(await noPageOverflow(page)).toBe(true);
      }

      await expect(rows).toHaveCount(0);
      await pill.tap();
      await page.getByRole("button", { name: `Actions for ${VIEW_NAMES[3]}` }).tap();
      await page.getByRole("menuitem", { name: "Delete view" }).tap();
      await page.getByRole("button", { name: "Delete view" }).tap();
      await expect(rows).toHaveCount(0);
      await pill.tap();
      await expect(rows).toHaveCount(4);

      await page.getByRole("button", { name: `Actions for ${VIEW_NAMES[4]}` }).tap();
      await page.getByRole("menuitem", { name: "Edit view" }).tap();
      await expect(page.getByRole("textbox", { name: "View name" })).toHaveValue(VIEW_NAMES[4]);
    });

    test("the chips stay on one row that scrolls sideways", async ({ page, context }) => {
      test.setTimeout(60_000);
      await page.goto(await seed(context, true));
      await page.locator(".view-pill").tap();
      await page.locator(".vs-select").filter({ hasText: "Chips" }).tap();
      const chips = page.locator(".filter-bar .chip, .filter-bar .chip-add");
      await expect.poll(() => chips.count()).toBeGreaterThanOrEqual(4);
      const tops = await chips.evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().top)));
      expect(new Set(tops).size).toBe(1);
      expect((await box(chips.first())).height).toBe(36);
      expect(await page.locator(".filter-bar").evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
      expect(await noPageOverflow(page)).toBe(true);
    });

    test("mobile view switcher rows reorder via 44x44 handle and persist across reload", async ({ page, context }) => {
      test.setTimeout(60_000);
      await page.goto(await seed(context));
      await page.locator(".view-pill").tap();
      const rows = page.locator(".vs-row");
      await expect(rows).toHaveCount(5);
      await expectTouchTarget(rows.first().locator(".reorder-handle"));
      // The sheet slides up: measure for the drag only once the rows have stopped moving.
      let lastY = Number.NaN;
      await expect
        .poll(async () => {
          const { y } = await box(rows.first());
          const settled = y === lastY;
          lastY = y;
          return settled;
        }, { intervals: [300] })
        .toBe(true);

      const from = await box(rows.nth(2).locator(".reorder-handle"));
      const to = await box(rows.first());
      const moved = page.waitForResponse((r) => r.request().method() === "POST" && /\/views\/.*\/move$/.test(r.url()) && r.ok());
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(to.x + to.width / 2, to.y + 4, { steps: 8 });
      await page.mouse.up();
      await moved;

      // Sheet remains open and shows Beta calendar first.
      await expect(rows).toHaveCount(5);
      await expect(rows.first().locator(".vs-name")).toHaveText("Beta calendar");

      await page.reload();
      await page.locator(".view-pill").tap();
      await expect(rows.first().locator(".vs-name")).toHaveText("Beta calendar");
    });
  });
}

test.describe("CUJ-85 desktop guard", () => {
  test.use({ viewport: { width: 1300, height: 850 } });

  test("desktop keeps tabs, '+ Property' and the small toolbar", async ({ page, context }) => {
    await page.goto(await seed(context));
    await expect(page.getByRole("tab").first()).toBeVisible();
    await expect(page.locator(".view-pill")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "+ Property" })).toBeVisible();
    expect((await box(page.locator(".new-btn"))).height).toBe(28);
    await expect(page.locator(".db-title")).toHaveCSS("font-size", "40px");
    await page.setViewportSize({ width: 900, height: 850 });
    await expect(page.getByRole("button", { name: /more…$/ })).toBeVisible();
  });
});
