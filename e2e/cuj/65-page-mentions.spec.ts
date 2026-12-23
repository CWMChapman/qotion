// Page mentions (doc schema v2): `@` and `[[` list pages, a pasted page URL becomes a mention, and an empty
// menu does not swallow Enter.
import { expect, test, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

const BODY = ".ProseMirror[contenteditable=true]";

async function newPage(page: Page, title: string): Promise<string> {
  const before = page.url();
  await page.getByRole("button", { name: "New page", exact: true }).first().click();
  await expect(page).not.toHaveURL(before);
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  const input = page.getByLabel("Page title");
  await expect(input).toBeFocused();
  await input.fill(title);
  await expect(page.getByRole("navigation", { name: "Sidebar" })).toContainText(title);
  return page.url();
}

async function focusBody(page: Page): Promise<void> {
  await page.locator(`${BODY} .bn-inline-content`).first().click();
}

test.beforeEach(async ({ page, context }) => {
  await page.setViewportSize({ width: 1300, height: 850 });
  const { accountIndex, slug } = await signIn(context, { email: uniqueEmail("cuj65"), name: "Mention Tester" });
  await page.goto(`/u/${accountIndex}/w/${slug}`);
});

test("@ and [[ insert a page mention that follows the target's title and opens it", async ({ page }) => {
  const targetUrl = await newPage(page, "Edge target");
  const hostUrl = await newPage(page, "Host");
  await focusBody(page);

  await page.keyboard.type("see @Edge", { delay: 20 });
  const menu = page.getByRole("listbox", { name: "Mention a person, page or date" });
  await expect(menu.getByText("Pages")).toBeVisible();
  await expect(menu.getByRole("option", { name: "Edge target" })).toBeVisible();
  await page.keyboard.press("Enter");
  const chip = page.locator(`${BODY} .page-mention`);
  await expect(chip).toHaveText("Edge target");

  // The closing menu lingers while it fades out.
  await expect(page.locator(".mention-menu")).toHaveCount(0);
  await page.keyboard.press("Enter");
  await page.keyboard.type("[[Edge", { delay: 20 });
  await expect(menu.getByRole("option", { name: "Edge target" })).toBeVisible();
  await expect(menu.getByText("People")).toHaveCount(0);
  await menu.getByRole("option", { name: "Edge target" }).getByRole("button").click();
  await expect(chip).toHaveCount(2);

  const sidebar = page.getByRole("navigation", { name: "Sidebar" });
  const row = sidebar.locator(`[data-page-id="${targetUrl.split("/p/")[1]}"]`).first();
  await row.hover();
  await row.getByRole("button", { name: "Actions for Edge target" }).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await row.getByLabel("Rename page").fill("Edge renamed");
  await row.getByLabel("Rename page").press("Enter");
  await expect(chip.first()).toHaveText("Edge renamed");

  // The server keeps the mention: reload until the synced copy shows it.
  await expect(async () => {
    await page.reload();
    await expect(chip).toHaveCount(2, { timeout: 30_000 });
  }).toPass();
  await chip.first().click();
  await expect(page).toHaveURL(targetUrl);
  expect(page.url()).not.toBe(hostUrl);
});

test("pasting a page URL inserts a mention, not a link", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const targetUrl = await newPage(page, "Paste target");
  await newPage(page, "Host");
  await focusBody(page);
  await page.evaluate((url) => navigator.clipboard.writeText(url), targetUrl);
  await page.keyboard.press("ControlOrMeta+v");
  await expect(page.locator(`${BODY} .page-mention`)).toHaveText("Paste target");
  await expect(page.locator(`${BODY} a[target=_blank]`)).toHaveCount(0);
});

test("an @ menu with no matches closes, so Enter makes a new block", async ({ page }) => {
  await newPage(page, "Host");
  await focusBody(page);
  await page.keyboard.type("hi @zzz", { delay: 20 });
  await expect(page.locator(".mention-menu, .mention-menu__empty")).toHaveCount(0);
  // The hidden menu is still open: Page Up/Down must keep their own action.
  await page.evaluate(() => {
    window.addEventListener("keydown", (event) => {
      if (event.key.startsWith("Page")) document.body.dataset["paged"] = `${document.body.dataset["paged"] ?? ""}${event.defaultPrevented};`;
    });
  });
  await page.keyboard.press("PageUp");
  await page.keyboard.type("z", { delay: 20 });
  await page.keyboard.press("PageDown");
  await expect(page.locator("body")).toHaveAttribute("data-paged", "false;false;");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("next", { delay: 20 });
  await expect(page.locator(`${BODY} .bn-inline-content`)).toHaveText(["hi @zzzz", "next"]);
});

test("/page leaves a page row for the new child in the parent", async ({ page }) => {
  const parentUrl = await newPage(page, "Parent");
  await focusBody(page);
  await page.keyboard.type("/page", { delay: 20 });
  await page.keyboard.press("Enter");
  await expect(page).not.toHaveURL(parentUrl);
  await page.goBack();
  await expect(page.locator(`${BODY} .page-mention`)).toHaveText("Untitled");
});

test("a trashed sub-page's row vanishes, and text merged into it stays visible", async ({ page }) => {
  const parentUrl = await newPage(page, "Parent");
  await focusBody(page);
  // The sub-page row goes above a paragraph that is later merged into it.
  await page.keyboard.press("Enter");
  await page.keyboard.type("after", { delay: 20 });
  await focusBody(page);
  await page.keyboard.type("/page", { delay: 20 });
  await page.keyboard.press("Enter");
  await expect(page).not.toHaveURL(parentUrl);
  const childId = page.url().split("/p/")[1];
  await page.getByLabel("Page title").fill("Subby");
  await page.goBack();
  await expect(page.locator(`${BODY} .page-mention`)).toHaveText("Subby");
  await expect(page.locator(`${BODY} .bn-inline-content`, { hasText: "after" })).toBeVisible();

  const row = page.getByRole("navigation", { name: "Sidebar" }).locator(`[data-page-id="${childId}"]`).first();
  if (!(await row.isVisible())) await page.getByRole("button", { name: "Expand Parent" }).first().click();
  await row.hover();
  await row.getByRole("button", { name: "Actions for Subby" }).click();
  await page.getByRole("menuitem", { name: /trash|delete/i }).click();
  const gone = page.locator(`${BODY} .page-mention-gone`);
  await expect(gone).toHaveAttribute("data-alone", "");

  // Backspace at the start of the next paragraph merges its text into the hidden row.
  await page.locator(`${BODY} .bn-inline-content`, { hasText: "after" }).click();
  for (let i = 0; i < "after".length; i++) await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Backspace");
  await expect(gone).not.toHaveAttribute("data-alone");
  await expect(page.locator(`${BODY} .bn-inline-content`, { hasText: "after" })).toBeVisible();
});
