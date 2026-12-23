import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

const sidebar = (page: Page) => page.getByRole("navigation", { name: "Sidebar" });
const row = (page: Page, pageId: string) => sidebar(page).locator(`[data-page-id="${pageId}"]`);
const toast = (page: Page, text: string) => page.getByRole("status").filter({ hasText: text });

async function createPage(page: Page, name: string): Promise<string> {
  const before = page.url();
  await sidebar(page).getByRole("button", { name: "New page", exact: true }).click();
  await expect.poll(() => page.url()).not.toBe(before);
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  const pageId = new URL(page.url()).pathname.split("/").at(-1) ?? "";
  const saved = page.waitForResponse(
    (res) => res.request().method() === "PATCH" && res.url().includes(`/pages/${pageId}`) && res.ok(),
  );
  await page.getByLabel("Page title").fill(name);
  await saved;
  await expect(row(page, pageId)).toContainText(name);
  await page.getByLabel("Page title").blur();
  return pageId;
}

async function chooseFromRowMenu(page: Page, pageId: string, item: string): Promise<void> {
  await row(page, pageId).hover();
  await row(page, pageId).getByRole("button", { name: /^Actions for/ }).click();
  await page.getByRole("menuitem", { name: item }).click();
}

/** The row leaves optimistically; the toast (and the undo entry) arrive with the server's answer. */
async function trash(page: Page, pageId: string, name: string): Promise<void> {
  await chooseFromRowMenu(page, pageId, "Move to Trash");
  await expect(row(page, pageId)).toHaveCount(0);
  await expect(toast(page, `Moved “${name}” to Trash`)).toBeVisible();
}

async function setup(page: Page): Promise<void> {
  const user = await signIn(page.context(), { email: uniqueEmail("cuj72"), name: "Undo Tester" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
}

test.describe("CUJ-72 undo and toasts", () => {
  test("Cmd+Z walks back through trashes and closes the toast", async ({ page }) => {
    await setup(page);
    const first = await createPage(page, "Alpha");
    const second = await createPage(page, "Beta");
    await trash(page, first, "Alpha");
    await trash(page, second, "Beta");

    await page.keyboard.press("ControlOrMeta+z");
    await expect(row(page, second)).toBeVisible();
    await expect(row(page, first)).toHaveCount(0);
    await expect(toast(page, 'Moved “Beta” to Trash')).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+z");
    await expect(row(page, first)).toBeVisible();
  });

  test("Cmd+Z during a slow trash undoes that trash, not the one before", async ({ page }) => {
    await setup(page);
    const first = await createPage(page, "Alpha");
    const second = await createPage(page, "Beta");
    await trash(page, first, "Alpha");
    await page.route(`**/pages/${second}/trash`, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      await route.continue();
    });
    const restored = page.waitForResponse((res) => res.url().includes(`/pages/${second}/restore`) && res.ok());

    await chooseFromRowMenu(page, second, "Move to Trash");
    await expect(row(page, second)).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+z");

    await restored;
    await expect(row(page, second)).toBeVisible();
    await expect(row(page, first)).toHaveCount(0);
    await expect(toast(page, 'Moved “Beta” to Trash')).toHaveCount(0);
  });

  test("restoring from Trash or the banner removes the stale undo", async ({ page }) => {
    await setup(page);
    const first = await createPage(page, "Alpha");
    const second = await createPage(page, "Beta");

    await trash(page, first, "Alpha");
    await sidebar(page).getByRole("link", { name: "Trash", exact: true }).click();
    await page.locator(".trash-panel__row").getByRole("button", { name: /^Restore/ }).click();
    await expect(row(page, first)).toBeVisible();
    await expect(toast(page, 'Moved “Alpha” to Trash')).toHaveCount(0, { timeout: 3_000 });
    await page.keyboard.press("ControlOrMeta+z");

    await row(page, second).getByRole("link").first().click();
    await expect(page).toHaveURL(new RegExp(`/p/${second}$`));
    await trash(page, second, "Beta");
    await page.getByRole("button", { name: "Restore page" }).click();
    await expect(row(page, second)).toBeVisible();
    await expect(toast(page, 'Moved “Beta” to Trash')).toHaveCount(0, { timeout: 3_000 });
    await page.keyboard.press("ControlOrMeta+z");

    await expect(sidebar(page).getByRole("alert")).toHaveCount(0);
    await expect(row(page, first)).toBeVisible();
  });

  test("a refused move is a toast, not a sidebar row", async ({ page }) => {
    await setup(page);
    const first = await createPage(page, "Alpha");
    const second = await createPage(page, "Beta");
    await page.route("**/move", (route) =>
      route.fulfill({ status: 400, json: { error: { code: "INVALID_PARENT", message: "Invalid parent" } } }),
    );
    await chooseFromRowMenu(page, second, "Move to…");
    await page.getByRole("menu", { name: "Move to" }).getByRole("menuitem", { name: "Alpha" }).click();
    await expect(toast(page, "A page can't be moved inside itself")).toBeVisible();
    await expect(sidebar(page).locator(".sb-error")).toHaveCount(0);
    await expect(row(page, first)).toBeVisible();
  });

  test("first paint holds a skeleton instead of a lone Teamspaces header", async ({ page }) => {
    await setup(page);
    await expect(sidebar(page).getByText("Teamspaces")).toBeVisible({ timeout: 15_000 });
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/tree*", async (route) => {
      await held;
      await route.continue();
    });
    await page.reload();
    await expect(sidebar(page).locator(".sb-skeleton")).toBeVisible();
    await expect(sidebar(page).getByText("Teamspaces")).toHaveCount(0);
    release();
    await expect(sidebar(page).getByTestId("private-section")).toBeVisible({ timeout: 15_000 });
    await expect(sidebar(page).getByText("Teamspaces")).toBeVisible();
  });
});
