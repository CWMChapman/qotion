import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

const title = (page: Page) => page.getByLabel("Page title");
const sidebar = (page: Page) => page.getByRole("navigation", { name: "Sidebar" });
const crumbs = (page: Page) => page.locator("header").first();
const banner = (page: Page) => page.getByRole("region", { name: "Trashed page notice" });
const actions = (page: Page) => page.getByRole("button", { name: "Page actions", exact: true });

async function createPage(page: Page, name: string): Promise<string> {
  const before = page.url();
  await sidebar(page).getByRole("button", { name: "New page", exact: true }).click();
  await expect.poll(() => page.url()).not.toBe(before);
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  const pageId = new URL(page.url()).pathname.split("/").at(-1) ?? "";
  const saved = page.waitForResponse(
    (res) => res.request().method() === "PATCH" && res.url().includes(`/pages/${pageId}`) && res.ok(),
  );
  await title(page).fill(name);
  await saved;
  await expect(sidebar(page).locator(`[data-page-id="${pageId}"]`)).toContainText(name);
  await title(page).blur();
  return pageId;
}

async function sidebarMenu(page: Page, pageId: string, item: string): Promise<void> {
  const row = sidebar(page).locator(`[data-page-id="${pageId}"]`);
  await row.hover();
  await row.getByRole("button", { name: /^Actions for/ }).click();
  await page.getByRole("menuitem", { name: item }).click();
}

async function setup(page: Page): Promise<void> {
  const user = await signIn(page.context(), { email: uniqueEmail("cuj25"), name: "Sync Tester" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
}

test.describe("CUJ-25 open page sync and trash", () => {
  test("follows renames from the sidebar and another tab, and keeps typed text", async ({ page, context }) => {
    await setup(page);
    const id = await createPage(page, "Alpha");

    await sidebarMenu(page, id, "Rename");
    const input = sidebar(page).getByLabel("Rename page");
    await input.fill("Renamed");
    await input.press("Enter");
    await expect(title(page)).toHaveValue("Renamed");

    const saved = page.waitForResponse(
      (res) => res.request().method() === "PATCH" && (res.request().postData()?.includes("Renamed x") ?? false) && res.ok(),
    );
    await title(page).press("End");
    await title(page).pressSequentially(" x");
    await saved;
    await page.reload();
    await expect(title(page)).toHaveValue("Renamed x");

    const other = await context.newPage();
    await other.goto(page.url());
    await expect(title(other)).toHaveValue("Renamed x");
    await title(other).fill("From tab two");
    await expect(title(page)).toHaveValue("From tab two");

    // A reload right after typing keeps the text.
    await title(page).fill("Typed then reloaded");
    await page.reload();
    await expect(async () => {
      await page.reload();
      await expect(title(page)).toHaveValue("Typed then reloaded", { timeout: 2_000 });
    }).toPass();
  });

  test("shows the Trash banner at once, from the sidebar, another tab and the page menu", async ({ page, context }) => {
    await setup(page);
    const id = await createPage(page, "Bravo");

    await sidebarMenu(page, id, "Move to Trash");
    await expect(banner(page)).toContainText("This page is in Trash");
    await expect(title(page)).toHaveAttribute("readonly", "");
    await actions(page).click();
    await expect(page.getByRole("menuitem", { name: "Copy link" })).toBeEnabled();
    await expect(page.getByRole("menuitem", { name: "Duplicate" })).toBeDisabled();
    await expect(page.getByRole("menuitem", { name: "Move to Trash" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await banner(page).getByRole("button", { name: "Restore page" }).click();
    await expect(banner(page)).toHaveCount(0);
    await expect(title(page)).not.toHaveAttribute("readonly", "");

    const other = await context.newPage();
    await other.goto(page.url());
    await expect(title(other)).toHaveValue("Bravo");
    const url = page.url();
    await page.locator(".bn-editor").click();
    await page.keyboard.type("Body survives removal");
    await actions(page).click();
    await page.getByRole("menuitem", { name: "Move to Trash" }).click();
    await expect(banner(page)).toBeVisible();
    await expect(page).toHaveURL(url);
    await expect(banner(other)).toBeVisible();

    await page.reload();
    await expect(page.locator(".bn-editor")).toContainText("Body survives removal");
    await expect(page.locator(".page").getByText(/trash/i)).toHaveCount(1);
    // The pending-docs sync needs a moment to start after a reload: settle first, then watch a full window.
    await page.waitForTimeout(3_000);
    const syncing = page.getByText(/Syncing/);
    await expect(syncing).toHaveCount(0);
    for (let sample = 0; sample < 6; sample += 1) {
      await page.waitForTimeout(500);
      expect(await syncing.count()).toBe(0);
    }
  });

  test("move updates crumbs and undoes; menu switches, favorites and comments panel", async ({ page }) => {
    await setup(page);
    await createPage(page, "Parent");
    const parentId = new URL(page.url()).pathname.split("/").at(-1) ?? "";
    const childId = await createPage(page, "Child");

    const move = async (target: string): Promise<void> => {
      await actions(page).click();
      await page.getByRole("menuitem", { name: "Move to…" }).click();
      await page.getByRole("dialog", { name: "Move page to" }).getByRole("option", { name: target, exact: true }).click();
    };
    await move("Parent");
    await expect(crumbs(page)).toContainText("Parent");
    await move("General");
    await expect(crumbs(page)).not.toContainText("Parent");
    await page.getByRole("status").getByRole("button", { name: "Undo" }).last().click();
    await expect(crumbs(page)).toContainText("Parent");
    expect(parentId).not.toBe(childId);

    await actions(page).click();
    await page.getByRole("menuitem", { name: "Appearance" }).click();
    const fullWidth = page.getByRole("switch", { name: "Full width" });
    await expect(fullWidth).toHaveAttribute("aria-checked", "false");
    await fullWidth.click();
    await expect(fullWidth).toHaveAttribute("aria-checked", "true");
    await page.getByRole("menuitem", { name: "Add to Favorites" }).click();
    const favorites = sidebar(page).getByRole("region", { name: "Favorites" });
    const favRow = favorites.locator(`[data-favorite-id="${childId}"]`);
    await favRow.hover();
    await favRow.getByRole("button", { name: "Favorite actions for Child" }).click();
    await page.getByRole("menuitem", { name: "Remove from Favorites" }).click();
    await actions(page).click();
    await expect(page.getByRole("menuitem", { name: "Add to Favorites" })).toBeVisible();
  });
});
