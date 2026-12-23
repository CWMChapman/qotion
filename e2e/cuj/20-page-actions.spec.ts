import { randomBytes } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

async function createPage(page: Page, title: string): Promise<string> {
  const before = page.url();
  await page.getByRole("button", { name: "New page in General", exact: true }).click();
  await expect.poll(() => page.url()).not.toBe(before);
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  const pageId = new URL(page.url()).pathname.split("/").at(-1) ?? "";
  const saved = page.waitForResponse(
    (res) => res.request().method() === "PATCH" && res.url().includes(`/pages/${pageId}`) && res.ok(),
  );
  await page.getByLabel("Page title").fill(title);
  await saved;
  return pageId;
}

test.describe("CUJ-20 page actions", () => {
  test("favorites, duplicates, moves, trashes with Undo, and deletes permanently from banner", async ({
    page,
    context,
  }) => {
    const user = await signIn(context, { email: uniqueEmail("cuj20"), name: "Page Actions Tester" });
    await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);

    const rand = randomBytes(3).toString("hex");
    const targetTitle = `Move Target ${rand}`;
    await createPage(page, targetTitle);

    const docTitle = `Action Doc ${rand}`;
    const docId = await createPage(page, docTitle);
    const docUrl = page.url();

    // 1. Favorite toggle via Page actions menu.
    await page.getByRole("button", { name: "Page actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Add to Favorites" }).click();
    await page.getByRole("button", { name: "Page actions", exact: true }).click();
    await expect(page.getByRole("menuitem", { name: "Remove from Favorites" })).toBeVisible();
    await page.getByRole("menuitem", { name: "Remove from Favorites" }).click();
    await page.getByRole("button", { name: "Page actions", exact: true }).click();
    await expect(page.getByRole("menuitem", { name: "Add to Favorites" })).toBeVisible();
    await page.keyboard.press("Escape");

    // 2. Move to… picker moves the page under Move Target and updates breadcrumb.
    await page.getByRole("button", { name: "Page actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Move to…" }).click();
    const moveDialog = page.getByRole("dialog", { name: "Move page to" });
    await expect(moveDialog).toBeVisible();
    await moveDialog.getByRole("option", { name: targetTitle }).click();
    await expect(page.getByRole("status").filter({ hasText: `Moved to ${targetTitle}` })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Breadcrumb", exact: true })).toContainText(targetTitle);

    // 3. Duplicate navigates to the copy.
    await page.getByRole("button", { name: "Page actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Duplicate" }).click();
    await expect.poll(() => page.url()).not.toBe(docUrl);
    await expect(page.getByLabel("Page title")).toHaveValue(`${docTitle} (copy)`);

    // Go back to the original page for trash + Undo + permanent delete.
    await page.goto(docUrl);
    await expect(page.getByLabel("Page title")).toHaveValue(docTitle);

    // 4. Move to Trash -> toast Undo restores.
    await page.getByRole("button", { name: "Page actions", exact: true }).click();
    await page.getByRole("menuitem", { name: /Move to Trash/i }).click();
    const toast = page.getByRole("status").filter({ hasText: `Moved “${docTitle}” to Trash` });
    await expect(toast).toBeVisible();
    const restored = page.waitForResponse((res) => res.url().includes(`/pages/${docId}/restore`) && res.ok());
    await toast.getByRole("button", { name: "Undo" }).click();
    await restored;
    await expect(page).toHaveURL(new RegExp(`/p/${docId}$`));
    await expect(page.getByLabel("Page title")).toHaveValue(docTitle);

    // 5. Trash again -> open trashed page -> banner -> Delete permanently.
    await page.getByRole("button", { name: "Page actions", exact: true }).click();
    await page.getByRole("menuitem", { name: /Move to Trash/i }).click();
    await page.getByRole("link", { name: "Trash", exact: true }).click();
    await expect(page.getByRole("link", { name: docTitle, exact: true })).toBeVisible();
    await page.getByRole("link", { name: docTitle, exact: true }).click();
    await expect(page.getByRole("region", { name: "Trashed page notice" })).toContainText("This page is in Trash");
    await page.getByRole("button", { name: "Delete permanently" }).click();
    const confirmDialog = page.getByRole("dialog", { name: "Delete permanently?" });
    await expect(confirmDialog).toBeVisible();
    await confirmDialog.getByRole("button", { name: "Delete permanently" }).click();
    await expect(page).toHaveURL(new RegExp(`/u/${user.accountIndex}/w/${user.slug}$`));

    await page.getByRole("link", { name: "Trash", exact: true }).click();
    await expect(page.getByRole("link", { name: docTitle, exact: true })).toHaveCount(0);
  });
});
