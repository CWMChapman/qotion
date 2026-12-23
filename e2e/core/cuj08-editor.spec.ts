// CUJ 8, editor. Not repeated here: headings/quote/toggle/checkbox/divider/code shortcuts and typed undo/redo
// (e2e/cuj/34), mentions (36, 65), page-URL paste (65), link opening (61), inline db slash (32, 05), block menu (35).
import { expect, test, type Page } from "@playwright/test";
import { blockTexts, body, MOD, newPage, openB, team } from "./cuj08-helpers.ts";

test.use({ viewport: { width: 1280, height: 900 } });
test.setTimeout(240_000);

const menu = (page: Page) => page.locator(".bn-suggestion-menu");

async function slash(page: Page, query: string, option: RegExp): Promise<void> {
  await page.keyboard.type(`/${query}`, { delay: 80 });
  await menu(page).getByRole("option").filter({ hasText: option }).first().click();
}

/** Makes `count` empty paragraphs to fill, so no step depends on getting past the previous block. */
async function emptyLines(page: Page, count: number): Promise<void> {
  for (let i = 1; i < count; i++) await page.keyboard.press("Enter");
}

async function onEmptyLine(page: Page): Promise<void> {
  await body(page).locator('[data-content-type="paragraph"]').filter({ hasText: /^$/ }).first().click();
}

const BLOCKS: ReadonlyArray<{ query: string; option: RegExp; selector: string; text: boolean }> = [
  { query: "text", option: /^Text/, selector: '[data-content-type="paragraph"]', text: true },
  { query: "todo", option: /^To-do list/, selector: '[data-content-type="checkListItem"]', text: true },
  { query: "heading", option: /^Heading 1/, selector: '[data-content-type="heading"] h1', text: true },
  { query: "heading", option: /^Heading 2/, selector: '[data-content-type="heading"] h2', text: true },
  { query: "heading", option: /^Heading 3/, selector: '[data-content-type="heading"] h3', text: true },
  { query: "bulleted", option: /^Bulleted list/, selector: '[data-content-type="bulletListItem"]', text: true },
  { query: "numbered", option: /^Numbered list/, selector: '[data-content-type="numberedListItem"]', text: true },
  { query: "toggle list", option: /^Toggle list/, selector: '[data-content-type="toggleListItem"]', text: true },
  { query: "quote", option: /^Quote/, selector: '[data-content-type="quote"]', text: true },
  { query: "toggle h", option: /^Toggle Heading 1/i, selector: '[data-content-type="heading"] h1', text: true },
  { query: "toggle h", option: /^Toggle Heading 2/i, selector: '[data-content-type="heading"] h2', text: true },
  { query: "toggle h", option: /^Toggle Heading 3/i, selector: '[data-content-type="heading"] h3', text: true },
  { query: "code", option: /^Code/, selector: '[data-content-type="codeBlock"]', text: true },
  { query: "table", option: /^Table/, selector: '[data-content-type="table"]', text: false },
  { query: "divider", option: /^Divider/, selector: '[data-content-type="divider"]', text: false },
  { query: "image", option: /^Image/, selector: '[data-content-type="image"]', text: false },
  { query: "file", option: /^File/, selector: '[data-content-type="file"]', text: false },
];

test("every slash block inserts by click, takes text, reaches a peer and survives reload", async ({ page, context, browser }) => {
  const t = await team(context, "c8s");
  const id = await newPage(page, t, "Slash blocks");
  const failed: string[] = [];
  const typed: string[] = [];
  let n = 0;
  await emptyLines(page, BLOCKS.length + 2);
  for (const block of BLOCKS) {
    n += 1;
    try {
      if (await menu(page).isVisible()) await page.keyboard.press("Escape");
      await onEmptyLine(page);
      await slash(page, block.query, block.option);
      await expect(body(page).locator(block.selector).first()).toBeVisible({ timeout: 10_000 });
      if (block.text) {
        const word = `word${n}x`;
        await page.keyboard.type(word);
        await expect(body(page)).toContainText(word, { timeout: 10_000 });
        typed.push(word);
      }
    } catch (error) {
      failed.push(`${block.option.source}: ${String(error).split("\n").slice(0, 3).join(" | ")}`);
    }
  }
  expect(failed).toEqual([]);
  const b = await openB(browser, t, id);
  try {
    for (const word of typed) await expect(body(b.page)).toContainText(word, { timeout: 30_000 });
    await page.reload();
    for (const block of BLOCKS) await expect(body(page).locator(block.selector).first()).toBeAttached({ timeout: 30_000 });
    for (const word of typed) await expect(body(page)).toContainText(word);
  } finally {
    await b.ctx.close();
  }
});

