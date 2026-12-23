// "/Database" from the slash menu: inline replaces the empty line and takes the title; full page leaves a link.
import { type Page, expect, test } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test.use({ viewport: { width: 1300, height: 850 } });

async function openNewPage(page: Page, base: string): Promise<void> {
  await page.goto(base);
  await page.getByRole("button", { name: "New page in General" }).click();
  await expect(page).toHaveURL(/\/p\/.+/);
  await expect(page.getByLabel("Page title")).toBeFocused();
  await page.locator('.bn-editor[contenteditable="true"]').click();
}

test.describe("slash database blocks", () => {
  test.beforeEach(async ({ page, context }) => {
    const { accountIndex, slug } = await signIn(context, { email: uniqueEmail("slash128"), name: "Slash" });
    await openNewPage(page, `/u/${accountIndex}/w/${slug}`);
  });

  test("inline: no empty line above, focused title, wide title column", async ({ page }) => {
    await page.keyboard.type("/inline");
    await expect(page.getByRole("option", { name: /Database – inline/ })).toBeVisible();
    await page.keyboard.press("Enter");

    const editor = page.locator('.bn-editor[contenteditable="true"]');
    const title = editor.getByRole("textbox", { name: "Database title" });
    await expect(title).toBeFocused();
    await expect(title).toHaveAttribute("placeholder", "Untitled");
    await expect(editor.locator(".bn-block-content").first()).toHaveAttribute("data-content-type", "databaseView");
    const column = await editor.locator(".database-view-block .t-htitle").boundingBox();
    expect(column?.width).toBeGreaterThanOrEqual(280);

    await page.keyboard.type("Plans");
    await page.keyboard.press("Enter");
    await expect(title).not.toBeFocused();
    await expect(editor.locator(".database-view-block .t-new, .database-view-block .t-title .editable").first()).toBeFocused();
    await expect(title).toHaveValue("Plans");
  });

  test("full page: the parent keeps a link to the database", async ({ page }) => {
    const parent = page.url();
    await page.keyboard.type("/database");
    await page.getByRole("option", { name: /Database – full page/ }).click();
    await expect(page.locator(".db-title")).toBeFocused({ timeout: 15_000 });
    await page.keyboard.type("Roadmap");
    await page.keyboard.press("Enter");

    await page.goBack();
    await expect(page).toHaveURL(parent);
    const link = page.locator('.bn-editor[contenteditable="true"]').getByText("Roadmap");
    await expect(link).toBeVisible();
    await page.reload();
    await expect(link).toBeVisible({ timeout: 15_000 });
  });
});
