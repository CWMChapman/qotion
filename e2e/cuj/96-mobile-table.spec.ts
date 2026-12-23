import { randomUUID } from "node:crypto";
import { type BrowserContext, type Locator, type Page, expect, test } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, openDrawer, pixel7 } from "../helpers/mobile.ts";

/** A full-page database with four more columns, a saved title width of 500px, and three rows. */
async function seed(context: BrowserContext): Promise<string> {
  const user = await signIn(context, { email: uniqueEmail("cuj96"), name: "Table Tester" });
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
    title: "Touch table",
  });
  const id = made.collection.id;
  const titleId = made.properties.find((p) => p.def.type === "title")?.def.id ?? "";
  const ids: string[] = [titleId];
  for (const name of ["Alpha", "Beta", "Gamma", "Delta"]) {
    ids.push((await post<{ property: { def: { id: string } } }>(`collections/${id}/properties`, { name, type: "number" })).property.def.id);
  }
  for (const title of ["First row", "Second row", "Third row"]) await post(`collections/${id}/rows`, { props: { [titleId]: [{ text: title }] } });
  const wide = await post<{ view: { id: string } }>(`collections/${id}/views`, { name: "Wide", type: "table", config: { visible: ids, widths: { [titleId]: 500 } } });
  return `/u/${user.accountIndex}/w/${user.slug}/p/${id}?v=${wide.view.id}`;
}

const rows = (page: Page) => page.locator(".t-row.t-body");
const box = async (target: Locator) => (await target.boundingBox())!;

/** Opens the seeded database on its wide view. */
async function open(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await expect(page.locator(".t-hcell", { hasText: "Delta" })).toBeAttached({ timeout: 20_000 });
  await expect(rows(page)).toHaveCount(3);
}

async function longPress(target: Locator): Promise<void> {
  const { x, y, width, height } = await box(target);
  const at = { pointerType: "touch", clientX: x + width / 2, clientY: y + height / 2, bubbles: true };
  await target.dispatchEvent("pointerdown", at);
  await target.page().waitForTimeout(600);
  await target.dispatchEvent("pointerup", at);
}

for (const [name, device] of [["Pixel 7", pixel7], ["iPhone 14", iphone14]] as const) {
  test.describe(`CUJ-96 mobile table, ${name}`, () => {
    test.use(device);

    test("a tap anywhere on the title opens the row; a long press has the row actions", async ({ page, context }) => {
      test.setTimeout(90_000);
      await open(page, await seed(context));
      const title = rows(page).first().locator(".t-title");
      for (const button of [".open-btn", ".row-add-btn", ".row-handle-btn"]) await expect(title.locator(button)).toBeHidden();

      const { width, height } = await box(title);
      for (const x of [12, width - 12]) {
        await title.tap({ position: { x, y: height / 2 } });
        await expect(page).toHaveURL(/[?&]peek=/);
        await expect(page.locator("textarea.text-editor, .popover--sheet textarea")).toHaveCount(0);
        await page.goBack();
        await expect(page.locator(".peek")).toHaveCount(0);
      }

      // iOS raises no contextmenu: the release sends a click, which must not open the row too.
      await longPress(title);
      await title.dispatchEvent("click");
      for (const item of ["Open", "Duplicate", "Move to Trash"]) await expect(page.getByRole("menuitem", { name: item, exact: true })).toBeVisible();
      await expect(page).not.toHaveURL(/[?&]peek=/);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("menuitem")).toHaveCount(0);

      await longPress(rows(page).first().locator(".t-number").first());
      for (const item of ["Open", "Duplicate", "Move to Trash"]) await expect(page.getByRole("menuitem", { name: item, exact: true })).toBeVisible();
      await expect(page.getByRole("menuitem").first()).toHaveText("Open");
      await page.getByRole("menuitem", { name: "Duplicate", exact: true }).tap();
      await expect(rows(page)).toHaveCount(4);
    });

    test("44px rows, a sticky name column, a right-edge fade and no resize handles", async ({ page, context }) => {
      test.setTimeout(90_000);
      await open(page, await seed(context));
      const scroller = page.locator(".table-scroll");
      const title = rows(page).first().locator(".t-title");
      const viewport = page.viewportSize()!.width;

      const outer = await box(scroller);
      expect(outer.x).toBe(0);
      expect(outer.width).toBe(viewport);
      expect((await box(title)).x).toBe(16);
      expect((await box(title)).width).toBeLessThanOrEqual(300);
      for (const row of await rows(page).all()) expect((await box(row)).height).toBeGreaterThanOrEqual(44);
      for (const handle of await page.locator(".t-resizer").all()) await expect(handle).toBeHidden();
      await expect(scroller).toHaveCSS("overscroll-behavior-x", "contain");
      await expect(scroller).toHaveCSS("mask-image", /linear-gradient/);

      await scroller.evaluate((el) => (el.scrollLeft = 400));
      await expect.poll(async () => (await box(title)).x - outer.x).toBe(0);
      expect((await box(page.locator(".t-hcell.t-htitle"))).x).toBe(outer.x);

      await scroller.evaluate((el) => (el.scrollLeft = el.scrollWidth));
      await expect(scroller).toHaveCSS("mask-image", "none");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });
  });
}

test.describe("CUJ-96 mobile inline table", () => {
  test.use(pixel7);

  test("scrolls from edge to edge, with its content on the page gutter", async ({ page, context }) => {
    test.setTimeout(60_000);
    const user = await signIn(context, { email: uniqueEmail("cuj96i"), name: "Inline Tester" });
    await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
    await openDrawer(page);
    await page.locator(".sidebar").getByRole("button", { name: "New page", exact: true }).tap();
    const editor = page.locator('.bn-editor[contenteditable="true"]');
    await expect(editor).toBeVisible({ timeout: 15_000 });
    await editor.tap();
    await page.keyboard.type("/database");
    await page.getByRole("option", { name: /Inline database|Database - Inline|Table view|inline/i }).first().tap();
    const scroller = page.locator(".page-body .table-scroll");
    await expect(scroller.locator(".t-head")).toBeVisible({ timeout: 20_000 });
    const outer = await box(scroller);
    expect(outer.x).toBe(0);
    expect(outer.width).toBe(page.viewportSize()!.width);
    expect((await box(scroller.locator(".t-head"))).x).toBe(16);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});

test.describe("CUJ-96 desktop table is unchanged", () => {
  test.use({ viewport: { width: 1300, height: 850 } });

  test("the title edits in place, OPEN and resize handles stay, nothing is sticky or faded", async ({ page, context }) => {
    test.setTimeout(90_000);
    await open(page, await seed(context));
    const title = rows(page).first().locator(".t-title");
    expect((await box(title)).width).toBe(500);
    await expect(title).toHaveCSS("position", "relative");
    await expect(page.locator(".table-scroll")).toHaveCSS("mask-image", "none");
    await expect(page.locator(".t-resizer").first()).toBeVisible();
    await title.hover();
    await expect(title.locator(".open-btn")).toBeVisible();
    await title.locator(".editable").click();
    await expect(page.locator(".popover textarea, .popover input").first()).toBeFocused();
    await expect(page).not.toHaveURL(/peek=/);
  });
});
