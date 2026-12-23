import { randomUUID } from "node:crypto";
import { type BrowserContext, type Locator, type Page, expect, test } from "@playwright/test";
import { type SignedIn, signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, pixel7 } from "../helpers/mobile.ts";

interface Seeded {
  /** The one row's page. */
  rowUrl: string;
  /** The small database itself. */
  databaseUrl: string;
  workspaceUrl: string;
}

function apiHeaders(user: SignedIn): Record<string, string> {
  return {
    Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
    "X-TN-Account": String(user.accountIndex),
    "X-TN-User": user.userId,
    "X-TN-Mutation-Id": randomUUID(),
  };
}

/** A database with a checkbox, a date and a select property, and one row, made through the API. */
async function seed(context: BrowserContext): Promise<Seeded & { user: SignedIn }> {
  const user = await signIn(context, { email: uniqueEmail("cuj86"), name: "Mobile Values" });
  const base = `/api/v1/workspaces/${user.workspaceId}`;
  const post = async <T>(path: string, data: object): Promise<T> => {
    const res = await context.request.post(`${base}/${path}`, { headers: apiHeaders(user), data });
    expect(res.ok(), await res.text()).toBe(true);
    return (await res.json()) as T;
  };
  const tree = (await (await context.request.get(`${base}/pages/tree`, { headers: apiHeaders(user) })).json()) as { teams: Array<{ id: string }> };
  const made = await post<{ collection: { id: string }; properties: Array<{ def: { id: string; type: string } }> }>("collections", {
    parent: { type: "team", teamId: tree.teams[0]?.id },
    inline: false,
    title: "Values base",
  });
  const collection = made.collection.id;
  const titleId = made.properties.find((p) => p.def.type === "title")?.def.id ?? "";
  const add = (name: string, body: object) => post(`collections/${collection}/properties`, { name, ...body });
  await add("Shipped", { type: "checkbox" });
  await add("Due date", { type: "date" });
  const options = ["High", "Medium", "Low"].map((name) => ({ id: randomUUID(), name, color: "red" }));
  await add("Priority", { type: "select", config: { options } });
  const created = await post<{ row: { id: string } }>(`collections/${collection}/rows`, { props: { [titleId]: [{ text: "Launch" }] } });
  const workspaceUrl = `/u/${user.accountIndex}/w/${user.slug}`;
  return { user, workspaceUrl, databaseUrl: `${workspaceUrl}/p/${collection}`, rowUrl: `${workspaceUrl}/p/${created.row.id}` };
}

async function importCalendar(context: BrowserContext, user: SignedIn): Promise<string> {
  const res = await context.request.post("/api/test/import", { headers: apiHeaders(user), data: { workspaceSlug: user.slug } });
  expect(res.status()).toBe(200);
  return ((await res.json()) as { collectionPageId: string }).collectionPageId;
}

const checkboxCell = (page: Page) => page.locator(".editable.type-checkbox").filter({ has: page.getByRole("checkbox", { name: "Shipped" }) });

const size = async (target: Locator) => {
  const box = await target.boundingBox();
  expect(box).not.toBeNull();
  return box!;
};

async function expectAllAtLeast(targets: Locator, width: number, height: number): Promise<void> {
  await expect(targets.first()).toBeVisible();
  // Polled: a sheet is still sliding in right after it appears.
  await expect
    .poll(async () => {
      const boxes = await targets.evaluateAll((els) => els.map((el) => [el.getBoundingClientRect().width, el.getBoundingClientRect().height]));
      return boxes.filter(([w, h]) => w! < width - 0.5 || h! < height - 0.5);
    })
    .toEqual([]);
}

