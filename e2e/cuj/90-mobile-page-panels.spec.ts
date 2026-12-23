import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, pixel7 } from "../helpers/mobile.ts";

async function openNewPage(page: Page, context: BrowserContext): Promise<void> {
  const user = await signIn(context, { email: uniqueEmail("cuj90"), name: "Panel Tester" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  await expect(page.locator(".scroller")).toBeVisible();
  const before = page.url();
  await page.keyboard.press("ControlOrMeta+Shift+N");
  await expect.poll(() => page.url()).not.toBe(before);
  await expect(page.getByLabel("Page title")).toBeFocused();
}

const actions = (page: Page) => page.getByRole("button", { name: "Page actions" });

/** Colours of the confirm dialog's title, its background and the body, with the title's WCAG contrast. */
const titleColours = (dialog: Locator) =>
  dialog.evaluate((el) => {
    const luminance = (color: string) => {
      const [r = 0, g = 0, b = 0] = (color.match(/[\d.]+/g) ?? []).slice(0, 3).map((part) => {
        const c = Number(part) / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const title = getComputedStyle(el.querySelector("h2")!).color;
    // The phone sheet paints the background on an ancestor of the dialog element.
    let surface: Element = el;
    while (surface.parentElement !== null && getComputedStyle(surface).backgroundColor === "rgba(0, 0, 0, 0)") surface = surface.parentElement;
    const [low = 0, high = 0] = [luminance(title), luminance(getComputedStyle(surface).backgroundColor)].sort((a, b) => a - b);
    return { title, body: getComputedStyle(document.body).color, contrast: (high + 0.05) / (low + 0.05) };
  });

async function expectReadableDeleteDialog(page: Page, press: (target: Locator) => Promise<void>): Promise<void> {
  await press(actions(page));
  await press(page.getByRole("menuitem", { name: /Move to Trash/i }));
  await press(page.locator(".trashed-banner").getByRole("button", { name: "Delete permanently" }));
  const dialog = page.getByRole("dialog", { name: /permanently/i });
  await expect(dialog).toBeVisible();
  const { title, body, contrast } = await titleColours(dialog);
  expect(title).toBe(body);
  expect(contrast).toBeGreaterThanOrEqual(4.5);
}

for (const [name, device] of [["Pixel 7", pixel7], ["iPhone 14", iphone14]] as const) {
  test.describe(`CUJ-90 mobile page panels, ${name}`, () => {
    test.use(device);

    test("PP-02: Activity fills the screen and Back closes it", async ({ page, context }) => {
      await openNewPage(page, context);
      await actions(page).tap();
      await page.getByRole("menuitem", { name: "Activity" }).tap();
      const panel = page.getByRole("dialog", { name: "Page activity" });
      const viewport = page.viewportSize()!;
      await expect
        .poll(() => panel.boundingBox())
        .toEqual({ x: 0, y: 0, width: viewport.width, height: viewport.height });
      const close = panel.getByRole("button", { name: "Close activity" });
      const box = (await close.boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.x).toBeLessThan(60);
      await close.tap();
      await expect(panel).toHaveCount(0);
    });

    // Full width is a desktop and web setting, as in Notion: the phone sheet offers neither switch (cuj/180).
    test("PP-04: the sheet has no layout switches", async ({ page, context }) => {
      await openNewPage(page, context);
      await actions(page).tap();
      await expect(page.locator(".popover--sheet").getByRole("menuitem", { name: "Activity" })).toBeVisible();
      await expect(page.getByRole("switch")).toHaveCount(0);
    });

    test("the banner's delete dialog has a readable title", async ({ page, context }) => {
      await openNewPage(page, context);
      await expectReadableDeleteDialog(page, (target) => target.tap());
    });
  });
}

test.describe("CUJ-90 desktop is unchanged", () => {
  test.use({ viewport: { width: 1300, height: 850 } });

  test("small switch, 360px activity panel, readable delete dialog", async ({ page, context }) => {
    await openNewPage(page, context);
    await actions(page).click();
    await page.getByRole("menuitem", { name: "Appearance" }).click();
    const knob = page.getByRole("switch", { name: "Full width" }).locator(".page-menu__switch");
    await expect(knob).toHaveCSS("width", "26px");
    await expect(knob).toHaveCSS("height", "15px");
    await page.getByRole("menuitem", { name: "Activity" }).click();
    const panel = page.getByRole("dialog", { name: "Page activity" });
    await expect(panel).toHaveCSS("width", "360px");
    await panel.getByRole("button", { name: "Close activity" }).click();
    await expectReadableDeleteDialog(page, (target) => target.click());
  });
});
