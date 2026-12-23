import { expect, test } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test("CUJ-204 Edit icon from a right-clicked table row opens the picker at the pointer", async ({ page, context }) => {
  const user = await signIn(context, { email: uniqueEmail("cuj204"), name: "Row Icon Tester" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  await page.getByRole("button", { name: "New page in General", exact: true }).click();
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  const editor = page.locator('.bn-editor[contenteditable="true"]');
  await editor.click();
  await page.keyboard.type("/database");
  await page.getByRole("option", { name: /Full-page database/i }).first().click();
  await page.locator(".view-tools").getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("button", { name: "Close peek" }).click();
  await expect(page.getByRole("complementary", { name: "Row peek" })).toHaveCount(0);

  const row = page.locator(".t-row.t-body").first();
  await row.click({ button: "right" });
  const box = await row.boundingBox();
  await page.getByRole("menuitem", { name: "Edit icon" }).click();
  const picker = page.getByRole("dialog", { name: "Choose page icon" });
  await expect(picker).toBeInViewport();
  const at = await picker.boundingBox();
  expect(Math.abs((at?.y ?? -9999) - (box?.y ?? 0))).toBeLessThan(450);
  await picker.getByRole("button", { name: /^Icon / }).first().click();
  await expect(picker).toHaveCount(0);
  await expect(page.getByRole("complementary", { name: "Row peek" })).toHaveCount(0);
});
