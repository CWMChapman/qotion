import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test.use({ viewport: { width: 1300, height: 800 } });

const sidebar = (page: Page) => page.getByRole("navigation", { name: "Sidebar" });

async function openHome(page: Page): Promise<void> {
  const user = await signIn(page.context(), { email: uniqueEmail("cuj147"), name: "Shell Tester" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
}

/** Waits for the page that `open` navigates to, then names it. */
async function createPage(page: Page, name: string, open?: () => Promise<void>): Promise<void> {
  const before = page.url();
  if (open === undefined) await sidebar(page).getByRole("button", { name: "New page", exact: true }).click();
  else await open();
  await expect.poll(() => page.url()).not.toBe(before);
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  const pageId = new URL(page.url()).pathname.split("/").at(-1) ?? "";
  const saved = page.waitForResponse(
    (res) => res.request().method() === "PATCH" && res.url().includes(`/pages/${pageId}`) && res.ok(),
  );
  await page.getByRole("textbox", { name: "Page title" }).fill(name);
  await saved;
  await page.getByRole("textbox", { name: "Page title" }).blur();
}

async function addSubPage(page: Page, parent: string, name: string): Promise<void> {
  await createPage(page, name, async () => {
    await sidebar(page).getByText(parent, { exact: true }).hover();
    await sidebar(page).getByRole("button", { name: `Add sub-page in ${parent}`, exact: true }).click();
  });
}

test.describe("CUJ-147 app shell", () => {
  test("Home keeps recents across a reload, drops a trashed page and names the tab", async ({ page }) => {
    await openHome(page);
    for (const name of ["Alpha", "Bravo", "Charlie"]) await createPage(page, name);
    await page.getByRole("link", { name: "Home" }).click();
    await page.reload();
    const cards = page.locator(".home-card-title");
    await expect(cards).toHaveText(["Charlie", "Bravo", "Alpha"]);
    await expect(page).toHaveTitle("Home");

    await page.locator(".home-card").filter({ hasText: "Bravo" }).click();
    await expect(page.getByRole("textbox", { name: "Page title" })).toHaveValue("Bravo");
    await page.locator(".topbar").getByRole("button", { name: "Page actions" }).click();
    await page.getByRole("menuitem", { name: /Move to Trash/ }).click();
    await expect(sidebar(page).getByText("Bravo", { exact: true })).toHaveCount(0);
    await page.getByRole("link", { name: "Home" }).click();
    await expect(cards).toHaveText(["Charlie", "Alpha"]);
  });

  test("the update banner takes its height from the shell", async ({ page }) => {
    await page.route("**/api/v1/meta", async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as Record<string, unknown>;
      await route.fulfill({ response, json: { ...body, minClientVersion: "999.0.0" } });
    });
    await openHome(page);
    await expect(page.getByText("A new version is available")).toBeVisible();
    await expect(sidebar(page).getByText("Settings", { exact: true })).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBeLessThanOrEqual(0);
  });

  test("a long current crumb is cut at its share of the bar, a short one is whole", async ({ page }) => {
    await openHome(page);
    const current = page.locator(".topbar .crumb.current .crumb__label");
    const cut = () => current.evaluate((el) => el.scrollWidth > el.clientWidth);
    await createPage(page, "Short title");
    await expect(current).toHaveText("Short title");
    expect(await cut()).toBe(false);
    await page.getByRole("textbox", { name: "Page title" }).fill("A very long page title ".repeat(6));
    await expect.poll(cut).toBe(true);
    const width = (selector: string) => page.locator(selector).evaluate((el) => el.getBoundingClientRect().width);
    const share = async () => 0.4 * (await width(".topbar .crumbs"));
    const wrap = () => width(".topbar .crumb-wrap:last-child");
    expect(Math.abs((await wrap()) - (await share()))).toBeLessThanOrEqual(1);
    // The bar ends on the 900px content column, so only a full-width page has a share above 240px.
    await page.setViewportSize({ width: 1600, height: 800 });
    await page.getByRole("button", { name: "Page actions" }).click();
    await page.getByRole("menuitem", { name: "Appearance" }).click();
    await page.getByRole("switch", { name: "Full width" }).click();
    await page.keyboard.press("Escape");
    await expect(page.locator(".page--full-width")).toBeVisible();
    await expect.poll(wrap).toBeGreaterThan(240);
    expect(Math.abs((await wrap()) - (await share()))).toBeLessThanOrEqual(1);
    expect(await cut()).toBe(true);
  });

  test("a deep path shrinks the ancestors first", async ({ page }) => {
    await openHome(page);
    const names = ["First", "Second", "Third", "Fourth"].map((n) => `${n} ancestor with a rather long page title`);
    await createPage(page, names[0] ?? "");
    for (const [i, name] of [...names.slice(1), "Leaf"].entries()) {
      await addSubPage(page, names[i] ?? "", name);
    }
    const current = page.locator(".topbar .crumb.current .crumb__label");
    await expect(current).toHaveText("Leaf");
    const cut = (el: Element) => el.scrollWidth > el.clientWidth;
    const ancestors = page.locator(".topbar a.crumb .crumb__label").filter({ hasText: "ancestor" });
    await expect(ancestors).toHaveCount(names.length);
    await expect.poll(() => ancestors.evaluateAll((els) => els.every((el) => el.scrollWidth > el.clientWidth))).toBe(true);
    expect(await current.evaluate(cut)).toBe(false);
  });
});
