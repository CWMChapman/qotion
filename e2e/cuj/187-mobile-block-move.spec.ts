// Block "Move to" on a phone (46.8): Block actions → Move to → the full-sheet picker, with 44px targets.
import { expect, test, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, openDrawer } from "../helpers/mobile.ts";

test.use(iphone14);
test.setTimeout(120_000);

const body = (page: Page) => page.locator(".page-body .bn-editor").first();

async function newPage(page: Page, title: string, line: string): Promise<void> {
  const before = page.url();
  await openDrawer(page);
  await page.getByRole("button", { name: "New page", exact: true }).first().tap();
  await expect.poll(() => page.url()).not.toBe(before);
  await page.getByLabel("Page title").fill(title);
  await expect(body(page)).toHaveAttribute("contenteditable", "true", { timeout: 20_000 });
  await body(page).locator(".bn-inline-content").first().tap();
  await page.keyboard.type(line, { delay: 20 });
  await expect(body(page)).toContainText(line);
}

async function tall(target: ReturnType<Page["locator"]>): Promise<void> {
  const box = await target.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
}

test("Block actions → Move to → pick a page → toast, and Undo", async ({ page }) => {
  const user = await signIn(page.context(), { email: uniqueEmail("cuj187"), name: "Phone Mover" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  await newPage(page, "Phone target", "already here");
  await newPage(page, "Phone source", "carry me");

  await page.locator(".mobile-editor-bar").getByRole("button", { name: "Block actions" }).tap();
  const item = page.getByRole("menuitem", { name: "Move to" });
  await tall(item);
  await item.tap();
  const picker = page.getByRole("dialog", { name: "Move to" });
  const option = picker.getByRole("option", { name: "Phone target" });
  await tall(option);
  await option.tap();

  const notice = page.getByRole("status").filter({ hasText: "Moved to Phone target" });
  await expect(notice).toBeVisible();
  await expect(body(page)).not.toContainText("carry me");
  const undo = notice.getByRole("button", { name: "Undo" });
  await tall(undo);
  await tall(notice.getByRole("button", { name: "Open" }));
  await undo.tap();
  await expect(body(page)).toContainText("carry me");
});

test("Block actions on a selection moves every selected block", async ({ page }) => {
  const user = await signIn(page.context(), { email: uniqueEmail("cuj187b"), name: "Phone Multi" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  await newPage(page, "Multi target", "already here");
  await newPage(page, "Multi source", "one");
  for (const line of ["two", "three", "four"]) {
    await page.keyboard.press("Enter");
    await page.keyboard.type(line, { delay: 20 });
  }
  await expect(body(page)).toContainText("four");
  // A touch selection from the start of "two" to the end of "three".
  const select = () => body(page).evaluate((root) => {
    const lines = [...root.querySelectorAll(".bn-inline-content")];
    const find = (text: string) => lines.find((el) => el.textContent === text)?.firstChild;
    const [from, to] = [find("two"), find("three")];
    if (from && to) document.getSelection()?.setBaseAndExtent(from, 0, to, 5);
  });
  await select();

  await page.locator(".mobile-editor-bar").getByRole("button", { name: "Block actions" }).tap();
  await expect(page.getByRole("menuitem", { name: "Copy links to all" })).toBeVisible();
  // Colour reaches every selected block; Move up/down, which would move one, are left out.
  await expect(page.getByRole("menuitem", { name: "Move up" })).toHaveCount(0);
  await page.getByRole("menuitem", { name: "Color" }).tap();
  await page.getByRole("button", { name: "Text color: red" }).tap();
  await expect(body(page).locator('[data-text-color="red"]')).toContainText(["two", "three"]);
  await select();
  await page.locator(".mobile-editor-bar").getByRole("button", { name: "Block actions" }).tap();
  await page.getByRole("menuitem", { name: "Move to" }).tap();
  await page.getByRole("dialog", { name: "Move to" }).getByRole("option", { name: "Multi target" }).tap();
  await expect(page.getByRole("status").filter({ hasText: "Moved to Multi target" })).toBeVisible();
  await expect(body(page)).not.toContainText("two");
  await expect(body(page)).not.toContainText("three");
  await expect(body(page)).toContainText("four");
});
