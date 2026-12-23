import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, openDrawer, pixel7 } from "../helpers/mobile.ts";

async function openWorkspace(page: Page, context: BrowserContext): Promise<{ base: string; databaseId: string }> {
  const user = await signIn(context, { email: uniqueEmail("cuj83"), name: "Drawer Tester" });
  const res = await page.request.post("/api/test/import", {
    headers: {
      Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
      "X-TN-Account": String(user.accountIndex),
      "X-TN-User": user.userId,
    },
    data: { workspaceSlug: user.slug },
  });
  expect(res.status()).toBe(200);
  const { collectionPageId } = (await res.json()) as { collectionPageId: string };
  const base = `/u/${user.accountIndex}/w/${user.slug}`;
  await page.goto(base);
  await expect(page.locator(".sidebar .sb-page").first()).toBeAttached();
  return { base, databaseId: collectionPageId };
}

const css = (target: Locator, property: string) =>
  target.evaluate((el, name) => getComputedStyle(el).getPropertyValue(name), property);

test.describe.configure({ timeout: 120_000 });

const app = (page: Page) => page.locator(".app");
const drawer = (page: Page) => page.locator(".sidebar");

async function expectTarget(target: Locator, width: number, height: number): Promise<void> {
  const box = (await target.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(width);
  expect(box.height).toBeGreaterThanOrEqual(height);
}

/** The source of every stylesheet: Chromium drops properties it does not know from the CSSOM. */
const styleSource = (page: Page) =>
  page.evaluate(async () => {
    const inline = [...document.querySelectorAll("style")].map((el) => el.textContent ?? "");
    const links = [...document.querySelectorAll<HTMLLinkElement>("link[rel=stylesheet]")];
    const linked = await Promise.all(links.map(async (el) => (await fetch(el.href)).text()));
    return [...inline, ...linked].join("\n");
  });

for (const [name, device] of [["Pixel 7", pixel7], ["iPhone 14", iphone14]] as const) {
  test.describe(`CUJ-83 mobile drawer, ${name}`, () => {
    test.use(device);

    test("creating a page or a row closes the drawer", async ({ page, context }) => {
      const { databaseId } = await openWorkspace(page, context);

      await openDrawer(page);
      const before = page.url();
      await drawer(page).locator(".sb-team .sb-new-page").first().tap();
      await expect(page).not.toHaveURL(before);
      await expect(app(page)).toHaveClass(/sb-closed/);
      const title = page.getByLabel("Page title");
      await expect(title).toHaveValue("");
      await title.tap();
      await page.keyboard.type("Hi");
      await expect(title).toHaveValue("Hi");

      await openDrawer(page);
      await drawer(page).locator(`.sb-page[data-page-id="${databaseId}"] [aria-label^="Actions for "]`).tap();
      await page.locator(".sheet").getByRole("menuitem", { name: "New row" }).tap();
      await expect(page).toHaveURL(/peek=/);
      await expect(app(page)).toHaveClass(/sb-closed/);
    });

    test("rows and buttons are touch sized, with callouts off and Settings last", async ({ page, context }) => {
      await openWorkspace(page, context);
      await openDrawer(page);

      expect((await drawer(page).boundingBox())!.width).toBeLessThanOrEqual(336);
      const heights = await drawer(page)
        .locator(".sb-scroll :is(.sb-item, .sb-page, .sb-label):visible")
        .evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().height));
      expect(heights.length).toBeGreaterThan(1);
      expect(Math.min(...heights)).toBeGreaterThanOrEqual(44);

      const row = drawer(page).locator(".sb-page:has([aria-label^='Actions for '])").first();
      await expectTarget(row.locator("[aria-label^='Actions for ']"), 44, 44);
      await expectTarget(row.locator(".sb-row-actions .icon-btn").first(), 44, 44);
      expect(await css(row.locator(".sb-row-actions"), "opacity")).toBe("1");
      await expect(drawer(page).locator(".sb-kbd")).toBeHidden();
      await expect(drawer(page).locator(".sb-collapse")).toBeHidden();

      const link = row.locator(".sb-link");
      expect(await css(link, "user-select")).toBe("none");
      expect(await styleSource(page)).toMatch(/\.sidebar a\s*\{[^}]*-webkit-touch-callout:\s*none/);

      // Chromium has no safe area to emulate, so assert the rule itself.
      const rules = await page.evaluate(() =>
        [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules].map((rule) => rule.cssText)),
      );
      expect(rules.some((text) => /\.sidebar \.sb-bottom \{[^}]*padding-bottom: env\(/.test(text))).toBe(true);
      const settings = drawer(page).locator(".sb-bottom .sb-item").last();
      await expect(settings).toHaveText("Settings");
      const box = (await settings.boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(await page.evaluate(() => window.innerHeight));
    });

    test("Escape and a swipe to the left close the drawer", async ({ page, context }) => {
      await openWorkspace(page, context);
      await openDrawer(page);
      await expect.poll(() => page.evaluate(() => document.activeElement?.closest(".sidebar") !== null)).toBe(true);
      await page.keyboard.press("Escape");
      await expect(app(page)).toHaveClass(/sb-closed/);
      await expect(drawer(page)).toBeHidden();
      await expect(page.locator(".sb-open-btn")).toBeFocused();

      await openDrawer(page);
      await drawer(page).evaluate((el) => {
        const at = (clientX: number) => ({ bubbles: true, touches: [new Touch({ identifier: 1, target: el, clientX, clientY: 300 })] });
        el.dispatchEvent(new TouchEvent("touchstart", at(250)));
        el.dispatchEvent(new TouchEvent("touchmove", at(130)));
        el.dispatchEvent(new TouchEvent("touchend", { bubbles: true }));
      });
      await expect(app(page)).toHaveClass(/sb-closed/);
    });

    test("the account menu has full-width touch rows", async ({ page, context }) => {
      await openWorkspace(page, context);
      await openDrawer(page);
      const trigger = drawer(page).locator(".account-switcher__trigger");
      await expectTarget(trigger, 44, 48);
      await trigger.tap();

      const sheet = page.locator(".popover--sheet.account-switcher__popover");
      await expect(sheet).toBeVisible();
      await expectTarget(sheet.getByRole("button", { name: /^Log out / }), 200, 44);
      await expectTarget(sheet.locator(".account-switcher__ws").first(), 200, 56);
      await expectTarget(sheet.locator(".account-switcher__action").first(), 200, 48);
    });
  });
}

