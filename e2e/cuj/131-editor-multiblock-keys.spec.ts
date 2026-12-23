// Keys that act on every selected block: indent, turn into, to-do toggle, select all, code back to text.
import { expect, test, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

const editorBody = (page: Page) => page.locator(".ProseMirror[contenteditable=true]").first();
const typed = (page: Page, type: string) => editorBody(page).locator(`[data-content-type="${type}"]`);
/** Blocks nested under the first top-level block. */
const nested = (page: Page) =>
  editorBody(page).locator(".bn-block-group").first().locator(":scope > .bn-block-outer").first().locator(".bn-block-group .bn-block-content");

async function startPage(page: Page): Promise<void> {
  const user = await signIn(page.context(), { email: uniqueEmail("cuj131"), name: "Keys Tester" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  await page.getByRole("button", { name: "New page", exact: true }).first().click();
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  await expect(editorBody(page)).toBeVisible({ timeout: 20_000 });
  await editorBody(page).locator(".bn-inline-content").first().click();
}

async function threeLines(page: Page): Promise<void> {
  await page.keyboard.type("one");
  await page.keyboard.press("Enter");
  await page.keyboard.type("two");
  await page.keyboard.press("Enter");
  await page.keyboard.type("three");
}

test.describe("CUJ-131 keys on several blocks", () => {
  test("Tab and Shift+Tab move every selected block, in one undo step", async ({ page }) => {
    await startPage(page);
    await threeLines(page);
    await page.keyboard.press("Shift+ArrowUp");
    await page.keyboard.press("Shift+ArrowUp");
    await page.keyboard.press("Tab");
    await expect(nested(page)).toHaveText(["two", "three"]);

    await page.keyboard.press("Shift+Tab");
    await expect(nested(page)).toHaveCount(0);
    await page.keyboard.press("Tab");
    await expect(nested(page)).toHaveCount(2);
    await page.keyboard.press("ControlOrMeta+z");
    await expect(nested(page)).toHaveCount(0);
    await expect(typed(page, "paragraph")).toHaveText(["one", "two", "three"]);
  });

  test("Cmd+A twice selects the page for turn-into and delete", async ({ page }) => {
    await startPage(page);
    await threeLines(page);
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("ControlOrMeta+Shift+8");
    await expect(typed(page, "bulletListItem")).toHaveText(["one", "two", "three"]);
    await page.keyboard.press("ControlOrMeta+Alt+1");
    await expect(typed(page, "heading")).toHaveText(["one", "two", "three"]);

    await page.keyboard.press("Backspace");
    await expect(editorBody(page).locator(".bn-block-content")).toHaveCount(1);
    await expect(editorBody(page)).toHaveText("");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(typed(page, "heading")).toHaveText(["one", "two", "three"]);
  });

  test("Cmd+Enter checks and unchecks a to-do", async ({ page }) => {
    await startPage(page);
    await page.keyboard.type("[] milk");
    const box = typed(page, "checkListItem").getByRole("checkbox");
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(box).toBeChecked();
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(box).not.toBeChecked();
  });

  test("Cmd+Alt+0 turns a code block back into text", async ({ page }) => {
    await startPage(page);
    await page.keyboard.type("``` abc");
    await expect(typed(page, "codeBlock")).toContainText("abc");
    await page.keyboard.press("ControlOrMeta+Alt+0");
    await expect(typed(page, "paragraph").first()).toHaveText("abc");
    await expect(typed(page, "codeBlock")).toHaveCount(0);
  });
});
