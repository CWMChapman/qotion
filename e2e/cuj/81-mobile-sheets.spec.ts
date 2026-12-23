import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, pixel7 } from "../helpers/mobile.ts";

async function openWorkspace(page: Page, context: BrowserContext): Promise<{ base: string; databaseId: string }> {
  const user = await signIn(context, { email: uniqueEmail("cuj81"), name: "Sheet Tester" });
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

const sheet = (page: Page) => page.locator("[role='dialog'] .popover--sheet:visible");
const scrim = (page: Page) => page.locator(".sheet-root:not(.sheet-root--leaving) .sheet-scrim");
const panelTransform = (page: Page) => css(page.locator(".sheet-root:not(.sheet-root--leaving) .sheet"), "transform");
const tapScrim = (page: Page) => scrim(page).tap({ position: { x: 20, y: 20 } });

async function expectBottomSheet(page: Page): Promise<void> {
  await expect(sheet(page)).toBeVisible();
  await expect.poll(() => panelTransform(page)).toBe("none");
  // The panel, not its content: a long list scrolls inside it.
  const box = (await page.locator(".sheet-root:not(.sheet-root--leaving) .sheet").boundingBox())!;
  const { width, height } = page.viewportSize()!;
  expect([box.x, box.width]).toEqual([0, width]);
  expect(Math.abs(box.y + box.height - height)).toBeLessThanOrEqual(1);
}

async function openPage(page: Page, base: string, id: string): Promise<void> {
  await page.goto(base);
  await expect(page.locator(".scroller")).toBeVisible();
  await page.goto(`${base}/p/${id}`);
  await expect(page.locator(".db-title")).toBeVisible({ timeout: 20_000 });
}

const pageActions = (page: Page) => page.getByRole("button", { name: "Page actions" }).first();

for (const [name, device] of [["Pixel 7", pixel7], ["iPhone 14", iphone14]] as const) {
  test.describe(`CUJ-81 mobile sheets, ${name}`, () => {
    // Each test imports a 111-row workspace.
    test.describe.configure({ timeout: 60_000 });
    test.use(device);

    test("the page menu is a bottom sheet with touch rows that a scrim tap or Back closes", async ({ page, context }) => {
      const { base, databaseId } = await openWorkspace(page, context);
      await openPage(page, base, databaseId);
      const url = page.url();

      await pageActions(page).tap();
      await expectBottomSheet(page);
      for (const item of await sheet(page).getByRole("menuitem").all()) {
        expect((await item.boundingBox())!.height).toBeGreaterThanOrEqual(48);
        expect(await css(item, "font-size")).toBe("16px");
      }
      await expect(sheet(page).locator("kbd:visible")).toHaveCount(0);
      await tapScrim(page);
      await expect(page.locator(".popover--sheet")).toHaveCount(0);

      await pageActions(page).tap();
      await expect(sheet(page)).toBeVisible();
      await page.goBack();
      await expect(page.locator(".popover--sheet")).toHaveCount(0);
      expect(page.url()).toBe(url);
      await page.goBack();
      await expect.poll(() => page.url()).not.toBe(url);
    });

    test("the page menu opened while a database loads stays open once it has loaded", async ({ page, context }) => {
      const { base, databaseId } = await openWorkspace(page, context);
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      await page.route(`**/api/v1/**/collections/${databaseId}**`, async (route) => {
        await held;
        await route.continue();
      });
      await openPage(page, base, databaseId);
      await expect(page.locator(".database--loading")).toBeVisible();
      await pageActions(page).tap();
      await expect(sheet(page)).toBeVisible();
      release();
      await expect(page.locator(".view-bar")).toBeVisible();
      await expect(sheet(page)).toBeVisible();
    });

    test("the sheet slides in, and only fades with reduced motion", async ({ page, context }) => {
      const { base, databaseId } = await openWorkspace(page, context);
      await openPage(page, base, databaseId);
      // Sampled in the page: a round trip per read could outlast the 240ms animation.
      const sample = () =>
        pageActions(page).evaluate(async (button: HTMLElement) => {
          button.click();
          await new Promise((resolve) => setTimeout(resolve, 60));
          return getComputedStyle(document.querySelector(".sheet")!).transform;
        });
      expect(await sample()).not.toBe("none");
      await expect.poll(() => panelTransform(page)).toBe("none");
      await tapScrim(page);
      await expect(page.locator(".sheet-root")).toHaveCount(0);

      await page.emulateMedia({ reducedMotion: "reduce" });
      expect(await sample()).toBe("none");
    });

    test("a picker opened from a sheet is a panel of the same sheet", async ({ page, context }) => {
      const { base, databaseId } = await openWorkspace(page, context);
      await openPage(page, base, databaseId);
      const url = page.url();

      await page.getByRole("button", { name: "Sort", exact: true }).first().tap();
      await sheet(page).getByRole("button", { name: "Add sort" }).tap();
      const property = sheet(page).getByRole("button", { name: "Sort property" });
      const name = (await property.innerText()).trim();

      const back = page.getByRole("button", { name: "Back", exact: true });
      await property.tap();
      await expect(back).toBeVisible();
      await expect(page.locator(".sheet__title")).toHaveText(name);
      await expect(scrim(page)).toHaveCount(1);
      await back.tap();
      await expect(back).toHaveCount(0);
      await expect(property).toBeVisible();

      await property.tap();
      await expect(back).toBeVisible();
      await page.goBack();
      await expect(back).toHaveCount(0);
      await expect(property).toBeVisible();
      expect(page.url()).toBe(url);
      await page.goBack();
      await expect(page.locator(".popover--sheet")).toHaveCount(0);
      expect(page.url()).toBe(url);
    });

    test("a search filter menu is a short sheet over the palette", async ({ page, context }) => {
      const { base, databaseId } = await openWorkspace(page, context);
      await openPage(page, base, databaseId);
      await page.keyboard.press("Control+k");
      const palette = page.getByRole("dialog", { name: "Search" });
      await expect(palette).toBeVisible();

      // The phone palette holds a history entry of its own (Back closes it).
      const overlay = () => page.evaluate(() => (history.state as { tnOverlay?: number } | null)?.tnOverlay ?? null);
      const own = await overlay();
      await palette.getByRole("button", { name: /^Sort:/ }).tap();
      await expectBottomSheet(page);
      expect((await page.locator(".sheet").boundingBox())!.height).toBeLessThanOrEqual(200);
      await tapScrim(page);
      await expect(page.locator(".popover--sheet")).toHaveCount(0);
      // The sheet gives its history entry back, which must not close the palette.
      await expect.poll(overlay).toBe(own);
      await expect(palette).toBeVisible();
    });

    test("value editors: a list keeps the keyboard down, a text editor raises it", async ({ page, context }) => {
      const { base, databaseId } = await openWorkspace(page, context);
      await openPage(page, base, databaseId);
      await page.locator(".t-row.t-body .open-btn").first().dispatchEvent("click");
      const prop = (label: string) => page.locator(".row-prop", { hasText: label }).first().locator(".row-prop-value");

      await page.getByRole("button", { name: /\d+ more propert/ }).tap();
      await prop("Format").tap();
      await expectBottomSheet(page);
      await expect(sheet(page).locator(".option-search input")).not.toBeFocused();
      await tapScrim(page);
      await expect(page.locator(".popover--sheet")).toHaveCount(0);

      await prop("Learnings").tap();
      await expect(sheet(page).locator("textarea")).toBeFocused();
      await expectBottomSheet(page);
    });

    test("in-app links have no iOS link preview", async ({ page, context }) => {
      const { base, databaseId } = await openWorkspace(page, context);
      await openPage(page, base, databaseId);
      await expect(page.locator(".sidebar a[href]").first()).toBeAttached();
      // Chromium and desktop WebKit drop the property, so the served rules are read as text and then matched
      // against the links. Dev injects <style> elements; a prod build links minified files.
      const links = await page.evaluate(async (path) => {
        const inline = [...document.querySelectorAll("style")].map((el) => el.textContent ?? "");
        const sheets = [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')]
          .filter((el) => new URL(el.href).origin === location.origin)
          .map(async (el) => (await fetch(el.href)).text());
        const css = [...inline, ...(await Promise.all(sheets))].join("\n").replace(/\/\*[\s\S]*?\*\//g, "");
        const rules = [...css.matchAll(/([^{}]+)\{[^{}]*-webkit-touch-callout:\s*none/g)].map((match) => match[1]!.trim());
        const suppressed = (a: Element): boolean => rules.some((selector) => a.matches(selector));
        const probe = (href: string): boolean => {
          const a = document.body.appendChild(document.createElement("a"));
          a.setAttribute("href", href);
          const result = suppressed(a);
          a.remove();
          return result;
        };
        const real = [...document.querySelectorAll('a[href^="/"]')];
        return {
          real: real.length,
          realWithPreview: real.filter((a) => !suppressed(a)).map((a) => a.outerHTML),
          relative: probe(path),
          absolute: probe(`${location.origin}${path}?v=1`),
          // Pasted into a page body: the workspace home, inbox and search addresses.
          workspace: ["", "/inbox", "/search"].map((tail) => probe(`${location.origin}${path.replace(/\/p\/.*$/, "")}${tail}`)),
          external: probe("https://example.com/docs"),
        };
      }, `${base}/p/${databaseId}`);
      expect(links.real).toBeGreaterThan(0);
      expect(links).toMatchObject({ realWithPreview: [], relative: true, absolute: true, workspace: [true, true, true], external: false });
    });
  });
}

test.describe("CUJ-81 desktop guard", () => {
  test.describe.configure({ timeout: 60_000 });
  test.use({ viewport: { width: 1300, height: 850 } });

  test("menus stay small popovers anchored to their button", async ({ page, context }) => {
    const { base, databaseId } = await openWorkspace(page, context);
    await openPage(page, base, databaseId);
    const button = pageActions(page);
    await button.click();

    const popover = page.locator(".popover");
    await expect(popover).toBeVisible();
    await expect(page.locator(".popover--sheet, .sheet-root")).toHaveCount(0);
    const [box, anchor] = [(await popover.boundingBox())!, (await button.boundingBox())!];
    expect(box.width).toBe(250);
    expect(box.y).toBeCloseTo(anchor.y + anchor.height + 4, 0);
    const item = popover.getByRole("menuitem", { name: /Copy link/ }).first();
    expect((await item.boundingBox())!.height).toBe(28);
    await expect(popover.locator("kbd").first()).toBeVisible();
  });
});
