// The Cmd/Ctrl+/ block menu: search, Turn into, block actions, several blocks, row pages and peek.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test.use({ viewport: { width: 1300, height: 850 } });
test.setTimeout(120_000);

const body = (page: Page) => page.locator(".page-body .bn-editor").first();
const typed = (scope: Locator, type: string) => scope.locator(`[data-content-type="${type}"]`);
const search = (page: Page) => page.getByRole("textbox", { name: "Search actions" });
const menu = (page: Page) => page.getByRole("menu", { name: "Block actions" });

async function startPage(page: Page): Promise<void> {
  const user = await signIn(page.context(), { email: uniqueEmail("cuj150"), name: "Menu Tester" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  await page.getByRole("button", { name: "New page", exact: true }).first().click();
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  await expect(body(page)).toHaveAttribute("contenteditable", "true", { timeout: 20_000 });
  await body(page).locator(".bn-inline-content").first().click();
}

async function open(page: Page): Promise<void> {
  await page.keyboard.press("ControlOrMeta+/");
  await expect(search(page)).toBeFocused();
}

async function run(page: Page, query: string): Promise<void> {
  await open(page);
  await page.keyboard.type(query);
  await page.keyboard.press("Enter");
  await expect(search(page)).toHaveCount(0);
}

const undo = (page: Page) => page.keyboard.press("ControlOrMeta+z");

test("converts a line in place, keeping text, marks and caret, in one undo step", async ({ page }) => {
  await startPage(page);
  await page.keyboard.type("hello **bold** world", { delay: 20 });
  for (let i = 0; i < " world".length; i++) await page.keyboard.press("ArrowLeft");
  await run(page, "h2");
  const h2 = body(page).locator("h2");
  await expect(h2).toHaveText("hello bold world");
  await expect(h2.locator("strong")).toHaveText("bold");
  await page.keyboard.type("X");
  await expect(h2).toHaveText("hello boldX world");
  await undo(page);
  await undo(page);
  await expect(typed(body(page), "paragraph").first()).toHaveText("hello bold world");

  await open(page);
  await expect(menu(page).getByRole("menuitem", { name: "Turn into" })).toBeVisible();
  await menu(page).getByRole("menuitem", { name: "Turn into" }).hover();
  const into = page.getByRole("menu", { name: "Turn into" });
  await expect(into.getByRole("menuitemradio", { name: "Text" })).toHaveAttribute("aria-checked", "true");
  await into.getByRole("menuitemradio", { name: "Heading 1", exact: true }).click();
  await expect(body(page).locator("h1")).toHaveText("hello bold world");

  // The same by keyboard alone: into the submenu with Right, down one row, Enter.
  await open(page);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(typed(body(page), "paragraph").first()).toHaveText("hello bold world");
});

test("every Turn into type applies and undoes in one step", async ({ page }) => {
  await startPage(page);
  await page.keyboard.type("sample", { delay: 20 });
  const cases: Array<[string, string]> = [
    ["Heading 1", '[data-content-type="heading"] h1'],
    ["Heading 3", '[data-content-type="heading"] h3'],
    ["Bulleted list", '[data-content-type="bulletListItem"]'],
    ["Numbered list", '[data-content-type="numberedListItem"]'],
    ["To-do list", '[data-content-type="checkListItem"]'],
    ["Toggle list", '[data-content-type="toggleListItem"]'],
    ["Code", '[data-content-type="codeBlock"]'],
    ["Quote", '[data-content-type="quote"]'],
    ["Toggle heading 2", '[data-content-type="heading"] h2'],
  ];
  for (const [label, selector] of cases) {
    await run(page, label);
    await expect(body(page).locator(selector), label).toContainText("sample");
    await undo(page);
    await expect(typed(body(page), "paragraph").first(), label).toHaveText("sample");
    await expect(body(page).locator(selector), label).toHaveCount(0);
  }
});

test("Escape, the key again and a query without hits change nothing", async ({ page }) => {
  await startPage(page);
  await page.keyboard.type("plain", { delay: 20 });
  await page.keyboard.press("ArrowLeft");
  await open(page);
  await page.keyboard.press("Escape");
  await expect(search(page)).toHaveCount(0);
  await page.keyboard.type("_");
  await expect(body(page).locator(".bn-inline-content").first()).toHaveText("plai_n");

  await open(page);
  await page.keyboard.press("ControlOrMeta+/");
  await expect(search(page)).toHaveCount(0);

  await open(page);
  await page.keyboard.type("zzqx");
  await expect(menu(page)).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(search(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(typed(body(page), "paragraph").first()).toHaveText("plai_n");

  // The title keeps the key to itself.
  await page.getByRole("textbox", { name: "Page title" }).click();
  await page.keyboard.press("ControlOrMeta+/");
  await expect(search(page)).toHaveCount(0);
});

test("acts on every selected block, from the key and from the block handle", async ({ page }) => {
  await startPage(page);
  await page.keyboard.type("one\ntwo\nthree", { delay: 20 });
  await page.keyboard.press("Shift+ArrowUp");
  await page.keyboard.press("Shift+ArrowUp");
  await page.keyboard.press("Shift+Home");
  await open(page);
  await expect(page.locator(".block-commands").getByText("3 blocks")).toBeVisible();
  await page.keyboard.type("numbered");
  await page.keyboard.press("Enter");
  await expect(typed(body(page), "numberedListItem")).toHaveText(["one", "two", "three"]);
  await undo(page);
  await expect(typed(body(page), "paragraph")).toHaveText(["one", "two", "three"]);

  await body(page).getByText("three").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("ControlOrMeta+a");
  await body(page).getByText("two").hover();
  await page.locator('.bn-side-menu [data-test="dragHandle"]').click();
  await page.getByRole("menuitem", { name: /Turn into/ }).hover();
  await page.getByRole("menuitem", { name: "Bulleted list" }).click();
  await expect(typed(body(page), "bulletListItem")).toHaveText(["one", "two", "three"]);
});

test("a heading takes no children; code round-trips; a table cannot be converted", async ({ page }) => {
  await startPage(page);
  const nested = body(page).locator(".bn-block-group .bn-block-group");
  await page.keyboard.type("- parent\nchild", { delay: 20 });
  await page.keyboard.press("Tab");
  await expect(nested).toHaveText("child");
  await body(page).getByText("parent").click();
  await run(page, "h1");
  await expect(body(page).locator("h1")).toHaveText("parent");
  await expect(nested).toHaveCount(0);
  await undo(page);
  await expect(nested).toHaveText("child");

  await body(page).getByText("child").click();
  await run(page, "code");
  await expect(typed(body(page), "codeBlock")).toContainText("child");
  await run(page, "text");
  await expect(typed(body(page), "codeBlock")).toHaveCount(0);
  await expect(body(page)).toContainText("child");

  await body(page).getByText("child").click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/table", { delay: 80 });
  await page.locator(".bn-suggestion-menu").getByRole("option", { name: /^Table(?! view)/ }).click();
  await expect(typed(body(page), "table")).toBeVisible();
  await open(page);
  await expect(menu(page).getByRole("menuitem", { name: /^Duplicate/ })).toBeVisible();
  await expect(menu(page).getByRole("menuitem", { name: "Turn into" })).toHaveCount(0);
});

test("colour, duplicate, delete, copy link and comment run from the menu", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await startPage(page);
  await page.keyboard.type("target", { delay: 20 });
  const blocks = body(page).locator(".bn-block-content").filter({ hasText: "target" });

  await run(page, "red");
  await expect(body(page).locator('[data-text-color="red"]').first()).toContainText("target");
  await run(page, "duplicate");
  await expect(blocks).toHaveCount(2);
  await undo(page);
  await expect(blocks).toHaveCount(1);
  await blocks.first().click();
  await open(page);
  await page.keyboard.press("ControlOrMeta+d");
  await expect(blocks).toHaveCount(2);
  await blocks.last().click();
  await open(page);
  await page.keyboard.press("Delete");
  await expect(blocks).toHaveCount(1);

  await blocks.first().click();
  await run(page, "copy link");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/p\/[^/]+#block-/);
  await run(page, "comment");
  await expect(page.getByTestId("inline-composer")).toBeVisible();
});

test("works in the row peek and on the row page; Escape closes only the menu", async ({ page }) => {
  await startPage(page);
  await page.keyboard.type("/database", { delay: 80 });
  await page.locator(".bn-suggestion-menu").getByRole("option", { name: /^Database – full page/ }).click();
  await page.getByRole("button", { name: "New", exact: true }).first().click();
  const peek = page.locator(".peek");
  const peekBody = peek.locator(".bn-editor");
  await expect(peekBody).toHaveAttribute("contenteditable", "true", { timeout: 20_000 });
  await peekBody.locator(".bn-inline-content").first().click();
  await page.keyboard.type("row text", { delay: 20 });
  await run(page, "h2");
  await expect(peekBody.locator("h2")).toHaveText("row text");

  await open(page);
  await page.keyboard.press("Escape");
  await expect(search(page)).toHaveCount(0);
  await expect(peek).toBeVisible();
  await page.keyboard.type("!");
  await expect(peekBody.locator("h2")).toHaveText("row text!");

  await peek.getByRole("button", { name: /full page/i }).click();
  await expect(peek).toHaveCount(0);
  await expect(body(page).locator("h2")).toHaveText("row text!");
  await body(page).locator("h2").click();
  await run(page, "quote");
  await expect(typed(body(page), "quote")).toHaveText("row text!");
});

test("a read-only page opens no menu", async ({ page }) => {
  await startPage(page);
  await page.keyboard.type("locked", { delay: 20 });
  await page.getByRole("button", { name: "Page actions" }).first().click();
  await page.getByRole("menuitem", { name: "Move to Trash" }).click();
  await expect(page.getByText("This page is in Trash")).toBeVisible();
  await expect(body(page)).toHaveAttribute("contenteditable", "false");
  await body(page).getByText("locked").click();
  await page.keyboard.press("ControlOrMeta+/");
  await expect(search(page)).toHaveCount(0);
});

test("Delete and Duplicate leave alone the lines a selection only touches at their edges", async ({ page }) => {
  await startPage(page);
  await page.keyboard.type("one\ntwo\nsix", { delay: 20 });
  // From the end of the first line to the start of the last, by clicks past and before the text.
  const select = async () => {
    const first = body(page).getByText("one", { exact: true }).first();
    const box = await first.boundingBox();
    await first.click({ position: { x: (box?.width ?? 2) - 2, y: 5 } });
    await body(page).getByText("six", { exact: true }).click({ position: { x: 0, y: 5 }, modifiers: ["Shift"] });
    await open(page);
    await expect(page.locator(".block-commands .menu-heading").first()).toHaveText("Text");
  };
  await select();
  await page.keyboard.press("ControlOrMeta+d");
  await expect(typed(body(page), "paragraph")).toHaveText(["one", "two", "two", "six"]);
  await undo(page);
  await expect(typed(body(page), "paragraph")).toHaveText(["one", "two", "six"]);

  await select();
  await page.keyboard.press("Delete");
  await expect(typed(body(page), "paragraph")).toHaveText(["one", "six"]);
});

test("opens at the caret, wherever it is on the line", async ({ page }) => {
  await startPage(page);
  await page.keyboard.type("a fairly long line of words that puts the caret far from the block edge", { delay: 5 });
  const caretX = () => page.evaluate(() => window.getSelection()?.getRangeAt(0).getBoundingClientRect().left ?? -1);
  const popover = page.locator(".popover.block-commands").first();
  const expectAtCaret = async (): Promise<void> => {
    const x = await caretX();
    await open(page);
    await expect.poll(async () => Math.abs(((await popover.boundingBox())?.x ?? -999) - x)).toBeLessThan(3);
    await page.keyboard.press("Escape");
    await expect(search(page)).toHaveCount(0);
  };
  await expectAtCaret();
  for (let i = 0; i < 30; i++) await page.keyboard.press("ArrowLeft");
  await expectAtCaret();
});
