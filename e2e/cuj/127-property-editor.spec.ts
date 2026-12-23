import { expect, type Page, test } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

const header = (page: Page, name: string) => page.locator(".t-hcell").filter({ hasText: new RegExp(`^${name}$`) });
const saved = (page: Page, method: string, part: RegExp) =>
  page.waitForResponse((r) => r.request().method() === method && part.test(r.url()) && r.ok());

async function openEditProperty(page: Page, name: string): Promise<void> {
  await header(page, name).click();
  await page.getByRole("menuitem", { name: "Edit property" }).click();
  await expect(page.getByRole("textbox", { name: "Property name" })).toBeVisible();
}

test("CUJ-127 property editor: Enter adds a property, names are saved on close", async ({ page, context }) => {
  test.setTimeout(90_000);
  const user = await signIn(context, { email: uniqueEmail("cuj127"), name: "Editor Tester" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  await page.getByRole("button", { name: "New page in General", exact: true }).click();
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  const editor = page.locator('.bn-editor[contenteditable="true"]');
  await expect(editor).toBeVisible({ timeout: 15_000 });
  await editor.click();
  await page.keyboard.type("/database");
  await page.getByRole("option", { name: /Full-page database/i }).first().click();
  await expect(page.getByRole("tab", { name: "Table" })).toBeVisible();

  // Enter in the "+ Property" name field creates a Text property.
  await page.locator(".prop-editor__add-btn").first().click();
  await expect(page.getByRole("textbox", { name: "New property name" })).toBeFocused();
  await page.keyboard.type("Notes2");
  const viewSaved = saved(page, "PUT", /\/views\//);
  await page.keyboard.press("Enter");
  await viewSaved;
  await expect(header(page, "Notes2")).toBeVisible();

  // Every header-menu item has an icon.
  await header(page, "Notes2").click();
  const items = page.getByRole("menuitem");
  await expect(items.filter({ hasText: "Hide" })).toBeVisible();
  expect(await items.evaluateAll((all) => all.filter((item) => item.querySelector("svg") === null).map((item) => item.textContent))).toEqual([]);
  await page.keyboard.press("Escape");

  // A rename typed in "Edit property" survives a click outside and Escape.
  await openEditProperty(page, "Notes2");
  await page.getByRole("textbox", { name: "Property name" }).fill("Stage");
  let put = saved(page, "PUT", /\/properties\//);
  await page.mouse.click(5, 400);
  await put;
  await page.reload();
  await expect(header(page, "Stage")).toBeVisible({ timeout: 15_000 });

  await openEditProperty(page, "Stage");
  await page.getByRole("textbox", { name: "Property name" }).fill("Phase");
  put = saved(page, "PUT", /\/properties\//);
  await page.keyboard.press("Escape");
  await put;
  await page.reload();
  await expect(header(page, "Phase")).toBeVisible({ timeout: 15_000 });
});
