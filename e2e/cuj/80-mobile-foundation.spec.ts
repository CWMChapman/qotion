import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, openDrawer, pixel7 } from "../helpers/mobile.ts";

async function openWorkspace(page: Page, context: BrowserContext): Promise<{ base: string; databaseId: string }> {
  const user = await signIn(context, { email: uniqueEmail("cuj80"), name: "Mobile Tester" });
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
  return { base: `/u/${user.accountIndex}/w/${user.slug}`, databaseId: collectionPageId };
}

const css = (target: Locator, property: string) =>
  target.evaluate((el, name) => getComputedStyle(el).getPropertyValue(name), property);

const styleRules = (page: Page) =>
  page.evaluate(() => [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules].map((rule) => rule.cssText)));

async function expectTouchInput(input: Locator): Promise<void> {
  await expect(input).toBeVisible();
  expect(parseFloat(await css(input, "font-size"))).toBeGreaterThanOrEqual(16);
  expect((await input.boundingBox())!.height).toBeGreaterThanOrEqual(44);
}

async function expectInlineInput(input: Locator): Promise<void> {
  await expect(input).toBeVisible();
  expect(parseFloat(await css(input, "font-size"))).toBeGreaterThanOrEqual(16);
  expect((await input.boundingBox())!.height).toBeLessThan(44);
}

const newPageButton = (page: Page) => page.locator(".sidebar .icon-btn.sb-new-page:visible, .sidebar .icon-btn[aria-label='New page']:visible").first();

for (const [name, device] of [["Pixel 7", pixel7], ["iPhone 14", iphone14]] as const) {
  test.describe(`CUJ-80 mobile foundation, ${name}`, () => {
    test.use(device);

    test("inputs are 16px and 44px tall, and larger titles keep their size", async ({ page, context }) => {
      test.setTimeout(60_000);
      const { base, databaseId } = await openWorkspace(page, context);

      await page.goto(`${base}/trash`);
      await expectTouchInput(page.getByRole("searchbox", { name: "Search trash" }));

      await page.goto(`${base}/settings/workspace`);
      await expectTouchInput(page.locator(".workspace-settings__input").first());

      await page.goto(`${base}/p/${databaseId}`);
      await page.locator(".main").getByRole("button", { name: "Search", exact: true }).tap();
      await expectTouchInput(page.getByRole("textbox", { name: "Search this view" }));
      expect(parseFloat(await css(page.locator(".db-title"), "font-size"))).toBeGreaterThan(16);
    });

    test("root does not overscroll, the keyboard variables are set and icon buttons have a 44px target", async ({ page, context }) => {
      const { base } = await openWorkspace(page, context);
      await page.goto(base);
      await expect(page.locator(".scroller")).toBeVisible();

      expect(await css(page.locator("html"), "overscroll-behavior-y")).toBe("none");
      const vvh = await css(page.locator("html"), "--vvh");
      expect(parseFloat(vvh)).toBeCloseTo(await page.evaluate(() => window.innerHeight), 0);
      expect(await css(page.locator("html"), "--kb-inset")).toBe("0px");

      // Chromium has no safe area to emulate, so assert the rule itself.
      const rules = await styleRules(page);
      expect(rules.some((text) => /\.app \.scroller \{[^}]*padding-bottom: env\(/.test(text))).toBe(true);

      await openDrawer(page);
      const button = newPageButton(page);
      await expect(button).toBeVisible();
      expect(await css(button, "touch-action")).toBe("manipulation");
      await expect
        .poll(() =>
          button.evaluate((el) => {
            const box = el.getBoundingClientRect();
            const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
            const edges = [[x - 21, y], [x + 21, y], [x, y - 21], [x, y + 21]];
            return edges.every(([px, py]) => el.contains(document.elementFromPoint(px!, py!)));
          }),
        )
        .toBe(true);
    });

    test("renaming a sidebar page keeps the row height", async ({ page, context }) => {
      const { base } = await openWorkspace(page, context);
      await page.goto(base);
      await openDrawer(page);

      const row = page.locator(".sidebar .sb-page:has([aria-label^='Actions for '])").first();
      await expect(row).toBeVisible();
      const height = (await row.boundingBox())!.height;
      // Row actions are hover-revealed, so the click is dispatched rather than tapped.
      await row.locator("[aria-label^='Actions for ']").dispatchEvent("click");
      await page.getByRole("menuitem", { name: "Rename" }).tap();

      const input = page.locator(".sidebar .sb-rename");
      await expectInlineInput(input);
      expect((await input.locator("xpath=ancestor::*[contains(concat(' ', @class, ' '), ' sb-page ')][1]").boundingBox())!.height).toBe(height);
    });

    test("the offline pill stays above the home indicator", async ({ page, context }) => {
      const { base } = await openWorkspace(page, context);
      await page.goto(base);
      await expect(page.locator(".scroller")).toBeVisible();
      await context.setOffline(true);

      const pill = page.locator(".offline-indicator__pill");
      await expect(pill).toBeVisible();
      const box = (await pill.boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual((await page.evaluate(() => window.innerHeight)) - 12);

      // The plain pill is not a button and Chromium has no safe area, so assert the rules themselves.
      const rules = await styleRules(page);
      expect(rules.some((text) => /\.offline-indicator \{[^}]*bottom: calc\(12px \+ env\(safe-area-inset-bottom/.test(text))).toBe(true);
      // The prod minifier merges selectors with the same declarations into one list.
      expect(rules.some((text) => /\.offline-indicator__pill--interactive(?:, [^{}]*)? \{[^}]*min-height: 44px/.test(text))).toBe(true);
    });
  });
}

test.describe("CUJ-80 desktop guard", () => {
  test.use({ viewport: { width: 1300, height: 850 } });

  test("desktop sizes and scrolling are unchanged", async ({ page, context }) => {
    const { base } = await openWorkspace(page, context);
    await page.goto(`${base}/trash`);
    const search = page.getByRole("searchbox", { name: "Search trash" });
    await expect(search).toBeVisible();
    expect(await css(search, "font-size")).toBe("14px");
    expect(await css(page.locator(".scroller"), "padding-bottom")).toBe("0px");
    expect(await css(page.locator("html"), "overscroll-behavior-y")).toBe("auto");

    const box = (await newPageButton(page).boundingBox())!;
    expect([box.width, box.height]).toEqual([28, 28]);
  });
});