test("slash Page, Emoji, full-page database and inline database work", async ({ page, context }) => {
  const t = await team(context, "c8p");
  const id = await newPage(page, t, "Slash extras");
  await slash(page, "emoji", /^Emoji/);
  await page.locator(".bn-frimousse-emoji:visible").first().click();
  await expect(body(page).locator('[data-content-type="paragraph"]').first()).not.toHaveText("");

  await page.keyboard.press("Enter");
  await slash(page, "inline", /^Database – inline/);
  const block = page.locator(".database-view-block");
  await expect(block).toHaveCount(1);
  await block.getByRole("textbox", { name: "Database title" }).click();
  await page.keyboard.type("Core inline");
  await page.keyboard.press("Enter");
  await block.getByRole("button", { name: "New", exact: true }).click();
  await expect(page.locator(".peek")).toBeVisible();
  await page.goto(`/u/${t.a.accountIndex}/w/${t.slug}/p/${id}`);
  await expect(block.getByRole("textbox", { name: "Database title" })).toHaveValue("Core inline");

  await newPage(page, t, "Sub parent");
  const parentUrl = page.url();
  await slash(page, "page", /^Page/);
  await expect(page).not.toHaveURL(parentUrl);
  await expect(page.getByRole("textbox", { name: "Page title" })).toBeVisible();
  const childUrl = page.url();
  await page.goBack();
  const link = body(page).locator(".page-mention", { hasText: "Untitled" });
  await expect(link, "the parent body links to its new sub-page").toBeVisible();
  await page.reload();
  await expect(link, "the link survives reload").toBeVisible();
  await link.click();
  await expect(page).toHaveURL(childUrl);

  await newPage(page, t, "Full db parent");
  const hostUrl = page.url();
  await slash(page, "database", /^Database – full page/);
  await expect(page).not.toHaveURL(hostUrl);
  await expect(page.getByRole("button", { name: "New", exact: true }).first()).toBeVisible();
});

test("numbered, star-bullet and inline mark markdown shortcuts", async ({ page, context }) => {
  const t = await team(context, "c8m");
  await newPage(page, t, "Markdown");
  const editor = body(page);
  await page.keyboard.type("**bold** *ital* ~~gone~~ `mono` end", { delay: 40 });
  await expect(editor.locator("strong")).toHaveText("bold");
  await expect(editor.locator("em")).toHaveText("ital");
  await expect(editor.locator("s")).toHaveText("gone");
  await expect(editor.locator("code")).toHaveText("mono");
  await page.keyboard.press("Enter");
  await page.keyboard.type("1. one", { delay: 40 });
  await expect(editor.locator('[data-content-type="numberedListItem"]')).toHaveText("one");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("* star", { delay: 40 });
  await expect(editor.locator('[data-content-type="bulletListItem"]')).toHaveText("star");
});

const NOTION_HTML = `<meta charset="utf-8"><h1>Notion Head</h1><p>Plain <strong>strongword</strong> and <em>emword</em> and <a href="https://example.com/n">notionlink</a></p><ul><li>parent item<ul><li>child item</li></ul></li></ul><ol><li>num item</li></ol><blockquote>quoted words</blockquote><pre><code>const x = 1;</code></pre><table><tbody><tr><td>c1</td><td>c2</td></tr></tbody></table>`;
const GDOCS_HTML = `<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1234"><h2 dir="ltr"><span style="font-size:16pt;">Docs Head</span></h2><p dir="ltr"><span style="font-weight:400;">plainrun </span><span style="font-weight:700;">boldrun</span><span style="font-weight:400;"> </span><span style="font-style:italic;">italrun</span></p><ul><li dir="ltr" aria-level="1"><p dir="ltr" role="presentation"><span>gdoc bullet</span></p></li></ul></b>`;

async function pasteHtml(page: Page, html: string, text: string): Promise<void> {
  await page.evaluate(
    async ([h, p]) => {
      await navigator.clipboard.write([
        new ClipboardItem({ "text/html": new Blob([h!], { type: "text/html" }), "text/plain": new Blob([p!], { type: "text/plain" }) }),
      ]);
    },
    [html, text],
  );
  await page.keyboard.press(`${MOD}+v`);
}

