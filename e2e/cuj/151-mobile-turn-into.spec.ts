// "Turn into" on a phone: the keyboard bar's button and the "…" sheet, on a page and a row page.
import { expect, test, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, openDrawer } from "../helpers/mobile.ts";
import { auditTapTargets } from "../helpers/tapTargets.ts";

test.use(iphone14);
test.setTimeout(120_000);

const body = (page: Page) => page.locator(".page-body .bn-editor").first();
const bar = (page: Page) => page.locator(".mobile-editor-bar");
const button = (page: Page, name: string) => bar(page).getByRole("button", { name, exact: true });
const sheet = (page: Page) => page.getByRole("dialog");
const choice = (page: Page, name: string) => sheet(page).getByRole("menuitem", { name: new RegExp(`^${name}( current)?$`) });

async function newPage(page: Page): Promise<void> {
  const user = await signIn(page.context(), { email: uniqueEmail("cuj151"), name: "Phone Tester" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  await openDrawer(page);
  await page.getByRole("button", { name: "New page", exact: true }).first().tap();
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  await expect(body(page)).toHaveAttribute("contenteditable", "true", { timeout: 20_000 });
}

/** Writes a line, turns it into a heading from the bar, types on, and takes the change back in one Undo. */
async function turnFromBar(page: Page): Promise<void> {
  await body(page).locator(".bn-inline-content").first().tap();
  await page.keyboard.type("phone line", { delay: 20 });
  await button(page, "Turn into").tap();
  await expect(choice(page, "Text")).toContainText("✓");
  await choice(page, "Heading 2").tap();
  await expect(body(page).locator("h2")).toHaveText("phone line");
  await expect(bar(page)).toBeVisible();
  await button(page, "Undo").tap();
  await expect(body(page).locator("h2")).toHaveCount(0);
  await expect(body(page)).toContainText("phone line");
  await button(page, "Turn into").tap();
  await choice(page, "Heading 2").tap();
  await page.keyboard.type("!");
  await expect(body(page).locator("h2")).toHaveText("phone line!");
}

test("the bar and the block sheet turn the current block into another type", async ({ page }) => {
  await newPage(page);
  await turnFromBar(page);

  await button(page, "Turn into").tap();
  await expect(choice(page, "Code")).toBeVisible();
  expect((await auditTapTargets(page)).offenders).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(sheet(page)).toHaveCount(0);

  await body(page).locator("h2").tap();
  await button(page, "Block actions").tap();
  await choice(page, "Turn into").tap();
  await choice(page, "Code").tap();
  await expect(body(page).locator('[data-content-type="codeBlock"]')).toContainText("phone line!");
});

test("the bar's Turn into works on a database row page", async ({ page }) => {
  await newPage(page);
  await body(page).locator(".bn-inline-content").first().tap();
  await page.keyboard.type("/database", { delay: 80 });
  await page.locator(".bn-suggestion-menu").getByRole("option", { name: /^Database – full page/ }).tap();
  await page.getByRole("button", { name: "New", exact: true }).first().tap();
  const peek = page.locator(".peek");
  await expect(peek.locator(".bn-editor")).toHaveAttribute("contenteditable", "true", { timeout: 20_000 });
  await peek.locator(".bn-inline-content").first().tap();
  await page.keyboard.type("row line", { delay: 20 });
  await button(page, "Turn into").tap();
  await choice(page, "Bulleted list").tap();
  await expect(peek.locator('[data-content-type="bulletListItem"]')).toHaveText("row line");
});

test("a hardware keyboard's shortcut opens the menu with a search field that takes the typing", async ({ page }) => {
  await newPage(page);
  await body(page).locator(".bn-inline-content").first().tap();
  await page.keyboard.type("keys line", { delay: 20 });
  await page.keyboard.press("ControlOrMeta+/");
  const search = page.getByRole("textbox", { name: "Search actions" });
  await expect(search).toBeFocused();
  await page.keyboard.type("h2");
  await expect(search).toHaveValue("h2");
  await page.keyboard.press("Enter");
  await expect(body(page).locator("h2")).toHaveText("keys line");
});
