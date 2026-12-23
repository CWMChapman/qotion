import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, pixel7 } from "../helpers/mobile.ts";

test.describe.configure({ timeout: 120_000 });

const drawer = (page: Page) => page.locator(".sidebar");
const rows = (page: Page) => drawer(page).locator(".sb-private-section .sb-page[data-page-id]");
const box = async (target: Locator) => (await target.boundingBox())!;

async function openWorkspace(page: Page, context: BrowserContext): Promise<void> {
  const user = await signIn(context, { email: uniqueEmail("cuj92"), name: "Rows Tester" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  await expect(drawer(page).locator(".sb-private-section")).toBeAttached();
}

async function openDrawer(page: Page): Promise<void> {
  await expect(page.locator(".app")).toHaveClass(/sb-closed/);
  await page.getByRole("button", { name: "Open sidebar" }).tap();
  await expect.poll(async () => (await box(drawer(page))).x).toBe(0);
}

/** A root page in Private with this title; the drawer is closed afterwards. */
async function newPrivatePage(page: Page, title: string): Promise<void> {
  await openDrawer(page);
  const before = page.url();
  await drawer(page).locator(".sb-private-section .sb-new-page").tap();
  await expect(page).not.toHaveURL(before);
  await page.getByLabel("Page title").fill(title);
  await expect(drawer(page).locator("a", { hasText: title })).toHaveCount(1);
}

async function longPress(row: Locator): Promise<void> {
  const at = await box(row);
  const init = { pointerType: "touch", clientX: at.x + 40, clientY: at.y + 20, bubbles: true };
  await row.dispatchEvent("pointerdown", init);
  await row.page().waitForTimeout(600);
  await row.dispatchEvent("pointerup", init);
}

for (const [name, device] of [["Pixel 7", pixel7], ["iPhone 14", iphone14]] as const) {
  test.describe(`CUJ-92 mobile sidebar rows, ${name}`, () => {
    test.use(device);

    test("a section name toggles it", async ({ page, context }) => {
      await openWorkspace(page, context);
      await openDrawer(page);
      const section = drawer(page).locator(".sb-team-section").filter({ hasText: "General" });
      const header = section.locator("> .sb-team");
      const children = section.locator("> .sb-children");
      await expect(children).toHaveCount(1);
      await header.locator(".sb-text").tap();
      await expect(children).toHaveCount(0);
      await header.locator(".sb-text").tap();
      await expect(children).toHaveCount(1);
    });

    test("New team is a bottom sheet with large controls and no keyboard", async ({ page, context }) => {
      await openWorkspace(page, context);
      await openDrawer(page);
      await drawer(page).getByRole("button", { name: "New team" }).tap();
      const sheet = page.locator(".sheet");
      const input = sheet.getByRole("textbox", { name: "Name" });
      await expect(input).toBeVisible();
      await expect(input).not.toBeFocused();
      expect(parseFloat(await input.evaluate((el) => getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
      const create = sheet.getByRole("button", { name: "Create" });
      await expect.poll(async () => (await box(sheet)).y + (await box(sheet)).height).toBeLessThanOrEqual(page.viewportSize()!.height + 1);
      const [outer, inner] = [await box(sheet), await box(create)];
      expect(inner.height).toBeGreaterThanOrEqual(48);
      expect(inner.y).toBeGreaterThanOrEqual(outer.y);
      expect(inner.y + inner.height).toBeLessThanOrEqual(outer.y + outer.height);
    });

    test("wide titles, sheet actions, long press and Move up", async ({ page, context }) => {
      await openWorkspace(page, context);
      await newPrivatePage(page, "First page");
      await newPrivatePage(page, "Second page");
      await openDrawer(page);

      const first = rows(page).filter({ hasText: "First page" });
      await expect(first.locator(".sb-row-actions .icon-btn")).toHaveCount(1);
      await expect(rows(page).filter({ hasText: "Second page" }).locator(".sb-row-actions .icon-btn")).toHaveCount(2);
      if (name === "iPhone 14") expect((await box(first.locator(".sb-link"))).width).toBeGreaterThanOrEqual(200);
      const more = await box(first.getByRole("button", { name: "Actions for First page" }));
      expect(Math.min(more.width, more.height)).toBeGreaterThanOrEqual(44);

      const sheet = page.locator(".sheet");
      await longPress(first);
      await expect(sheet.getByRole("menuitem", { name: "Rename" })).toBeVisible();
      await sheet.locator("xpath=..").locator(".sheet-scrim").tap({ position: { x: 10, y: 10 } });
      await expect(sheet).toHaveCount(0);

      await first.dispatchEvent("contextmenu");
      await expect(sheet.getByRole("menuitem", { name: "Rename" })).toBeVisible();
      await expect(page.locator(".popover:not(.popover--sheet)")).toHaveCount(0);
      await sheet.getByRole("menuitem", { name: "Rename" }).tap();
      await expect(drawer(page).locator(".sb-rename")).toHaveAttribute("enterkeyhint", "done");
      await longPress(drawer(page).locator(".sb-rename"));
      await expect(sheet).toHaveCount(0);
      await expect(drawer(page).locator(".sb-rename")).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(drawer(page).locator(".sb-rename")).toHaveCount(0);

      await expect(rows(page).nth(1)).toContainText("Second page");
      await rows(page).nth(1).getByRole("button", { name: "Actions for Second page" }).tap();
      await sheet.getByRole("menuitem", { name: "Move up" }).tap();
      await expect(rows(page).first()).toContainText("Second page");
      await expect(sheet).toHaveCount(0);

      const before = page.url();
      await first.getByRole("button", { name: "Actions for First page" }).tap();
      await sheet.getByRole("menuitem", { name: "Add sub-page" }).tap();
      await expect(page).not.toHaveURL(before);
      await expect(drawer(page).locator(".sb-children .sb-children .sb-page[data-page-id]")).toHaveCount(1);

      // A level-1 parent and a level-1 leaf start at the same x.
      await openDrawer(page);
      const left = async (title: string) => (await box(rows(page).filter({ hasText: title }).first().locator(".sb-link"))).x;
      await expect(first.getByRole("button", { name: "Collapse First page" })).toBeVisible();
      expect(await left("First page")).toBe(await left("Second page"));
    });
  });
}

test.describe("CUJ-92 desktop guard", () => {
  test.use({ viewport: { width: 1300, height: 850 } });

  test("rows keep both hover actions, drag, and an anchored menu", async ({ page, context }) => {
    await openWorkspace(page, context);
    await drawer(page).locator(".sb-private-section .sb-team").hover();
    await drawer(page).locator(".sb-private-section .sb-new-page").click();
    const row = rows(page).first();
    await expect(row).toHaveAttribute("draggable", "true");
    await expect(row.locator(".sb-row-actions .icon-btn")).toHaveCount(2);
    await row.click({ button: "right" });
    await expect(page.locator(".popover")).toBeVisible();
    await expect(page.locator(".sheet")).toHaveCount(0);
    await expect(page.getByRole("menuitem", { name: "Move up" })).toHaveCount(0);
  });
});