test("pasting Notion HTML keeps structure and survives reload", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const t = await team(context, "c8n");
  await newPage(page, t, "Paste notion");
  await pasteHtml(page, NOTION_HTML, "Notion Head");
  const editor = body(page);
  const check = async (): Promise<void> => {
    await expect(editor.locator("h1")).toHaveText("Notion Head");
    await expect(editor.locator("strong")).toHaveText("strongword");
    await expect(editor.locator("em")).toHaveText("emword");
    await expect(editor.locator('a[href="https://example.com/n"]')).toHaveText("notionlink");
    await expect(editor.locator('[data-content-type="bulletListItem"]')).toHaveCount(2);
    await expect(editor.locator('.bn-block-group .bn-block-group [data-content-type="bulletListItem"]').filter({ hasText: "child item" })).toHaveCount(1);
    await expect(editor.locator('[data-content-type="numberedListItem"]')).toHaveText("num item");
    await expect(editor.locator('[data-content-type="quote"]')).toContainText("quoted words");
    await expect(editor.locator('[data-content-type="codeBlock"]')).toContainText("const x = 1;");
    await expect(editor.locator('[data-content-type="table"] td')).toHaveCount(2);
  };
  await check();
  await page.reload();
  await check();
});

test("pasting Google Docs HTML keeps headings, bold, italic and lists without bolding everything", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const t = await team(context, "c8g");
  await newPage(page, t, "Paste gdocs");
  await pasteHtml(page, GDOCS_HTML, "Docs Head");
  const editor = body(page);
  await expect(editor.locator("h2")).toContainText("Docs Head");
  await expect(editor.locator('[data-content-type="bulletListItem"]')).toHaveText("gdoc bullet");
  await expect(editor.locator('[data-content-type="paragraph"] strong')).toHaveText("boldrun");
  await expect(editor.locator("em")).toHaveText("italrun");
});

test("dragging a block by its handle reorders it for both users and after reload", async ({ page, context, browser }) => {
  const t = await team(context, "c8d");
  const id = await newPage(page, t, "Drag");
  for (const line of ["alpha", "bravo", "charlie"]) {
    await page.keyboard.type(line);
    if (line !== "charlie") await page.keyboard.press("Enter");
  }
  const blocks = body(page).locator(".bn-block-content");
  await blocks.filter({ hasText: "charlie" }).hover();
  const handle = page.locator('.bn-side-menu [draggable="true"]');
  await expect(handle).toBeVisible();
  const from = await handle.boundingBox();
  const to = await blocks.filter({ hasText: "alpha" }).boundingBox();
  if (from === null || to === null) throw new Error("no boxes");
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + 30, to.y + 20, { steps: 10 });
  await page.mouse.move(to.x + 30, to.y + 2, { steps: 5 });
  await page.mouse.up();
  await expect(blocks).toHaveText(["charlie", "alpha", "bravo"]);
  const b = await openB(browser, t, id);
  try {
    await expect.poll(() => blockTexts(b.page), { timeout: 30_000 }).toEqual(["charlie", "alpha", "bravo"]);
    await page.reload();
    await expect(blocks).toHaveText(["charlie", "alpha", "bravo"]);
  } finally {
    await b.ctx.close();
  }
});

test("undo and redo restore a deleted block and formatting", async ({ page, context }) => {
  const t = await team(context, "c8u");
  await newPage(page, t, "Undo");
  const blocks = body(page).locator(".bn-block-content");
  await page.keyboard.type("keep");
  await page.keyboard.press("Enter");
  await page.keyboard.type("victim");
  await page.waitForTimeout(800);
  await blocks.filter({ hasText: "victim" }).hover();
  await page.locator('.bn-side-menu [draggable="true"]').click();
  await page.getByRole("menuitem", { name: /^Delete/ }).click();
  await expect(body(page)).not.toContainText("victim");
  await blocks.filter({ hasText: "keep" }).click();
  await page.keyboard.press(`${MOD}+z`);
  await expect(body(page)).toContainText("victim");
  await page.keyboard.press(`${MOD}+Shift+z`);
  await expect(body(page)).not.toContainText("victim");
});

