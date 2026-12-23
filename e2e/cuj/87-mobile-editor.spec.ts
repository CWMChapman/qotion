import { expect, test, type Locator, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, pixel7 } from "../helpers/mobile.ts";

const body = (page: Page) => page.locator(".ProseMirror").first();
const bar = (page: Page) => page.locator(".mobile-editor-bar");
const button = (page: Page, name: string) => bar(page).getByRole("button", { name, exact: true });
const lines = (page: Page) => body(page).locator(".bn-inline-content");
const box = async (target: Locator) => (await target.boundingBox())!;

async function newPage(page: Page, mobile: boolean): Promise<void> {
  const user = await signIn(page.context(), { email: uniqueEmail("cuj87"), name: "Editor Tester" });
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

for (const [name, device] of [["Pixel 7", pixel7], ["iPhone 14", iphone14]] as const) {
  test.describe(`CUJ-87 mobile editor, ${name}`, () => {
    test.use(device);
    test.describe.configure({ timeout: 90_000 });

    test("the keyboard bar replaces the side menu and selection toolbar", async ({ page }) => {
      await startWriting(page);
      const viewport = page.viewportSize()!;
      const barBox = await box(bar(page));
      expect(Math.round(barBox.y + barBox.height)).toBe(viewport.height);
      expect((await box(button(page, "Insert block"))).width).toBeGreaterThanOrEqual(44);
      await expect(page.locator(".bn-side-menu:visible")).toHaveCount(0);
      expect(Math.abs((await box(lines(page).first())).x - 16)).toBeLessThanOrEqual(1);

      await page.keyboard.type("a", { delay: 20 });
      await page.keyboard.press("Enter");
      await page.keyboard.type("bravo", { delay: 20 });
      const nested = body(page).locator(".bn-block-group .bn-block-group");
      await button(page, "Indent").tap();
      await expect(nested).toContainText("bravo");
      await button(page, "Undo").tap();
      await expect(nested).toHaveCount(0);
      await expect(lines(page).filter({ hasText: "bravo" })).toHaveCount(1);

      // Typing right after Indent is a separate undo step: Undo takes the words, not the indent.
      await button(page, "Indent").tap();
      await page.keyboard.type(" two", { delay: 20 });
      await button(page, "Undo").tap();
      await expect(nested).toContainText("bravo");
      await expect(body(page)).not.toContainText("two");
      await button(page, "Outdent").tap();
      await expect(nested).toHaveCount(0);

      await lines(page).filter({ hasText: "bravo" }).dblclick();
      await expect(button(page, "Bold")).toBeVisible();
      await expect(page.locator(".bn-formatting-toolbar")).toHaveCount(0);
      await button(page, "Bold").tap();
      await expect(body(page).locator("strong")).toHaveText("bravo");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

      await button(page, "Comment").tap();
      await expect(page.getByRole("dialog", { name: "New comment" })).toBeVisible();
    });

    test("the slash menu docks full width and turns the block into a heading", async ({ page }) => {
      await startWriting(page);
      await button(page, "Insert block").tap();
      const menu = page.locator(".bn-suggestion-menu");
      await expect(menu).toBeVisible();
      const viewport = page.viewportSize()!;
      const menuBox = await box(menu);
      expect(Math.round(menuBox.x)).toBe(0);
      expect(Math.round(menuBox.width)).toBe(viewport.width);
      expect(menuBox.y + menuBox.height).toBeLessThanOrEqual(viewport.height - 48);
      await expect(menu.getByText(/⌘|Ctrl|Alt/).locator("visible=true")).toHaveCount(0);
      await menu.getByRole("option", { name: /^Heading 1/ }).tap();
      await page.keyboard.type("Title", { delay: 20 });
      const heading = body(page).locator('[data-content-type="heading"] .bn-inline-content').first();
      await expect(heading).toHaveText("Title");
      await expect(heading).toHaveCSS("font-size", "24px");
    });

    test("a tapped link opens the link sheet, not a tab", async ({ page, context }) => {
      await context.route("https://example.org/**", (route) => route.fulfill({ body: "ok" }));
      await startWriting(page);
      await page.keyboard.type("outside", { delay: 20 });
      await lines(page).first().dblclick();
      await button(page, "Link").tap();
      await page.getByRole("combobox", { name: "Link URL" }).fill("example.org/abc");
      await page.locator(".link-sheet").getByRole("button", { name: "Done" }).tap();
      const link = body(page).locator('a[href="https://example.org/abc"]');
      await expect(link).toHaveText("outside");

      const noPage = context.waitForEvent("page", { timeout: 1000 }).then(() => false, () => true);
      await link.tap();
      const sheet = page.locator(".link-sheet").filter({ hasText: "Open link" });
      await expect(sheet).toContainText("https://example.org/abc");
      expect(await noPage).toBe(true);
      await expect(page.locator(".bn-link-toolbar:visible")).toHaveCount(0);

      const popup = context.waitForEvent("page");
      await sheet.getByRole("button", { name: "Open link" }).tap();
      await (await popup).close();

      await link.tap();
      await sheet.getByRole("button", { name: "Remove link" }).tap();
      await expect(body(page).locator("a")).toHaveCount(0);
      await expect(body(page)).toContainText("outside");
    });

    test("to-do hit area, bullet indent and toggle arrow", async ({ page }) => {
      await startWriting(page);
      await page.keyboard.type("[] task", { delay: 20 });
      const check = body(page).locator('input[type="checkbox"]');
      const checkBox = await box(check);
      await page.touchscreen.tap(checkBox.x - 10, checkBox.y + checkBox.height / 2);
      await expect(check).toBeChecked();

      await page.keyboard.press("Enter");
      await page.keyboard.press("Enter");
      await page.keyboard.type("- one", { delay: 20 });
      for (const text of ["two", "three", "four"]) {
        await page.keyboard.press("Enter");
        await button(page, "Indent").tap();
        await page.keyboard.type(text, { delay: 20 });
      }
      expect((await box(lines(page).filter({ hasText: "four" }))).x).toBeLessThanOrEqual(100);

      for (let i = 0; i < 5; i++) await page.keyboard.press("Enter");
      await button(page, "Insert block").tap();
      await page.keyboard.type("toggle list", { delay: 20 });
      await page.locator(".bn-suggestion-menu").getByRole("option", { name: /^Toggle list/ }).tap();
      await page.keyboard.type("a toggle heading line that is long enough to wrap over three lines on a narrow phone screen for sure", { delay: 5 });
      const arrow = await box(body(page).locator(".bn-toggle-button").first());
      const text = await box(body(page).locator('[data-content-type="toggleListItem"] .bn-inline-content').first());
      expect(text.height).toBeGreaterThan(48);
      expect(arrow.y + arrow.height / 2).toBeGreaterThanOrEqual(text.y);
      expect(arrow.y + arrow.height / 2).toBeLessThanOrEqual(text.y + 24);
    });
  });
}

test.describe("CUJ-87 desktop guard", () => {
  test.use({ viewport: { width: 1300, height: 850 } });

  test("desktop keeps the floating toolbar and has no keyboard bar", async ({ page }) => {
    test.setTimeout(60_000);
    await newPage(page, false);
    await lines(page).first().click();
    await page.keyboard.type("word", { delay: 20 });
    await lines(page).first().dblclick();
    await expect(page.locator(".bn-formatting-toolbar")).toBeVisible();
    await expect(bar(page)).toHaveCount(0);
  });
});
