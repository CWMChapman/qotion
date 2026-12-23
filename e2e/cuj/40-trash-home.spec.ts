import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test.use({ viewport: { width: 1300, height: 850 } });

const sidebar = (page: Page) => page.getByRole("navigation", { name: "Sidebar" });
const rows = (page: Page) => page.locator(".trash-panel__row");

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
  await expect(sidebar(page).locator(`[data-page-id="${pageId}"]`)).toContainText(name);
  await page.getByLabel("Page title").blur();
  return pageId;
}

async function trashFromSidebar(page: Page, pageId: string): Promise<void> {
  const row = sidebar(page).locator(`[data-page-id="${pageId}"]`);
  await row.hover();
  await row.getByRole("button", { name: /^Actions for/ }).click();
  await page.getByRole("menuitem", { name: "Move to Trash" }).click();
  await expect(row).toHaveCount(0);
}

const openTrash = (page: Page) => page.getByRole("link", { name: "Trash", exact: true }).click();

async function setup(page: Page): Promise<void> {
  const user = await signIn(page.context(), { email: uniqueEmail("cuj40"), name: "Trash Tester" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
}

test.describe("CUJ-40 trash and home", () => {
  test("lists a page trashed while Trash is open, with its place, and Home forgets it", async ({ page }) => {
    await setup(page);
    const keep = await createPage(page, "Keeper");
    const doomed = await createPage(page, "Doomed");
    await page.getByRole("link", { name: "Home" }).click();
    await expect(page.locator(".home-card")).toHaveCount(2);

    await openTrash(page);
    await expect(page.getByText("Trash is empty.")).toBeVisible();
    await trashFromSidebar(page, doomed);
    await expect(rows(page)).toHaveCount(1, { timeout: 1_000 });
    await expect(rows(page)).toContainText("Private");
    await expect(rows(page)).not.toContainText("Team root");

    await page.getByRole("link", { name: "Home" }).click();
    await expect(page.locator(".home-card")).toHaveCount(1);
    await expect(page.locator(".home-card")).toContainText("Keeper");
    await expect(sidebar(page).locator(`[data-page-id="${keep}"]`)).toBeVisible();
  });

  test("closes Delete forever on backdrop and Escape, and a double-click restores one entry", async ({ page }) => {
    await setup(page);
    const first = await createPage(page, "One");
    const second = await createPage(page, "Two");
    await trashFromSidebar(page, first);
    await trashFromSidebar(page, second);
    await openTrash(page);
    await expect(rows(page)).toHaveCount(2);

    const dialog = page.getByRole("dialog", { name: "Delete forever?" });
    await rows(page).first().getByRole("button", { name: /^Delete forever/ }).click();
    for (let i = 0; i < 3; i += 1) await page.keyboard.press("Tab");
    await expect(dialog.locator(":focus")).toHaveCount(1);
    await page.mouse.click(20, 20);
    await expect(dialog).toBeHidden();
    await rows(page).first().getByRole("button", { name: /^Delete forever/ }).click();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(rows(page)).toHaveCount(2);

    await rows(page).first().getByRole("button", { name: /^Restore/ }).dblclick();
    await expect(page.getByRole("status").filter({ hasText: "Restored" })).toBeVisible();
    await expect(rows(page)).toHaveCount(1);
    await page.reload();
    await expect(rows(page)).toHaveCount(1);
  });
});