for (const [name, device] of [["Pixel 7", pixel7], ["iPhone 14", iphone14]] as const) {
  test.describe(`CUJ-86 mobile database values, ${name}`, () => {
    test.use(device);

    test("the checkbox cell, date picker and option picker are touch sized", async ({ page, context }) => {
      test.setTimeout(60_000);
      const { rowUrl } = await seed(context);
      await page.goto(rowUrl);

      // DV-01: a tap beside the box toggles it, twice.
      const box = page.getByRole("checkbox", { name: "Shipped" });
      await expect(box).toBeVisible();
      expect((await size(box)).width).toBe(22);
      expect((await size(checkboxCell(page))).height).toBeGreaterThanOrEqual(44);
      const beside = { x: (await size(box)).x - (await size(checkboxCell(page))).x + 22 + 60, y: 22 };
      await checkboxCell(page).tap({ position: beside });
      await expect(box).toHaveAttribute("aria-checked", "true");
      await checkboxCell(page).tap({ position: beside });
      await expect(box).toHaveAttribute("aria-checked", "false");

      // DV-02: the date picker.
      await page.locator(".editable.type-date").tap();
      const picker = page.locator(".popover--sheet.date-picker");
      await expectAllAtLeast(picker.locator(".dp-day"), 44, 44);
      await expectAllAtLeast(picker.locator(".dp-head button"), 44, 44);
      await expectAllAtLeast(picker.locator(".date-input, .menu-item"), 44, 44);
      await picker.locator(".dp-day:not(.out)").getByText("15", { exact: true }).tap();
      await expect(picker).toBeHidden();
      await expect(page.locator(".editable.type-date")).toContainText("15");

      // DV-03: option rows and the selected pill's remove button.
      await page.locator(".editable.type-select").tap();
      const menu = page.locator(".popover--sheet.option-menu");
      await expectAllAtLeast(menu.locator(".option-row .menu-item"), 44, 48);
      await menu.locator(".option-row .menu-item").filter({ hasText: "Medium" }).tap();
      await expect(menu).toBeHidden();
      const value = page.locator(".editable.type-select");
      await expect(value).toContainText("Medium");
      await value.tap();
      await expectAllAtLeast(menu.locator(".pill-x"), 44, 44);
      await menu.locator(".pill-x").tap();
      await expect(value).not.toContainText("Medium");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });

    test("table columns are clamped to the screen", async ({ page, context }) => {
      // The fixture import alone can take most of a minute on a busy server.
      test.setTimeout(150_000);
      const { user, workspaceUrl, databaseUrl } = await seed(context);

      // DV-04: a wide table: the title column leaves room for the next one.
      await page.goto(`${workspaceUrl}/p/${await importCalendar(context, user)}`);
      const head = page.locator(".t-head .t-hcell");
      await expect(head.nth(1)).toBeVisible();
      expect((await size(head.nth(0))).width).toBeLessThanOrEqual(300);
      expect((await size(head.nth(1))).x).toBeLessThan(page.viewportSize()!.width);

      // A narrow table stretches its last column to the right gutter.
      await page.goto(databaseUrl);
      const row = await size(page.locator(".t-row.t-body").first());
      expect(row.x + row.width).toBeGreaterThanOrEqual(page.viewportSize()!.width - 16.5);
    });
  });
}

test.describe("CUJ-86 mobile database values, desktop", () => {
  test.use({ viewport: { width: 1300, height: 850 } });

  test("a click beside the box does nothing and columns keep their saved widths", async ({ page, context }) => {
    const { rowUrl, databaseUrl } = await seed(context);
    await page.goto(rowUrl);
    const box = page.getByRole("checkbox", { name: "Shipped" });
    await expect(box).toBeVisible();
    expect((await size(box)).width).toBe(16);
    const cell = await size(checkboxCell(page));
    await checkboxCell(page).click({ position: { x: (await size(box)).x - cell.x + 76, y: cell.height / 2 } });
    await box.click();
    // One toggle only: the click beside the box did not count.
    await expect(box).toHaveAttribute("aria-checked", "true");

    await page.goto(databaseUrl);
    const head = page.locator(".t-head .t-hcell");
    await expect(head.first()).toBeVisible();
    // Nothing saved yet: the 280px title default, neither clamped nor stretched.
    expect((await size(head.first())).width).toBe(280);
  });
});
