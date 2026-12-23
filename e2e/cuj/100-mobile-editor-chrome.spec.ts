import { expect, test, type Locator, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, pixel7 } from "../helpers/mobile.ts";

const body = (page: Page) => page.locator(".ProseMirror").first();
const bar = (page: Page) => page.locator(".mobile-editor-bar");
const button = (page: Page, name: string) => bar(page).getByRole("button", { name, exact: true });
const lines = (page: Page) => body(page).locator(".bn-inline-content");
const sheet = (page: Page) => page.locator(".sheet");
const item = (page: Page, name: string) => sheet(page).getByRole("menuitem", { name, exact: true });
const box = async (target: Locator) => (await target.boundingBox())!;

const placeholderOf = (page: Page) =>
  body(page).locator(".bn-block-content").first().evaluate((n) => getComputedStyle(n, "::after").content);

/** Selects the caret's line from the keyboard: a synthetic double tap does not always select under load. */
async function selectLine(page: Page): Promise<void> {
  await page.keyboard.press("End");
  await page.keyboard.press("Shift+Home");
}

async function newPage(page: Page, mobile: boolean): Promise<void> {
  const user = await signIn(page.context(), { email: uniqueEmail("cuj100"), name: "Chrome Tester" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  if (mobile) await page.getByRole("button", { name: /menu|sidebar/i }).first().tap();
  const create = page.getByRole("button", { name: "New page", exact: true }).first();
  await (mobile ? create.tap() : create.click());
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  await expect(page.locator(".ProseMirror[contenteditable=true]").first()).toBeVisible({ timeout: 20_000 });
}

async function startWriting(page: Page): Promise<void> {
  await newPage(page, true);
  await lines(page).first().tap();
  await expect(bar(page)).toBeVisible();
}

/** Every menu or sheet box lies inside the screen's width. */
async function expectInside(page: Page): Promise<void> {
  const edges = await sheet(page).evaluate((node) => {
    const rect = node.getBoundingClientRect();
    return { left: rect.left, right: rect.right, width: window.innerWidth, scroll: document.documentElement.scrollWidth };
  });
  expect(edges.left).toBeGreaterThanOrEqual(0);
  expect(edges.right).toBeLessThanOrEqual(edges.width);
  expect(edges.scroll).toBeLessThanOrEqual(edges.width);
}

/** The size of the area that hits the element, scanned through its box's centre, and a point `out` px past one edge. */
const hitArea = (target: Locator, side: "top" | "left", out: number) =>
  target.evaluate(
    (node, { edge, distance }) => {
      const rect = node.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      const hits = (px: number, py: number) => node.contains(document.elementFromPoint(px, py));
      const reach = (dx: number, dy: number) => {
        let steps = 0;
        while (steps < 100 && hits(x + dx * (steps + 1), y + dy * (steps + 1))) steps += 1;
        return steps;
      };
      return {
        outside: edge === "top" ? hits(x, rect.top - distance) : hits(rect.left - distance, y),
        width: reach(-1, 0) + reach(1, 0) + 1,
        height: reach(0, -1) + reach(0, 1) + 1,
      };
    },
    { edge: side, distance: out },
  );

async function expectTouchable(handle: Locator, side: "top" | "left"): Promise<void> {
  await expect(handle).toBeVisible();
  await expect.poll(async () => (await hitArea(handle, side, 10)).outside).toBe(true);
  const area = await hitArea(handle, side, 10);
  expect(Math.min(area.width, area.height)).toBeGreaterThanOrEqual(44);
}

for (const [name, device] of [["Pixel 7", pixel7], ["iPhone 14", iphone14]] as const) {
  test.describe(`CUJ-100 mobile editor chrome, ${name}`, () => {
    test.use(device);
    test.describe.configure({ timeout: 90_000 });

    test("block actions, colour and link are sheets", async ({ page }) => {
      await newPage(page, true);
      await lines(page).first().tap();
      const placeholder = await placeholderOf(page);
      expect(placeholder).toContain("Tap to write");
      await page.keyboard.type("alpha", { delay: 20 });

      await button(page, "Block actions").tap();
      await expect(item(page, "Move up")).toBeVisible();
      expect((await box(item(page, "Move up"))).height).toBeGreaterThanOrEqual(48);
      await expectInside(page);
      await item(page, "Turn into").tap();
      await expect(sheet(page).getByRole("button", { name: "Back" })).toBeVisible();
      await expectInside(page);
      await item(page, "Heading 2").tap();
      await expect(sheet(page)).toHaveCount(0);
      await expect(body(page).locator('[data-content-type="heading"][data-level="2"]')).toHaveText("alpha");

      await selectLine(page);
      await button(page, "Color").tap();
      const swatches = sheet(page).locator(".color-grid__swatch");
      await expect(swatches).toHaveCount(20);
      for (const swatch of await swatches.all()) {
        const size = await box(swatch);
        expect(Math.min(size.width, size.height)).toBeGreaterThanOrEqual(44);
      }
      await expectInside(page);
      await sheet(page).getByRole("button", { name: "Text color: red" }).tap();
      await expect(body(page).locator('[data-style-type="textColor"][data-value="red"]')).toHaveText("alpha");

      // Back in the editor; select the word again for the link.
      await lines(page).filter({ hasText: "alpha" }).tap();
      await expect(button(page, "Block actions")).toBeVisible();
      await selectLine(page);
      await expect(button(page, "Link")).toBeVisible();
      await button(page, "Link").tap();
      const input = sheet(page).locator("input");
      expect(await input.evaluate((n) => parseFloat(getComputedStyle(n).fontSize))).toBeGreaterThanOrEqual(16);
      expect((await box(sheet(page).locator(".link-sheet__done"))).height).toBeGreaterThanOrEqual(44);
    });

    test("block actions move and colour the block", async ({ page }) => {
      await startWriting(page);
      await page.keyboard.type("first", { delay: 20 });
      await page.keyboard.press("Enter");
      await page.keyboard.type("second", { delay: 20 });

      await button(page, "Block actions").tap();
      expect(await item(page, "Move up").evaluate((n) => getComputedStyle(n).fontSize)).toBe("16px");
      await expect(sheet(page).locator("kbd, .menu-hint")).toHaveCount(0);
      await item(page, "Move up").tap();
      await expect(lines(page)).toHaveText(["second", "first"]);

      await lines(page).filter({ hasText: "second" }).tap();
      await button(page, "Block actions").tap();
      await item(page, "Move down").tap();
      await expect(lines(page)).toHaveText(["first", "second"]);

      await lines(page).filter({ hasText: "second" }).tap();
      await button(page, "Block actions").tap();
      await item(page, "Color").tap();
      await sheet(page).getByRole("button", { name: "Background color: yellow" }).tap();
      await expect(body(page).locator('[data-background-color="yellow"]').first()).toHaveText("second");
    });

    test("the @ list is full width with 48px rows", async ({ page }) => {
      await startWriting(page);
      await page.keyboard.type("@", { delay: 20 });
      const menu = page.locator(".mention-menu");
      await expect(menu).toBeVisible();
      const menuBox = await box(menu);
      expect(Math.round(menuBox.x)).toBe(0);
      expect(Math.round(menuBox.width)).toBe(page.viewportSize()!.width);
      expect(Math.round(menuBox.y + menuBox.height)).toBe(Math.round((await box(bar(page))).y));
      for (const row of await menu.locator(".mention-menu__item").all()) {
        expect((await box(row)).height).toBeGreaterThanOrEqual(48);
      }
      await menu.locator(".mention-menu__item", { hasText: "Chrome Tester" }).tap();
      await expect(body(page)).toContainText("Chrome Tester");
    });

    test("table handles and the file panel are touch sized", async ({ page }) => {
      await startWriting(page);
      await page.keyboard.type("/table", { delay: 20 });
      await page.locator(".bn-suggestion-menu-item", { hasText: "Table" }).first().tap();
      await body(page).locator("td, th").nth(1).tap();
      // BlockNote turns the column handle a quarter; the row handle is upright.
      const column = page.locator('.bn-table-handle[style*="rotate"]');
      const row = page.locator('.bn-table-handle:not([style*="rotate"])');
      // A tap in a first-row cell places the caret: no handle's area reaches it and opens a menu.
      await expect(column).toBeVisible();
      await expect(page.locator(".bn-table-handle-menu")).toHaveCount(0);
      await expectTouchable(column, "top");
      await expectTouchable(row, "left");

      await button(page, "Block actions").tap();
      await item(page, "Header row").tap();
      await expect(sheet(page)).toHaveCount(0);
      await expect(body(page).locator("th").first()).toBeVisible();

      await newPage(page, true);
      await lines(page).first().tap();
      await page.keyboard.type("/image", { delay: 20 });
      await page.locator(".bn-suggestion-menu-item", { hasText: "Image" }).first().tap();
      const panel = page.locator(".bn-panel");
      await expect(panel).toBeVisible();
      for (const control of await panel.locator('[role="tab"], input:visible, button:visible').all()) {
        expect((await box(control)).height).toBeGreaterThanOrEqual(48);
      }
      const panelBox = await box(panel);
      expect(panelBox.x + panelBox.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    });
  });
}

test.describe("CUJ-100 desktop guard", () => {
  test.use({ viewport: { width: 1300, height: 850 } });

  test("the placeholder, side menu and @ list are unchanged", async ({ page }) => {
    await newPage(page, false);
    const first = lines(page).first();
    await first.click();
    expect(await placeholderOf(page)).toContain("press '/'");
    await expect(bar(page)).toHaveCount(0);
    await page.keyboard.type("@", { delay: 20 });
    const menu = page.locator(".mention-menu");
    await expect(menu).toBeVisible();
    expect((await box(menu)).width).toBeLessThan(600);
    await expect(menu.locator(".mention-menu__avatar").first()).toBeVisible();
  });
});