test.describe("CUJ-83 mobile drawer, landscape", () => {
  test.use({ ...pixel7, viewport: { width: 700, height: 390 } });

  test("every tree row can be scrolled into view", async ({ page, context }) => {
    await openWorkspace(page, context);
    await openDrawer(page);
    const rows = drawer(page).locator(".sb-scroll :is(.sb-item, .sb-page):visible");
    for (const row of await rows.all()) {
      await row.scrollIntoViewIfNeeded();
      await expect(row).toBeInViewport({ ratio: 1 });
    }
    const settings = drawer(page).getByRole("link", { name: "Settings" });
    await settings.scrollIntoViewIfNeeded();
    await expect(settings).toBeInViewport({ ratio: 1 });
    expect(await css(drawer(page).locator(".sb-scroll"), "overflow-y")).toBe("visible");
  });
});

test.describe("CUJ-83 desktop guard", () => {
  test.use({ viewport: { width: 1300, height: 850 } });

  test("the sidebar keeps its size and stays open on a new page", async ({ page, context }) => {
    await openWorkspace(page, context);
    const row = drawer(page).locator(".sb-page:has([aria-label^='Actions for '])").first();
    expect((await row.boundingBox())!.height).toBe(30);
    expect((await drawer(page).boundingBox())!.width).toBeLessThan(320);
    expect(await css(drawer(page), "padding-top")).toBe("0px");
    expect(await css(drawer(page).locator(".sb-bottom"), "padding-bottom")).toBe("10px");
    await expect(drawer(page).locator(".sb-kbd")).toBeAttached();

    const before = page.url();
    await drawer(page).locator(".sb-team").first().hover();
    await drawer(page).locator(".sb-team .sb-new-page").first().click();
    await expect(page).not.toHaveURL(before);
    await expect(app(page)).toHaveClass(/sb-open/);
  });
});
