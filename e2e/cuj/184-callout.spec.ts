// The callout block (46.7): slash insert, icon, colour, Turn into, a second user, trash (read-only), row page and peek.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test.use({ viewport: { width: 1300, height: 850 } });
test.setTimeout(120_000);

const body = (page: Page) => page.locator(".page-body .bn-editor").first();
const typed = (scope: Locator, type: string) => scope.locator(`[data-content-type="${type}"]`);
const callout = (scope: Locator) => typed(scope, "callout");
const box = (scope: Locator) => scope.locator('.bn-block:has(> .react-renderer > .bn-block-content > .callout)').first();
const background = (scope: Locator) => box(scope).evaluate((el) => getComputedStyle(el).backgroundColor);
const undo = (page: Page) => page.keyboard.press("ControlOrMeta+z");

async function startPage(page: Page): Promise<void> {
  const user = await signIn(page.context(), { email: uniqueEmail("cuj184"), name: "Callout Tester" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  await page.getByRole("button", { name: "New page", exact: true }).first().click();
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  await expect(body(page)).toHaveAttribute("contenteditable", "true", { timeout: 20_000 });
  await body(page).locator(".bn-inline-content").first().click();
}

async function insert(page: Page): Promise<void> {
  await page.keyboard.type("/callout", { delay: 80 });
  await page.locator(".bn-suggestion-menu").getByRole("option", { name: /^Callout/ }).click();
}

async function run(page: Page, query: string): Promise<void> {
  await page.keyboard.press("ControlOrMeta+/");
  await expect(page.getByRole("textbox", { name: "Search actions" })).toBeFocused();
  await page.keyboard.type(query);
  await page.keyboard.press("Enter");
}

test("/callout inserts a gray 💡 box whose text, icon and colour persist", async ({ page }) => {
  await startPage(page);
  await insert(page);
  await expect(page.getByRole("button", { name: "Change callout icon 💡" })).toBeVisible();
  await page.keyboard.type("remember this", { delay: 20 });
  await expect(callout(body(page))).toContainText("remember this");
  const gray = await background(body(page));
  expect(gray).not.toBe("rgba(0, 0, 0, 0)");

  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("second line");
  await expect(callout(body(page))).toHaveCount(1);
  await expect(callout(body(page))).toContainText("second line");

  // Enter ends it with a paragraph; Tab nests that paragraph inside the box.
  await page.keyboard.press("Enter");
  await page.keyboard.type("inside", { delay: 20 });
  await expect(typed(body(page), "paragraph").filter({ hasText: "inside" })).toHaveCount(1);
  await page.keyboard.press("Tab");
  await expect(box(body(page))).toContainText("inside");

  await page.getByRole("button", { name: "Change callout icon 💡" }).click();
  await page.getByRole("button", { name: "Icon 😀" }).click();
  await expect(page.getByRole("button", { name: "Change callout icon 😀" })).toBeVisible();

  await callout(body(page)).getByText("remember this").click();
  await run(page, "red background");
  await expect.poll(() => background(body(page))).not.toBe(gray);
  const red = await background(body(page));
  await expect(box(body(page))).toContainText("inside");

  await page.reload();
  await expect(callout(body(page))).toContainText("remember this", { timeout: 20_000 });
  await expect(page.getByRole("button", { name: "Change callout icon 😀" })).toBeVisible();
  expect(await background(body(page))).toBe(red);

  await page.getByRole("button", { name: "Change callout icon 😀" }).click();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByRole("button", { name: "Add callout icon" })).toHaveCount(1);
});

test("Turn into Callout keeps bold text and undoes in one step; Backspace on an empty one leaves a paragraph", async ({ page }) => {
  await startPage(page);
  await page.keyboard.type("keep **bold** text", { delay: 20 });
  await run(page, "callout");
  await expect(callout(body(page))).toContainText("keep bold text");
  await expect(callout(body(page)).locator("strong")).toHaveText("bold");
  expect(await background(body(page))).not.toBe("rgba(0, 0, 0, 0)");
  await undo(page);
  await expect(callout(body(page))).toHaveCount(0);
  await expect(typed(body(page), "paragraph").first()).toHaveText("keep bold text");

  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await insert(page);
  await expect(callout(body(page))).toHaveCount(1);
  await page.keyboard.press("Backspace");
  await expect(callout(body(page))).toHaveCount(0);
  await page.keyboard.type("plain");
  const line = typed(body(page), "paragraph").filter({ hasText: "plain" });
  await expect(line).toHaveCount(1);
  await expect(line).not.toHaveAttribute("data-background-color", "gray");
});

test("a second tab sees the callout live; in Trash its icon cannot be changed", async ({ page, context }) => {
  await startPage(page);
  const other = await context.newPage();
  await other.goto(page.url());
  await expect(body(other)).toHaveAttribute("contenteditable", "true", { timeout: 20_000 });

  await insert(page);
  await page.keyboard.type("shared note", { delay: 20 });
  await expect(callout(body(other))).toContainText("shared note");
  await other.close();

  await page.getByRole("button", { name: "Page actions" }).first().click();
  await page.getByRole("menuitem", { name: "Move to Trash" }).click();
  await expect(page.getByText("This page is in Trash")).toBeVisible();
  await expect(page.getByRole("button", { name: "Change callout icon 💡" })).toBeDisabled();
});

test("works in the row peek and on the row page", async ({ page }) => {
  await startPage(page);
  await page.keyboard.type("/database", { delay: 80 });
  await page.locator(".bn-suggestion-menu").getByRole("option", { name: /^Database – full page/ }).click();
  await page.getByRole("button", { name: "New", exact: true }).first().click();
  const peek = page.locator(".peek");
  const peekBody = peek.locator(".bn-editor");
  await expect(peekBody).toHaveAttribute("contenteditable", "true", { timeout: 20_000 });
  await peekBody.locator(".bn-inline-content").first().click();
  await insert(page);
  await page.keyboard.type("row note", { delay: 20 });
  await expect(callout(peekBody)).toContainText("row note");
  await peek.getByRole("button", { name: "Change callout icon 💡" }).click();
  await page.getByRole("button", { name: "Icon 😀" }).click();
  await expect(peek).toBeVisible();

  await peek.getByRole("button", { name: /full page/i }).click();
  await expect(peek).toHaveCount(0);
  await expect(callout(body(page))).toContainText("row note");
  await expect(page.getByRole("button", { name: "Change callout icon 😀" })).toBeVisible();
});

async function openHandle(page: Page, target: Locator): Promise<void> {
  await target.hover();
  await page.locator(".bn-side-menu button").last().click();
  await expect(page.locator(".bn-drag-handle-menu")).toBeVisible();
}

test("the handle menu keeps the caret, offers Edit icon, and a text colour leaves the outlined box", async ({ page }) => {
  await startPage(page);
  await page.keyboard.type("keep this text", { delay: 20 });
  await openHandle(page, typed(body(page), "paragraph").first());
  await page.getByRole("menuitem", { name: "Turn into" }).hover();
  await page.getByRole("menuitem", { name: "Callout", exact: true }).click();
  await expect(callout(body(page))).toContainText("keep this text");
  await expect(body(page)).toBeFocused();
  await undo(page);
  await expect(callout(body(page))).toHaveCount(0);
  await expect(typed(body(page), "paragraph").first()).toHaveText("keep this text");

  await run(page, "callout");
  await openHandle(page, page.locator(".callout__text"));
  await expect(page.locator(".bn-drag-handle-menu .menu-heading")).toHaveText("Callout");
  await page.getByRole("menuitem", { name: "Edit icon" }).click();
  const picker = page.getByRole("dialog", { name: "Choose callout icon" });
  await expect(picker.locator(".emoji-picker__heading").first()).toHaveText("Callout");
  await picker.getByRole("button", { name: "Icon 🔥" }).click();
  await expect(page.getByRole("button", { name: "Change callout icon 🔥" })).toBeVisible();
  await expect(body(page)).toBeFocused();

  await openHandle(page, page.locator(".callout__text"));
  await page.getByRole("menuitem", { name: "Color" }).hover();
  await expect(page.locator(".bn-color-picker-dropdown").getByText("Auto")).toHaveCount(0);
  await page.locator(".bn-color-picker-dropdown").getByRole("menuitem", { name: "Blue" }).first().click();
  await expect(page.locator(".callout")).toHaveAttribute("data-fg", "blue");
  await expect(page.locator(".callout")).toHaveAttribute("data-bg", "default");
  await expect(body(page)).toBeFocused();

  // The other way round: a background takes the text colour off.
  await run(page, "red background");
  await expect(page.locator(".callout")).toHaveAttribute("data-bg", "red");
  await expect(page.locator(".callout")).toHaveAttribute("data-fg", "default");

  await run(page, "edit icon");
  await expect(picker).toBeVisible();
});

test("coloured text turned into a callout gets the outlined box", async ({ page }) => {
  await startPage(page);
  await page.keyboard.type("blue words", { delay: 20 });
  await run(page, "blue");
  await run(page, "callout");
  await expect(page.locator(".callout")).toHaveAttribute("data-fg", "blue");
  await expect(page.locator(".callout")).toHaveAttribute("data-bg", "default");
});

async function paste(page: Page, data: Record<string, string>): Promise<void> {
  await body(page).evaluate((el, flavours) => {
    const clipboardData = new DataTransfer();
    for (const [type, value] of Object.entries(flavours)) clipboardData.setData(type, value);
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  }, data);
}

for (const [kind, data] of [
  ["Markdown", { "text/plain": "<aside>\n🔥 outer\n\n<aside>\n💡 inner\n</aside>\n\n</aside>\n\nafter" }],
  ["HTML", { "text/html": "<aside>🔥 outer<aside>💡 inner</aside></aside><p>after</p>" }],
] as const) {
  test(`pasting nested callouts as ${kind} keeps both`, async ({ page }) => {
    await startPage(page);
    await paste(page, data);
    await expect(callout(body(page))).toHaveCount(2);
    await expect(page.locator(".callout__text")).toHaveText(["outer", "inner"]);
    await expect(body(page)).not.toContainText("aside");
  });
}

test("pasting a callout inside a list item keeps the bullet and leaves no marker", async ({ page }) => {
  await startPage(page);
  await paste(page, { "text/html": "<ul><li>item<aside>🔥 hot</aside></li><li><aside>💡 only</aside></li></ul>" });
  await expect(page.locator(".callout__text")).toHaveText(["hot", "only"]);
  await expect(typed(body(page), "bulletListItem")).toHaveCount(2);
  await expect(body(page)).not.toContainText("tn-callout-slot");
});

test("pasting aside source from a code viewer does not make a callout", async ({ page }) => {
  await startPage(page);
  await paste(page, { "text/plain": "<aside>\nx\n</aside>", "text/html": "<pre><code>&lt;aside&gt;\nx\n&lt;/aside&gt;</code></pre>" });
  await expect(body(page)).toContainText("<aside>");
  await expect(callout(body(page))).toHaveCount(0);
});

test("the selection toolbar turns text into a callout", async ({ page }) => {
  await startPage(page);
  await page.keyboard.type("pick me", { delay: 20 });
  await page.keyboard.press("Shift+Home");
  await page.locator(".selection-toolbar").getByRole("button", { name: "Text", exact: true }).click();
  await page.getByRole("menuitem", { name: "Callout", exact: true }).click();
  await expect(callout(body(page))).toContainText("pick me");
});

for (const [kind, data] of [
  ["Markdown", { "text/plain": "<aside>\n🔥 from notion\n\n- sub\n\n</aside>\n\nafter" }],
  ["HTML", { "text/html": "<aside>🔥 from notion<ul><li>sub</li></ul></aside><p>after</p>" }],
] as const) {
  test(`pasting a Notion callout as ${kind} keeps its icon and nested list`, async ({ page }) => {
    await startPage(page);
    await body(page).evaluate((el, flavours) => {
      const clipboardData = new DataTransfer();
      for (const [type, value] of Object.entries(flavours)) clipboardData.setData(type, value as string);
      el.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
    }, data);
    await expect(page.getByRole("button", { name: "Change callout icon 🔥" })).toBeVisible();
    await expect(page.locator(".callout__text")).toHaveText("from notion");
    await expect(typed(box(body(page)), "bulletListItem")).toHaveText("sub");
    await expect(typed(body(page), "paragraph").filter({ hasText: "after" })).toHaveCount(1);
    await expect(box(body(page))).not.toContainText("after");

    // The nested list starts where the callout's text does.
    const text = await page.locator(".callout__text").boundingBox();
    const child = await typed(box(body(page)), "bulletListItem").boundingBox();
    expect(Math.abs((child?.x ?? 0) - (text?.x ?? 99))).toBeLessThanOrEqual(1);
  });
}
