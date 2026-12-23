// The callout on a phone (46.7): the bar's Turn into, the icon's emoji sheet, 44px targets.
import { expect, test, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, openDrawer } from "../helpers/mobile.ts";

test.use(iphone14);
test.setTimeout(120_000);

const body = (page: Page) => page.locator(".page-body .bn-editor").first();
const callout = (page: Page) => body(page).locator('[data-content-type="callout"]');

test("Turn into Callout from the bar, then a new icon from the emoji sheet", async ({ page }) => {
  const user = await signIn(page.context(), { email: uniqueEmail("cuj185"), name: "Phone Tester" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  await openDrawer(page);
  await page.getByRole("button", { name: "New page", exact: true }).first().tap();
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  await expect(body(page)).toHaveAttribute("contenteditable", "true", { timeout: 20_000 });
  await body(page).locator(".bn-inline-content").first().tap();
  await page.keyboard.type("phone note", { delay: 20 });

  await page.locator(".mobile-editor-bar").getByRole("button", { name: "Turn into", exact: true }).tap();
  await page.getByRole("dialog").getByRole("menuitem", { name: "Callout" }).tap();
  await expect(callout(page)).toContainText("phone note");
  await page.keyboard.type("!");
  await expect(callout(page)).toContainText("phone note!");

  const icon = page.getByRole("button", { name: "Change callout icon 💡" });
  const size = await icon.boundingBox();
  expect(Math.min(size?.width ?? 0, size?.height ?? 0)).toBeGreaterThanOrEqual(44);
  await icon.tap();
  const picker = page.getByRole("dialog", { name: "Choose callout icon" });
  await expect(picker).toBeVisible();
  // The grid scrolls, so its rows are measured whole rather than by what the sheet shows of the last one.
  const emoji = picker.getByRole("button", { name: "Icon 😀" });
  const cell = await emoji.boundingBox();
  expect(Math.min(cell?.width ?? 0, cell?.height ?? 0)).toBeGreaterThanOrEqual(44);
  await emoji.tap();
  await expect(page.getByRole("button", { name: "Change callout icon 😀" })).toBeVisible();
});

test("a removed icon comes back through Block actions > Edit icon", async ({ page }) => {
  const user = await signIn(page.context(), { email: uniqueEmail("cuj185b"), name: "Phone Tester" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  await openDrawer(page);
  await page.getByRole("button", { name: "New page", exact: true }).first().tap();
  await expect(body(page)).toHaveAttribute("contenteditable", "true", { timeout: 20_000 });
  await body(page).locator(".bn-inline-content").first().tap();
  await page.keyboard.type("note", { delay: 20 });
  const bar = page.locator(".mobile-editor-bar");
  await bar.getByRole("button", { name: "Turn into", exact: true }).tap();
  await page.getByRole("dialog").getByRole("menuitem", { name: "Callout" }).tap();

  await page.getByRole("button", { name: "Change callout icon 💡" }).tap();
  await page.getByRole("button", { name: "Remove", exact: true }).tap();
  await expect(page.getByRole("button", { name: "Change callout icon 💡" })).toHaveCount(0);

  await callout(page).locator(".callout__text").tap();
  await bar.getByRole("button", { name: "Block actions" }).tap();
  await page.getByRole("menuitem", { name: "Edit icon" }).tap();
  await page.getByRole("dialog", { name: "Choose callout icon" }).getByRole("button", { name: "Icon 🔑" }).tap();
  await expect(page.getByRole("button", { name: "Change callout icon 🔑" })).toBeVisible();
});
