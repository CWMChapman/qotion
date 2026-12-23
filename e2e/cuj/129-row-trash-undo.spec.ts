import { expect, test } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test.describe("CUJ-129 undo a row's Move to Trash", () => {
  test.use({ viewport: { width: 1300, height: 850 } });
  test.setTimeout(120_000);

  test("Cmd+Z brings the trashed row back and closes the toast", async ({ page, context }) => {
    const user = await signIn(context, { email: uniqueEmail("cuj129"), name: "Row Undo Tester" });
    await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
    await page.getByRole("button", { name: "New page in General", exact: true }).click();
    await expect(page).toHaveURL(/\/p\/[^/]+$/);
    const editor = page.locator('.bn-editor[contenteditable="true"]');
    await expect(editor).toBeVisible({ timeout: 15_000 });
    await editor.click();
    await page.keyboard.type("/database");
    await page.getByRole("option", { name: /Full-page database/i }).first().click();
    await expect(page.getByRole("tab", { name: "Table" })).toBeVisible();

    await page.locator("button.t-new").click();
    const input = page.getByRole("textbox", { name: "Row title" });
    await expect(input).toBeFocused({ timeout: 30_000 });
    await page.keyboard.type("Row to keep");
    await page.keyboard.press("Enter");
    await expect(input).toHaveCount(0);

    let restores = 0;
    page.on("request", (req) => {
      if (req.method() === "POST" && req.url().endsWith("/restore")) restores += 1;
    });
    const row = page.locator(".t-row.t-body").filter({ hasText: "Row to keep" });
    const toast = page.getByRole("status").filter({ hasText: "Moved to Trash" });
    await row.click({ button: "right" });
    const trashed = page.waitForResponse((res) => res.url().endsWith("/trash") && res.ok());
    await page.getByRole("menuitem", { name: "Move to Trash" }).click();
    await trashed;
    await expect(row).toHaveCount(0);
    await expect(toast).toBeVisible();

    const restored = page.waitForResponse((res) => res.url().endsWith("/restore") && res.ok());
    await page.keyboard.press("ControlOrMeta+z");
    await restored;
    await expect(row).toHaveCount(1);
    await expect(toast).toHaveCount(0);

    await page.reload();
    await expect(row).toHaveCount(1, { timeout: 15_000 });
    expect(restores).toBe(1);
  });
});
