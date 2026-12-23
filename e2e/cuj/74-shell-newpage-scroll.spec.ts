import { expect, test } from "@playwright/test";
import type { BrowserContext, Page, Request } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

async function openHome(page: Page, context: BrowserContext, tag: string): Promise<SignedIn> {
  await page.setViewportSize({ width: 1300, height: 600 });
  const user = await signIn(context, { email: uniqueEmail(tag), name: "Shell Tester" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  await expect(page.locator(".sidebar")).toBeVisible();
  return user;
}

async function newPage(page: Page): Promise<string> {
  const before = page.url();
  await page.getByRole("button", { name: "New page in Private", exact: true }).click();
  await expect(page).toHaveURL((url) => url.href !== before && /\/p\/[^/]+$/.test(url.pathname));
  return new URL(page.url()).pathname.split("/").pop() ?? "";
}

test.describe("CUJ-74 shell: new page typing, scroll restore, shortcuts", () => {
  test("keys typed while a new page is being created never rename the open page", async ({ page, context }) => {
    await openHome(page, context, "cuj74-type");
    const oldId = await newPage(page);
    const title = page.getByLabel("Page title");
    const saved = page.waitForResponse((res) => res.request().method() === "PATCH" && res.url().includes(oldId));
    await title.fill("Old page");
    await saved;

    await page.route(/\/api\/v1\/workspaces\/[^/]+\/pages$/, async (route) => {
      if (route.request().method() === "POST") await new Promise((done) => setTimeout(done, 1500));
      await route.continue();
    });
    const patches: Request[] = [];
    page.on("request", (req) => {
      if (req.method() === "PATCH" && req.url().includes(oldId)) patches.push(req);
    });

    await title.click();
    await page.keyboard.press("ControlOrMeta+Shift+N");
    // The user keeps typing while the server is still creating the page.
    await page.waitForTimeout(150);
    await page.keyboard.type("Next");
    await expect(page).toHaveURL((url) => !url.pathname.endsWith(oldId));
    await expect(title).not.toHaveValue("Old page");
    expect(patches).toEqual([]);

    await page.goto(page.url().replace(/[^/]+$/, oldId));
    await expect(title).toHaveValue("Old page");
  });

  test("Back restores the scroll position and a new page starts at the top", async ({ page, context }) => {
    test.setTimeout(90_000);
    const user = await openHome(page, context, "cuj74-scroll");
    const imported = await page.request.post("/api/test/import", {
      headers: {
        Origin: new URL(page.url()).origin,
        "X-TN-Account": String(user.accountIndex),
        "X-TN-User": user.userId,
      },
      data: { workspaceSlug: user.slug },
    });
    expect(imported.status()).toBe(200);
    await page.reload();

    await page.locator(".sidebar").getByRole("link", { name: "Event Planner" }).first().click();
    await expect(page.locator(".view-table")).toBeVisible();
    const scroller = page.locator(".scroller");
    const scrollTop = (): Promise<number> => scroller.evaluate((el) => el.scrollTop);
    await expect.poll(() => scroller.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(1200);
    await scroller.evaluate((el) => (el.scrollTop = 1200));

    await page.locator(".sidebar").getByRole("link", { name: "Home" }).click();
    await expect.poll(scrollTop).toBe(0);
    await page.goBack();
    await expect.poll(scrollTop).toBeGreaterThan(1150);
    expect(await scrollTop()).toBeLessThan(1250);

    await newPage(page);
    await expect(page.getByLabel("Page title")).toBeVisible({ timeout: 20_000 });
    expect(await scrollTop()).toBe(0);
  });

  test("shortcuts are off under a modal and the sidebar collapse is animated", async ({ page, context }) => {
    const user = await openHome(page, context, "cuj74-modal");
    const url = `/u/${user.accountIndex}/w/${user.slug}/settings/api-tokens`;
    await page.goto(url);
    await page.getByRole("button", { name: "New token" }).click();
    const dialog = page.getByRole("dialog", { name: "Create API token" });
    await expect(dialog).toBeVisible();

    await page.keyboard.press("ControlOrMeta+Shift+N");
    await page.keyboard.press("ControlOrMeta+k");
    // Long enough for a wrongly started create to have navigated.
    await page.waitForTimeout(500);
    expect(new URL(page.url()).pathname).toBe(url);
    await expect(dialog).toBeVisible();
    await expect(page.getByRole("dialog", { name: "Search" })).toHaveCount(0);

    await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
    const sidebar = page.locator(".sidebar");
    await expect(sidebar).toBeVisible();
    const duration = await sidebar.evaluate((el) => parseFloat(getComputedStyle(el).transitionDuration));
    expect(duration).toBeGreaterThan(0);
    await page.keyboard.press("ControlOrMeta+\\");
    await expect(sidebar).toBeHidden();
    await page.keyboard.press("ControlOrMeta+\\");
    await expect(sidebar).toBeVisible();
  });
});
