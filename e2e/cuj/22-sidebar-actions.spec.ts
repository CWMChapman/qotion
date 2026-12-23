import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

async function createPage(page: Page, title: string): Promise<string> {
  const sidebar = page.getByRole("navigation", { name: "Sidebar" });
  const before = page.url();
  await sidebar.getByRole("button", { name: "New page", exact: true }).click();
  await expect.poll(() => page.url()).not.toBe(before);
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  const pageId = new URL(page.url()).pathname.split("/").at(-1) ?? "";
  const saved = page.waitForResponse(
    (res) => res.request().method() === "PATCH" && res.url().includes(`/pages/${pageId}`) && res.ok(),
  );
  await page.getByLabel("Page title").fill(title);
  await saved;
  await expect(sidebar.locator(`[data-page-id="${pageId}"]`)).toContainText(title);
  return pageId;
}

test.describe("CUJ-22 Sidebar actions", () => {
  test("hover +/… menu, favorites, duplicate, rename, copy link, move, trash+undo, right-click, and drag to Trash", async ({
    page,
    context,
  }) => {
    const { accountIndex, slug } = await signIn(context, { email: uniqueEmail("sb-act"), name: "Sidebar Tester" });
    await page.goto(`/u/${accountIndex}/w/${slug}`);
    const sidebar = page.getByRole("navigation", { name: "Sidebar" });

    const alphaId = await createPage(page, "Alpha");
    const betaId = await createPage(page, "Beta");

    // 1. Hover '+' adds a sub-page under Alpha
    const alphaRow = sidebar.locator(`[data-page-id="${alphaId}"]`);
    await alphaRow.hover();
    const beforeAdd = page.url();
    await alphaRow.getByRole("button", { name: "Add sub-page in Alpha" }).click();
    await expect.poll(() => page.url()).not.toBe(beforeAdd);
    await expect(page).toHaveURL(/\/p\/[^/]+$/);
    const childId = new URL(page.url()).pathname.split("/").at(-1) ?? "";
    const childSaved = page.waitForResponse(
      (res) => res.request().method() === "PATCH" && res.url().includes(`/pages/${childId}`) && res.ok(),
    );
    await page.getByLabel("Page title").fill("Child One");
    await childSaved;
    await expect(sidebar.locator(`[data-page-id="${childId}"]`)).toContainText("Child One");

    // 2. Hover '…' -> Add to Favorites -> appears in Favorites section
    await alphaRow.hover();
    await alphaRow.getByRole("button", { name: "Actions for Alpha" }).click();
    await page.getByRole("menuitem", { name: "Add to Favorites" }).click();
    const favRegion = sidebar.getByRole("region", { name: "Favorites" });
    await expect(favRegion).toBeVisible();
    await expect(favRegion.getByRole("link", { name: "Alpha" })).toBeVisible();

    // 3. Hover '…' -> Duplicate -> navigates to copy
    const betaRow = sidebar.locator(`[data-page-id="${betaId}"]`);
    await betaRow.hover();
    await betaRow.getByRole("button", { name: "Actions for Beta" }).click();
    const beforeDup = page.url();
    await page.getByRole("menuitem", { name: "Duplicate" }).click();
    await expect.poll(() => page.url()).not.toBe(beforeDup);
    const copyId = new URL(page.url()).pathname.split("/").at(-1) ?? "";
    const copyRow = sidebar.locator(`[data-page-id="${copyId}"]`);
    await expect(copyRow).toContainText("Beta (copy)");

    // 4. Hover '…' -> Rename (inline)
    await copyRow.hover();
    await copyRow.getByRole("button", { name: "Actions for Beta (copy)" }).click();
    await page.getByRole("menuitem", { name: "Rename" }).click();
    const renameInput = copyRow.getByLabel("Rename page");
    await renameInput.fill("Gamma");
    await renameInput.press("Enter");
    await expect(copyRow).toContainText("Gamma");

    // 5. Hover '…' -> Copy link
    await copyRow.hover();
    await copyRow.getByRole("button", { name: "Actions for Gamma" }).click();
    await page.getByRole("menuitem", { name: "Copy link" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Link copied" })).toBeVisible();

    // 6. Hover '…' -> Move to… -> move Gamma under Alpha
    await copyRow.hover();
    await copyRow.getByRole("button", { name: "Actions for Gamma" }).click();
    await page.getByRole("menuitem", { name: "Move to…" }).click();
    await page.getByRole("menu", { name: "Move to" }).getByRole("menuitem", { name: "Alpha" }).click();
    await expect(sidebar.locator(`[data-page-id="${copyId}"]`)).toBeVisible();

    // 7. Hover '…' -> Move to Trash -> Undo toast restores it
    await copyRow.hover();
    await copyRow.getByRole("button", { name: "Actions for Gamma" }).click();
    await page.getByRole("menuitem", { name: "Move to Trash" }).click();
    await expect(sidebar.locator(`[data-page-id="${copyId}"]`)).toHaveCount(0);
    // The trashed page also shows a status banner, so pick the toast by its text.
    const toast = page.getByRole("status").filter({ hasText: 'Moved “Gamma” to Trash' });
    await expect(toast).toBeVisible();
    await toast.getByRole("button", { name: "Undo" }).click();
    await expect(sidebar.locator(`[data-page-id="${copyId}"]`)).toBeVisible();

    // 8. Right-click menu -> Remove from Favorites
    await alphaRow.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Remove from Favorites" }).click();
    await expect(favRegion).toHaveCount(0);

    // 9. Drag Beta onto sidebar Trash entry moves it to Trash
    const trashLink = sidebar.getByRole("link", { name: "Trash" });
    await betaRow.dragTo(trashLink);
    await expect(sidebar.locator(`[data-page-id="${betaId}"]`)).toHaveCount(0);
    await expect(page.getByRole("status").filter({ hasText: 'Moved “Beta” to Trash' })).toBeVisible();

    await trashLink.click();
    await expect(page).toHaveURL(/\/trash$/);
    await expect(page.getByRole("link", { name: "Beta", exact: true })).toBeVisible();
  });
});

test("a favorite row's … menu opens on the first click, every time", async ({ page, context }) => {
  const { accountIndex, slug } = await signIn(context, { email: uniqueEmail("sb-fav"), name: "Sidebar Tester" });
  await page.goto(`/u/${accountIndex}/w/${slug}`);
  const sidebar = page.getByRole("navigation", { name: "Sidebar" });
  const id = await createPage(page, "Fav doc");
  await page.getByRole("button", { name: "Page actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Add to Favorites" }).click();
  const favorites = sidebar.getByRole("region", { name: "Favorites" });
  const row = favorites.locator(`[data-favorite-id="${id}"]`);
  await expect(row).toBeVisible();

  await page.goto(`/u/${accountIndex}/w/${slug}`);
  await favorites.getByRole("link", { name: "Fav doc" }).click();
  await expect(page.getByLabel("Page title")).toHaveText("Fav doc");
  const item = page.getByRole("menuitem", { name: "Remove from Favorites" });
  for (let open = 0; open < 3; open += 1) {
    await row.hover();
    await row.getByRole("button", { name: "Favorite actions for Fav doc" }).click();
    await expect(item).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(item).toBeHidden();
  }
});
