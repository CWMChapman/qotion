import { expect, test, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14 } from "../helpers/mobile.ts";

const SECTIONS = ["account", "appearance", "notifications", "workspace", "members", "teams", "connections", "api-tokens"];
const SHOTS = "test-results/design-160-161";
// The Workspace group is headed by the workspace icon (initial) and name.
const GROUP_LABELS = ["Account", /^M\s*Modal Tester's workspace$/, "Integrations"];

async function setup(page: Page): Promise<string> {
  const user = await signIn(page.context(), { email: uniqueEmail("cuj161"), name: "Modal Tester" });
  return `/u/${user.accountIndex}/w/${user.slug}`;
}

const dialog = (page: Page) => page.getByRole("dialog");
const nav = (page: Page) => page.getByRole("navigation", { name: "Settings sections" });
const settingsRow = (page: Page) => page.locator(".sidebar").getByRole("link", { name: "Settings" });
const loading = (page: Page) => page.locator('[role="status"][aria-label^="Loading"]');

/** Rows whose text or control leaves the section's two edges: the title's left, the column's right. */
const misalignedRows = (page: Page) =>
  page.locator(".settings-pane__inner").evaluate((inner) => {
    const right = inner.getBoundingClientRect().right;
    const left = inner.querySelector("h1")!.getBoundingClientRect().left;
    const off = (a: number, b: number) => Math.abs(a - b) > 1;
    return [...inner.querySelectorAll(".settings-row")]
      .filter((row) => {
        const text = row.querySelector(".settings-row__text");
        const control = row.querySelector(".settings-row__control");
        // A row inside an inset block (the profile, beside its avatar) has its own left edge.
        const inset = row.closest(".my-account__profile") !== null;
        return (
          (text !== null && !inset && off(text.getBoundingClientRect().left, left)) ||
          (control !== null && off(control.getBoundingClientRect().right, right))
        );
      })
      .map((row) => row.textContent);
  });

for (const scheme of ["light", "dark"] as const) {
  test.describe(`CUJ-161 settings modal, desktop, ${scheme}`, () => {
    test.use({ viewport: { width: 1280, height: 850 }, colorScheme: scheme });

    test("opens over the page, is one step of history, and closes back to it", async ({ page }) => {
      const base = await setup(page);
      await page.goto(base);
      await page.getByRole("button", { name: "New page", exact: true }).first().click();
      await expect(page).toHaveURL(/\/p\//);
      const url = page.url();
      await page.getByLabel("Page title").fill("Under the modal");
      await expect(page).toHaveTitle("Under the modal");
      // Make the page scroll, so there is a position to keep.
      await page.locator(".scroller > *").first().evaluate((el) => ((el as HTMLElement).style.minHeight = "3000px"));
      await page.locator(".scroller").evaluate((el) => (el.scrollTop = 300));
      const scrollTop = () => page.locator(".scroller").evaluate((el) => el.scrollTop);

      await settingsRow(page).click();
      await expect(dialog(page)).toHaveAttribute("aria-modal", "true");
      await expect(page).toHaveURL(`${base}/settings/appearance`);
      await expect(page).toHaveTitle("Settings");
      await expect(page.getByLabel("Page title")).toHaveValue("Under the modal");
      expect(await scrollTop()).toBe(300);
      await expect(dialog(page).locator("h1")).toHaveText(["Appearance"]);
      await expect(page.locator(".settings__group-label")).toHaveText(GROUP_LABELS);
      // One heading: nothing large still says "Settings".
      const bigSettings = await page.getByText("Settings", { exact: true }).evaluateAll(
        (all) => all.filter((el) => el.checkVisibility() && parseFloat(getComputedStyle(el).fontSize) >= 20).length,
      );
      expect(bigSettings).toBe(0);

      const length = await page.evaluate(() => history.length);
      await nav(page).getByRole("link", { name: "Members" }).click();
      await expect(page).toHaveURL(`${base}/settings/members`);
      await expect(dialog(page).locator("h1")).toHaveText(["Members"]);
      expect(await page.evaluate(() => history.length)).toBe(length);
      expect(await scrollTop()).toBe(300);

      await page.keyboard.press("Escape");
      await expect(dialog(page)).toHaveCount(0);
      await expect(page).toHaveURL(url);
      await expect(page).toHaveTitle("Under the modal");
      await expect(settingsRow(page)).toBeFocused();
      expect(await scrollTop()).toBe(300);

      await settingsRow(page).click();
      await nav(page).getByRole("link", { name: "Teamspaces" }).click();
      await page.goBack();
      await expect(dialog(page)).toHaveCount(0);
      await expect(page).toHaveURL(url);
      await page.goForward();
      await expect(dialog(page).locator("h1")).toHaveText(["Teamspaces"]);
      await expect(page.getByLabel("Page title")).toHaveValue("Under the modal");
    });

    test("a deep link opens over Home, and × replaces to it", async ({ page }) => {
      const base = await setup(page);
      await page.goto(`${base}/settings/teams`);
      await expect(dialog(page).locator("h1")).toHaveText(["Teamspaces"]);
      await expect(page.locator("h1.home-greeting")).toBeAttached();
      // No ring on open: the dialog holds focus, and the first Tab moves into the nav.
      await expect(dialog(page)).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(nav(page).getByRole("link").first()).toBeFocused();
      await page.getByRole("button", { name: "Close settings" }).click();
      await expect(dialog(page)).toHaveCount(0);
      await expect(page).toHaveURL(new RegExp(`${base}/?$`));
      await expect(page).toHaveTitle("Home");
      await page.goBack();
      await expect(dialog(page)).toHaveCount(0);
      await expect(page).not.toHaveURL(/\/settings/);
    });

    test("the page under the modal keeps its own query and layout", async ({ page }) => {
      const base = await setup(page);
      await page.goto(base);
      await page.getByRole("button", { name: "New page", exact: true }).first().click();
      await expect(page).toHaveURL(/\/p\//);
      await page.getByRole("button", { name: "Page actions" }).click();
      await page.getByRole("menuitem", { name: "Appearance" }).click();
      await page.getByRole("switch", { name: "Full width" }).click();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("switch", { name: "Full width" })).toHaveCount(0);
      const title = page.getByLabel("Page title");
      const width = (await title.boundingBox())!.width;
      await settingsRow(page).click();
      await expect(dialog(page)).toBeVisible();
      expect((await title.boundingBox())!.width).toBe(width);
    });

    test("Escape closes a confirm dialog before Settings", async ({ page }) => {
      const base = await setup(page);
      await page.goto(`${base}/settings/api-tokens`);
      await page.getByRole("button", { name: "New token" }).click();
      const create = page.getByRole("dialog", { name: "Create API token" });
      await create.getByLabel("Name").fill("escape order");
      await create.getByRole("button", { name: "Create token" }).click();
      const created = page.getByRole("dialog", { name: "Token created" });
      await expect(created.getByRole("button", { name: "Copy" })).toBeFocused();
      await page.keyboard.press("Escape");
      await page.locator(".api-tokens-tab__revoke").click();
      const confirm = page.getByRole("dialog", { name: "Revoke token?" });
      await expect(confirm).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(confirm).toHaveCount(0);
      await expect(page.locator(".settings-modal")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog(page)).toHaveCount(0);
    });

    test("every section loads; Escape closes an open popover first", async ({ page }) => {
      test.setTimeout(90_000);
      const base = await setup(page);
      await page.goto(base);
      await settingsRow(page).click();
      for (const section of SECTIONS) {
        await page.goto(`${base}/settings/${section}`);
        await expect(dialog(page).locator("h1")).toHaveCount(1);
        await expect(loading(page)).toHaveCount(0);
        expect(await misalignedRows(page), section).toEqual([]);
        if (["members", "teams", "api-tokens"].includes(section)) {
          // A fresh account is in its personal workspace, which has nobody to invite.
          const actions = section === "members" ? 0 : 1;
          await expect(dialog(page).locator(".settings-section__header .settings-section__action")).toHaveCount(actions);
        }
        if (section === "appearance" || section === "members") {
          await page.screenshot({ path: `${SHOTS}/settings-${section}-desktop-${scheme}.png` });
        }
      }
      await page.goto(`${base}/settings/workspace`);
      await page.getByRole("button", { name: "Change workspace icon" }).click();
      const search = page.getByRole("searchbox", { name: "Search emoji" });
      await expect(search).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(search).toHaveCount(0);
      await expect(dialog(page)).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog(page)).toHaveCount(0);
    });
  });

  test.describe(`CUJ-161 settings sheet, iPhone 14, ${scheme}`, () => {
    test.use({ ...iphone14, colorScheme: scheme });

    test("covers the app, with one heading per screen, and Back leaves it", async ({ page }) => {
      test.setTimeout(90_000);
      const base = await setup(page);
      await page.goto(base);
      await page.getByRole("button", { name: "Open sidebar" }).tap();
      await settingsRow(page).tap();
      // The sidebar may link straight to a section; the list is one step back from it.
      await expect(page.locator(".settings-sheet")).toBeVisible();
      await page.goto(`${base}/settings`);

      const sheet = page.locator(".settings-sheet");
      await expect(sheet.locator("h1")).toHaveText(["Settings"]);
      await expect(page.locator(".settings__group-label")).toHaveText(GROUP_LABELS);
      for (const row of await page.locator(".settings__row").all()) expect(Math.round((await row.boundingBox())!.height)).toBeGreaterThanOrEqual(48);
      expect(
        await page.evaluate(() => document.elementFromPoint(innerWidth / 2, innerHeight - 10)?.closest(".settings-sheet") !== null),
      ).toBe(true);

      await page.locator(".settings__row").filter({ hasText: "Members" }).tap();
      await expect(sheet.locator("h1")).toHaveText(["Members"]);
      await page.getByRole("button", { name: "Back to settings" }).tap();
      await expect(page).toHaveURL(`${base}/settings`);
      await page.getByRole("button", { name: "Close settings" }).tap();
      await expect(sheet).toHaveCount(0);
      await expect(page.locator(".sb-open-btn")).toBeVisible();

      for (const section of SECTIONS) {
        await page.goto(`${base}/settings/${section}`);
        await expect(sheet.locator("h1")).toHaveCount(1);
        await expect(loading(page)).toHaveCount(0);
        if (section === "teams" || section === "api-tokens") {
          const box = (await sheet.locator(".settings-section__action").boundingBox())!;
          expect(Math.round(box.height), section).toBeGreaterThanOrEqual(44);
          expect(Math.round(box.width), section).toBe(iphone14.viewport.width - 32);
        }
        expect(await sheet.evaluate((el) => [el, ...el.querySelectorAll(".settings-sheet__body")].every((e) => e.scrollWidth <= innerWidth)), section).toBe(true);
        if (section === "appearance" || section === "members") {
          await page.screenshot({ path: `${SHOTS}/settings-${section}-mobile-${scheme}.png` });
        }
      }
    });
  });
}
