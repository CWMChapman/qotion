import { type Page, expect, test } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test.use({ viewport: { width: 1300, height: 850 } });

async function newDatabase(page: Page): Promise<void> {
  const user = await signIn(page.context(), { email: uniqueEmail("cuj130"), name: "View Saver" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  await page.getByRole("button", { name: "New page in General" }).click();
  const editor = page.locator('.bn-editor[contenteditable="true"]');
  await expect(editor).toBeVisible({ timeout: 15_000 });
  await editor.click();
  await page.keyboard.type("/database");
  await page.getByRole("option", { name: /Full-page database/i }).first().click();
  await expect(page.locator(".view-tools")).toBeVisible({ timeout: 20_000 });
}

test.describe("CUJ-130 view changes survive an immediate reload", () => {
  test("a sort added just before a reload is still there", async ({ page }) => {
    await newDatabase(page);
    await page.locator(".view-tools").getByRole("button", { name: "Sort" }).click();
    // The change is still inside its debounce window when the page reloads.
    await page.getByText("Add sort", { exact: true }).click();
    await page.reload();

    await expect(page.locator(".filter-bar")).toContainText("Name", { timeout: 20_000 });
  });
});
