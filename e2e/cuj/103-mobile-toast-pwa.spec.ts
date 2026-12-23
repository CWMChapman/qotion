import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, openDrawer, pixel7 } from "../helpers/mobile.ts";

async function openWorkspace(page: Page, context: BrowserContext): Promise<string> {
  const user = await signIn(context, { email: uniqueEmail("cuj103"), name: "Toast Tester" });
  const base = `/u/${user.accountIndex}/w/${user.slug}`;
  await page.goto(base);
  return base;
}

/** Creates a page from the sidebar and returns its id. */
async function createPage(page: Page, press: (target: Locator) => Promise<void>): Promise<string> {
  await press(drawer(page).locator(".sb-new-page:visible").first());
  await expect(page).toHaveURL(/\/p\/[^/?]+$/);
  return new URL(page.url()).pathname.split("/").at(-1)!;
}

const box = async (target: Locator) => (await target.boundingBox())!;

async function expectInViewport(page: Page, target: Locator): Promise<void> {
  const { x, y, width, height } = await box(target);
  const viewport = page.viewportSize()!;
  expect(x).toBeGreaterThanOrEqual(0);
  expect(y).toBeGreaterThanOrEqual(0);
  expect(x + width).toBeLessThanOrEqual(viewport.width);
  expect(y + height).toBeLessThanOrEqual(viewport.height);
}

const drawer = (page: Page) => page.locator(".sidebar");
const toast = (page: Page) => page.locator(".toast").filter({ hasText: "to Trash" });
const tap = (target: Locator) => target.tap();

async function trashFromDrawer(page: Page, pageId: string): Promise<void> {
  const row = drawer(page).locator(`.sb-page[data-page-id="${pageId}"]`);
  await row.locator("[aria-label^='Actions for ']").tap();
  await page.getByRole("menuitem", { name: "Move to Trash" }).tap();
  await expect(toast(page)).toBeVisible();
}

test.describe.configure({ timeout: 90_000 });

for (const [name, device] of [["Pixel 7", pixel7], ["iPhone 14", iphone14]] as const) {
  test.describe(`CUJ-103 mobile toast and PWA, ${name}`, () => {
    test.use({ ...device, serviceWorkers: "block" });

    test("the toast is full width, above the drawer footer, with 44px buttons", async ({ page, context }) => {
      const base = await openWorkspace(page, context);
      await openDrawer(page);
      const pageId = await createPage(page, tap);
      await page.goto(base);
      await openDrawer(page);
      await trashFromDrawer(page, pageId);
      // Focus holds the countdown, so a slow machine cannot expire the toast mid-test.
      await toast(page).getByRole("button", { name: "Undo" }).focus();

      await expectInViewport(page, toast(page));
      expect((await box(toast(page))).width).toBe(page.viewportSize()!.width - 24);
      for (const button of [toast(page).getByRole("button", { name: "Undo" }), toast(page).getByRole("button", { name: "Dismiss notification" })]) {
        const size = await box(button);
        expect(size.width).toBeGreaterThanOrEqual(44);
        expect(size.height).toBeGreaterThanOrEqual(44);
      }
      const bottom = await box(toast(page));
      const settings = await box(drawer(page).getByRole("link", { name: "Settings" }));
      const trash = await box(drawer(page).getByRole("link", { name: "Trash" }));
      expect(bottom.y + bottom.height).toBeLessThanOrEqual(Math.min(trash.y, settings.y));

      // Drawer closed: the toast sits at the bottom edge.
      // The actions sheet owns Escape until its exit animation ends.
      await expect(page.locator(".sheet-root")).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(page.locator(".app")).toHaveClass(/sb-closed/);
      await expect
        .poll(async () => {
          const shown = await box(toast(page));
          return page.viewportSize()!.height - (shown.y + shown.height);
        })
        .toBeLessThanOrEqual(24);

      // Keyboard open (emulation has none, so set what viewportInsets would): the toast sits on top of it.
      await page.evaluate(() => {
        document.documentElement.setAttribute("data-kb-open", "");
        document.documentElement.style.setProperty("--kb-inset", "300px");
      });
      const innerHeight = await page.evaluate(() => window.innerHeight);
      await expect
        .poll(async () => {
          const shown = await box(toast(page));
          return Math.abs(shown.y + shown.height - (innerHeight - 300 - 12));
        })
        .toBeLessThanOrEqual(1);
    });

    test("the offline details open as a bubble without a scrim", async ({ page, context }) => {
      await openWorkspace(page, context);
      await openDrawer(page);
      await createPage(page, tap);
      const title = page.locator(".page-title");
      // The editor is a lazy chunk: it must be loaded before the network goes.
      await expect(page.locator(".page-body .bn-editor")).toBeVisible();

      // An overwrite notice is what makes the pill tappable: rename offline, then answer the replay with `overwrote`.
      await context.setOffline(true);
      await title.fill("Renamed offline");
      await title.blur();
      const pill = page.locator(".offline-indicator__pill");
      await expect(pill).toContainText("1 pending");
      await page.route("**/api/v1/workspaces/*/pages/*", (route) =>
        route.request().method() === "PATCH" ? route.fulfill({ json: { overwrote: ["title"] } }) : route.fallback(),
      );
      await context.setOffline(false);
      await expect(pill).toHaveText("Sync notice");

      await context.setOffline(true);
      try {
        await expect(pill).toContainText("Offline");
        await pill.tap();
        const bubble = page.locator(".offline-indicator__popover");
        await expect(bubble).toBeVisible();
        await expect(page.locator(".sheet-scrim")).toHaveCount(0);
        await expectInViewport(page, bubble);
      } finally {
        await context.setOffline(false);
      }
    });
  });
}

test.describe("CUJ-103 PWA head", () => {
  test.use(pixel7);

  test("manifest id, standalone meta tags and the app favicon", async ({ page }) => {
    await page.goto("/");
    const manifest = (await (await page.request.get("/manifest.webmanifest")).json()) as { id?: string };
    expect(manifest.id).toBe("/");
    for (const tag of ["apple-mobile-web-app-status-bar-style", "apple-mobile-web-app-title", "mobile-web-app-capable"]) {
      await expect(page.locator(`meta[name="${tag}"]`)).toHaveCount(1);
    }
    await expect(page.locator('meta[name="viewport"]')).toHaveAttribute("content", /interactive-widget=resizes-content/);
    const href = await page.locator('link[rel="icon"]').getAttribute("href");
    expect(href).toMatch(/\/icons\/[^/]+$/);
    expect((await page.request.get(href!)).status()).toBe(200);
  });
});

test.describe("CUJ-103 desktop", () => {
  test.use({ viewport: { width: 1300, height: 850 } });

  test("the toast stays a small centred pill", async ({ page, context }) => {
    const base = await openWorkspace(page, context);
    const pageId = await createPage(page, (target) => target.click());
    await page.goto(base);
    const row = drawer(page).locator(`.sb-page[data-page-id="${pageId}"]`);
    await row.hover();
    await row.locator("[aria-label^='Actions for ']").click();
    await page.getByRole("menuitem", { name: "Move to Trash" }).click();
    const pill = await box(toast(page));
    expect(pill.width).toBeLessThanOrEqual(560);
    expect(Math.abs(pill.x + pill.width / 2 - 650)).toBeLessThanOrEqual(1);
    expect(850 - (pill.y + pill.height)).toBe(20);
    expect((await box(toast(page).getByRole("button", { name: "Undo" }))).height).toBeLessThan(44);
  });
});