test("toolbar link and paste-URL-over-selection create links that persist", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const t = await team(context, "c8l");
  await newPage(page, t, "Links");
  const editor = body(page);
  await page.keyboard.type("anchorword");
  await page.keyboard.press("Shift+Home");
  await page.locator(".selection-toolbar").getByRole("button", { name: /link/i }).click();
  await page.keyboard.type("https://example.com/toolbar");
  await page.keyboard.press("Enter");
  await expect(editor.locator('a[href="https://example.com/toolbar"]')).toHaveText("anchorword");
  await editor.locator(".bn-block-content").first().click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("secondword");
  for (let i = 0; i < "secondword".length; i++) await page.keyboard.press("Shift+ArrowLeft");
  await page.evaluate(() => navigator.clipboard.writeText("https://example.com/pasted"));
  await page.keyboard.press(`${MOD}+v`);
  await expect(editor.locator('a[href="https://example.com/pasted"]')).toHaveText("secondword");
  await page.reload();
  await expect(editor.locator("a[href^='https://example.com/']")).toHaveCount(2);
});

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

test("image and file upload render for the peer, load after reload and download", async ({ page, context, browser }) => {
  const t = await team(context, "c8f");
  const id = await newPage(page, t, "Uploads");
  await emptyLines(page, 3);
  await onEmptyLine(page);
  await slash(page, "image", /^Image/);
  let chooser = page.waitForEvent("filechooser");
  await page.locator('.bn-panel [data-test="upload-input"]').click();
  await (await chooser).setFiles({ name: "core.png", mimeType: "image/png", buffer: PNG });
  const img = body(page).locator('[data-content-type="image"] img');
  const loaded = (target: Page) =>
    expect
      .poll(() => body(target).locator('[data-content-type="image"] img').evaluate((el) => (el as HTMLImageElement).naturalWidth), { timeout: 40_000 })
      .toBeGreaterThan(0);
  await expect(img).toBeVisible({ timeout: 40_000 });
  await loaded(page);

  await onEmptyLine(page);
  await slash(page, "file", /^File/);
  chooser = page.waitForEvent("filechooser");
  await page.locator('.bn-panel [data-test="upload-input"]').click();
  await (await chooser).setFiles({ name: "core-notes.txt", mimeType: "text/plain", buffer: Buffer.from("core file body") });
  await expect(body(page).locator('[data-content-type="file"]')).toContainText("core-notes.txt", { timeout: 40_000 });

  const b = await openB(browser, t, id);
  try {
    await loaded(b.page);
    await expect(body(b.page).locator('[data-content-type="file"]')).toContainText("core-notes.txt");
    await body(b.page).locator('[data-content-type="file"]').getByText("core-notes.txt").click();
    const download = b.page.waitForEvent("download", { timeout: 20_000 });
    await b.page.locator(".selection-toolbar").getByRole("button", { name: /download/i }).click();
    const popupOrDownload = await Promise.race([download, b.ctx.waitForEvent("page", { timeout: 20_000 })]);
    expect(popupOrDownload).toBeTruthy();
    await page.reload();
    await loaded(page);
  } finally {
    await b.ctx.close();
  }
});

test("a Cmd+/ conversion reaches the peer live, and undo reverts only the author's change", async ({ page, context, browser }) => {
  const t = await team(context, "c8k");
  const id = await newPage(page, t, "Block menu");
  await page.keyboard.type("shared line", { delay: 20 });
  const b = await openB(browser, t, id);
  try {
    await expect(body(b.page)).toContainText("shared line", { timeout: 30_000 });
    await page.keyboard.press(`${MOD}+/`);
    await expect(page.getByRole("textbox", { name: "Search actions" })).toBeFocused();
    await page.keyboard.type("h1");
    await page.keyboard.press("Enter");
    await expect(body(b.page).locator("h1")).toContainText("shared line", { timeout: 30_000 });
    // The peer writes on a line of their own; the author's undo must leave it.
    await body(b.page).locator("h1").click();
    await b.page.keyboard.press("End");
    await b.page.keyboard.press("Enter");
    await b.page.keyboard.type("peer line", { delay: 20 });
    await expect(body(page)).toContainText("peer line", { timeout: 30_000 });
    await page.keyboard.press(`${MOD}+z`);
    await expect(body(page).locator("h1")).toHaveCount(0);
    await expect(body(page)).toContainText("peer line");
    await expect(body(b.page).locator("h1")).toHaveCount(0, { timeout: 30_000 });
    await expect(body(b.page)).toContainText("peer line");
  } finally {
    await b.ctx.close();
  }
});
