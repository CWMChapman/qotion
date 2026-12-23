import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  return errors;
}

test.describe("editor flush smoke", () => {
  test("keeps editor text typed just before leaving the page, across navigation and reload", async ({ page, context }) => {
    const errors = collectErrors(page);
    const { accountIndex, slug } = await signIn(context, { email: uniqueEmail("flush"), name: "Flush Tester" });

    await page.goto(`/u/${accountIndex}/w/${slug}`);
    await page.getByRole("button", { name: "New page in General" }).click();
    await expect(page).toHaveURL(new RegExp(`/u/${accountIndex}/w/${slug}/p/.+`));
    const pageUrl = page.url();

    const editor = page.locator('.bn-editor[contenteditable="true"]');
    await expect(editor).toBeVisible();
    await editor.click();
    await page.keyboard.type("ZZ");
    await expect(editor).toContainText("ZZ");
    // Leave at once, before any debounce fires: the pending edit must be flushed, not dropped.
    await page.getByRole("navigation", { name: "Sidebar" }).getByRole("link", { name: "Home" }).click();
    await expect(page).not.toHaveURL(pageUrl);

    await page.goto(pageUrl);
    await expect(page.locator(".bn-editor")).toContainText("ZZ");
    await page.reload();
    await expect(page.locator(".bn-editor")).toContainText("ZZ");

    expect(errors).toEqual([]);
  });
});
