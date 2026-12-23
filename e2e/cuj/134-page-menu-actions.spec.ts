import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

const OFFLINE = "You're offline — this needs a connection";

async function start(page: Page, context: BrowserContext): Promise<void> {
  const user = await signIn(context, { email: uniqueEmail("cuj134"), name: "Menu Actions Tester" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
}

/** A new page with a saved title; returns its URL. */
async function newPage(page: Page, title: string): Promise<string> {
  const before = page.url();
  await page.getByRole("button", { name: "New page in General", exact: true }).click();
  await expect(page).not.toHaveURL(before);
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  const field = page.getByRole("textbox", { name: "Page title" });
  await expect(field).toBeFocused({ timeout: 15_000 });
  const saved = page.waitForResponse((res) => res.request().method() === "PATCH" && res.ok());
  await page.keyboard.type(title);
  await saved;
  return page.url();
}

/** The app takes ⌘ or Ctrl from the user agent, which need not match the host running the test. */
async function duplicateKey(page: Page): Promise<string> {
  return page.evaluate(() => (navigator.userAgent.includes("Mac") ? "Meta+d" : "Control+d"));
}

async function menu(page: Page, item: string): Promise<void> {
  await page.getByRole("button", { name: "Page actions" }).click();
  await page.getByRole("menuitem", { name: item }).click();
}

test.describe("CUJ-134 page menu actions", () => {
  test.use({ viewport: { width: 1300, height: 850 } });
  test.setTimeout(120_000);

  test("Cmd+Z after the menu's Move to Trash restores that page, not an older one", async ({ page, context }) => {
    await start(page, context);
    const older = await newPage(page, "older");
    await newPage(page, "newer");
    const newer = page.url();

    await page.goto(older);
    await menu(page, "Move to Trash");
    await expect(page.getByRole("status").filter({ hasText: "Moved “older” to Trash" })).toBeVisible();

    // Same app session, so the older entry stays on the undo stack.
    await page.locator("nav, aside").getByText("newer", { exact: true }).first().click();
    await expect(page).toHaveURL(newer);
    await menu(page, "Move to Trash");
    await expect(page.getByRole("status").filter({ hasText: "Moved “newer” to Trash" })).toBeVisible();
    const restored = page.waitForResponse((res) => res.url().endsWith("/restore") && res.ok());
    await page.locator("main").click({ position: { x: 20, y: 300 } });
    await page.keyboard.press("ControlOrMeta+z");
    expect((await restored).url()).toContain(newer.split("/p/")[1]);

    await page.goto(older);
    await expect(page.getByRole("button", { name: "Restore page" })).toBeVisible();
  });

  test("Duplicate and Move to Trash say they need a connection while offline", async ({ page, context }) => {
    await start(page, context);
    await newPage(page, "offline page");
    const toast = page.getByRole("status").filter({ hasText: OFFLINE });
    await context.setOffline(true);
    await page.keyboard.press(await duplicateKey(page));
    await expect(toast.first()).toBeVisible();
    await expect(toast).toHaveCount(0, { timeout: 15_000 });
    await menu(page, "Move to Trash");
    await expect(toast.first()).toBeVisible();
    await context.setOffline(false);
  });

  test("a slow Duplicate does not pull the user off the page they moved to", async ({ page, context }) => {
    await start(page, context);
    const other = await newPage(page, "other");
    await newPage(page, "source");
    await page.route("**/duplicate", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 3_000));
      await route.continue();
    });
    await menu(page, "Duplicate");
    await expect(page.getByRole("status").filter({ hasText: "Duplicating…" })).toBeVisible();
    await page.locator("nav, aside").getByText("other", { exact: true }).first().click();
    await expect(page).toHaveURL(other);
    const editor = page.locator('.bn-editor[contenteditable="true"]');
    await editor.click();
    await page.keyboard.type("typed while copying");
    const done = page.getByRole("status").filter({ hasText: "Duplicated" });
    await expect(done.getByRole("button", { name: "Open" })).toBeVisible({ timeout: 15_000 });
    await expect(page).toHaveURL(other);
    await expect(editor).toContainText("typed while copying");
  });

  test("the Activity panel holds focus and shields the page from shortcuts", async ({ page, context }) => {
    await start(page, context);
    await newPage(page, "watched");
    let duplicates = 0;
    page.on("request", (req) => {
      if (req.url().endsWith("/duplicate")) duplicates += 1;
    });
    await menu(page, "Activity");
    const panel = page.getByRole("dialog", { name: "Page activity" });
    await expect(panel).toBeVisible();
    const inside = () => panel.evaluate((el) => el.contains(document.activeElement));
    await expect.poll(inside).toBe(true);
    for (let i = 0; i < 5; i += 1) {
      await page.keyboard.press("Tab");
      expect(await inside()).toBe(true);
    }
    await page.keyboard.press(await duplicateKey(page));
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Page actions" })).toBeFocused();
    expect(duplicates).toBe(0);
  });
});
