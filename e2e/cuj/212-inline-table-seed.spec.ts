// CRIT-3/3b: a new inline table starts with Tags and blank rows; a Board view then puts those rows under "Not started".
import { expect, test } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test.use({ viewport: { width: 1300, height: 800 } });
test.setTimeout(90_000);

test("an inline table is seeded like Notion's, and a new board starts its rows on Not started", async ({ page, context }) => {
  const user = await signIn(context, { email: uniqueEmail("cuj212"), name: "Seed Tester" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  await page.getByRole("button", { name: "New page in General", exact: true }).click();
  const editor = page.locator('.bn-editor[contenteditable="true"]');
  await expect(editor).toBeVisible({ timeout: 15_000 });
  await editor.click();
  await page.keyboard.type("/inline");
  await page.getByRole("option", { name: /Database – inline/ }).click();

  const rows = page.locator(".t-row.t-body");
  await expect(rows).toHaveCount(3, { timeout: 15_000 });
  await expect(page.locator(".t-hcell", { hasText: "Tags" })).toBeVisible();
  await page.reload();
  await expect(rows).toHaveCount(3, { timeout: 20_000 });
  await expect(page.locator(".t-hcell", { hasText: "Tags" })).toBeVisible();

  await page.getByRole("button", { name: "Add view" }).click();
  await page.getByRole("menuitem", { name: "Board" }).click();
  const column = (name: string) => page.locator(".b-col").filter({ has: page.locator(".b-head", { hasText: name }) });
  await expect(column("Not started").locator(".b-card")).toHaveCount(3, { timeout: 15_000 });
  await expect(page.locator('.b-col[data-group="__empty"] .b-card')).toHaveCount(0);
  await page.reload();
  await expect(column("Not started").locator(".b-card")).toHaveCount(3, { timeout: 20_000 });
});
