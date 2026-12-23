// Every selection entry point makes a range comment in a small composer, never the side panel.
// The product has one peek, the row peek. The mobile runs are Chromium with a phone's metrics and user agent (WebKit
// is not installed): iOS Safari's selection and tap behaviour is NOT covered here, check it on a real iPhone.
import { execFileSync } from "node:child_process";
import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { headersOf } from "../helpers/commentFlows.ts";
import { postThread, type CommentedPage } from "../helpers/comments.ts";
import { blockHandle } from "../helpers/editor.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, pixel7 } from "../helpers/mobile.ts";

const LINE = "alpha bravo charlie delta echo foxtrot";
// The database of the server under test (:4360). Read-only.
const DB = process.env["E2E_DB"] ?? "tn_v1_vo";

function threadKinds(pageId: string): string[] {
  expect(pageId).toMatch(/^[0-9a-f-]{36}$/);
  const sql = `select anchor_kind from comment_threads where page_id='${pageId}' order by created_at, id`;
  const out = execFileSync(
    "docker",
    ["exec", "-e", "PGOPTIONS=-c default_transaction_read_only=on", process.env["E2E_PG_CONTAINER"] ?? "qotion-test-pg", "psql", "-U", "tn", "-d", DB, "-Atc", sql],
    { encoding: "utf8" },
  );
  return out.split("\n").filter(Boolean);
}

/** Records the Comments panel appearing at any moment, however briefly. */
async function watchPanel(page: Page): Promise<void> {
  await page.addInitScript(() => {
    new MutationObserver(() => {
      if (document.querySelector('.comments-panel, [aria-label="Comments panel"]')) sessionStorage.setItem("panelSeen", "1");
    }).observe(document, { childList: true, subtree: true });
  });
}

async function expectNoPanel(page: Page): Promise<void> {
  await expect(page.getByRole("region", { name: "Comments panel" })).toHaveCount(0);
  expect(await page.evaluate(() => sessionStorage.getItem("panelSeen"))).toBeNull();
}

async function setUp(page: Page): Promise<SignedIn> {
  await watchPanel(page);
  return signIn(page.context(), { email: uniqueEmail("cuj115"), name: "Rina Range" });
}

async function writeLine(body: Locator): Promise<void> {
  await expect(body).toBeVisible({ timeout: 15_000 });
  await body.click();
  await body.page().keyboard.type(LINE);
  await expect(body).toContainText(LINE);
}

/** A new page holding one line of text. */
async function newPageAs(page: Page): Promise<CommentedPage> {
  const user = await setUp(page);
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  await expect(page.locator(".scroller")).toBeVisible();
  const before = page.url();
  await page.keyboard.press("ControlOrMeta+Shift+N");
  await expect.poll(() => page.url()).not.toBe(before);
  await expect(page.getByLabel("Page title")).toBeFocused();
  const body = page.locator('.bn-editor[contenteditable="true"]');
  await writeLine(body);
  return { user, pageId: new URL(page.url()).pathname.split("/p/")[1]!, body };
}

const newPage = async (page: Page): Promise<string> => (await newPageAs(page)).pageId;

/** A block thread as made before range comments, seeded over REST. */
async function seedLegacyThread(page: Page, at: CommentedPage): Promise<void> {
  const block = page.locator('.bn-editor [data-node-type="blockContainer"][data-id]', { hasText: LINE }).last();
  const blockId = await block.getAttribute("data-id");
  // The server accepts the block once the page's text has synced.
  await expect.poll(async () => (await postThread(at, { blockId }, "legacy words")).status()).toBeLessThan(300);
  await expect.poll(() => threadKinds(at.pageId)).toEqual(["block"]);
}

async function seedDatabase(context: BrowserContext, user: SignedIn): Promise<string> {
  const headers = headersOf(user);
  const tree = (await (await context.request.get(`/api/v1/workspaces/${user.workspaceId}/pages/tree`, { headers })).json()) as {
    teams: Array<{ id: string }>;
  };
  const res = await context.request.post(`/api/v1/workspaces/${user.workspaceId}/collections`, {
    headers: headersOf(user),
    data: { parent: { type: "team", teamId: tree.teams[0]?.id }, inline: false, title: "Range base" },
  });
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { collection: { id: string } }).collection.id;
}

/** The client rect of `word` inside the editor's text. */
function wordRect(body: Locator, word: string): Promise<{ x: number; y: number; width: number; height: number }> {
  return body.evaluate((root, wanted) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.textContent?.indexOf(wanted) ?? -1;
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + wanted.length);
      const { x, y, width, height } = range.getBoundingClientRect();
      return { x, y, width, height };
    }
    throw new Error(`no ${wanted}`);
  }, word);
}

const selected = (page: Page): Promise<string> => page.evaluate(() => window.getSelection()?.toString().trim() ?? "");

async function doubleClickWord(body: Locator, word: string): Promise<void> {
  const last = await wordRect(body, "foxtrot");
  await body.page().mouse.click(last.x + last.width - 2, last.y + last.height / 2);
  await expect(body).toBeFocused();
  const rect = await wordRect(body, word);
  await body.page().mouse.dblclick(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await expect.poll(() => selected(body.page())).toBe(word);
}

/** A long press with a real touch point, as a finger selects a word. */
async function longPressWord(body: Locator, word: string): Promise<void> {
  const page = body.page();
  const rect = await wordRect(body, word);
  const cdp = await page.context().newCDPSession(page);
  const point = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  await cdp.send("Input.synthesizeTapGesture", { ...point, duration: 900, gestureSourceType: "touch" });
  await cdp.detach();
  await expect.poll(() => selected(page)).toBe(word);
}

/** Collapses the selection as a browser that drops it would, leaving the caret at its end. */
async function dropSelection(page: Page): Promise<void> {
  await page.evaluate(() => window.getSelection()?.collapseToEnd());
  await expect.poll(() => selected(page)).toBe("");
}

/** The composer is up, the draft marks the word, and neither the panel nor a thread popover is open. */
async function expectComposer(page: Page, word: string): Promise<Locator> {
  const composer = page.getByTestId("inline-composer");
  await expect(composer).toBeVisible();
  await expect(page.locator(".comment-range--draft")).toHaveText(word);
  await expect(page.getByTestId("thread-popover")).toHaveCount(0);
  await expectNoPanel(page);
  return composer;
}

/** The highlight is as wide as the word, not the line. */
async function expectHighlight(body: Locator, mark: Locator, word: string): Promise<void> {
  await expect(mark).toHaveText(word);
  const box = (await mark.boundingBox())!;
  const wanted = await wordRect(body, word);
  expect(Math.abs(box.width - wanted.width)).toBeLessThanOrEqual(2);
  expect(box.width).toBeLessThan((await wordRect(body, LINE.slice(0, word.length))).width + 40);
  expect(box.width).toBeLessThan((await body.boundingBox())!.width / 3);
}

const markOf = (page: Page, word: string): Locator => page.locator(".comment-range:not(.comment-range--draft)", { hasText: word });

/** Sends, then checks the stored anchor, the thread popover (or sheet) that follows, and the highlight. */
async function send(page: Page, body: Locator, at: { pageId: string; word: string; kinds: string[]; touch: boolean }): Promise<Locator> {
  const composer = await expectComposer(page, at.word);
  await composer.getByRole("textbox", { name: "Add a comment" }).fill(`about ${at.word}`);
  const button = composer.getByRole("button", { name: "Comment", exact: true });
  await (at.touch ? button.tap() : button.click());
  await expect(composer).toHaveCount(0);
  const thread = page.getByTestId(at.touch ? "thread-sheet" : "thread-popover");
  await expect(thread).toContainText(`about ${at.word}`);
  await expect.poll(() => threadKinds(at.pageId)).toEqual(at.kinds);
  await expectHighlight(body, markOf(page, at.word), at.word);
  await expectNoPanel(page);
  return thread;
}

/** Reply and edit inside the thread card; Escape out of the edit keeps the panel shut. */
async function replyAndEdit(page: Page, thread: Locator, touch: boolean): Promise<void> {
  const press = (target: Locator): Promise<void> => (touch ? target.tap() : target.click());
  await thread.getByRole("textbox", { name: "Reply" }).fill("a reply");
  await press(thread.getByRole("button", { name: /^(Reply|Comment|Send)$/ }));
  await expect(thread.locator(".comments-body")).toHaveCount(2);
  await press(thread.getByRole("button", { name: "Comment actions" }).first());
  await press(page.getByRole("menuitem", { name: "Edit" }));
  await thread.getByRole("textbox", { name: "Edit comment" }).fill("edited words");
  await press(thread.getByRole("button", { name: "Save" }));
  await expect(thread.locator(".comments-body").first()).toHaveText("edited words");
  await expectNoPanel(page);
}

async function resolve(thread: Locator, word: string, touch: boolean): Promise<void> {
  const page = thread.page();
  const button = thread.getByRole("button", { name: "Resolve thread" });
  await (touch ? button.tap() : button.click());
  await expect(markOf(page, word)).toHaveCount(0);
  await expectNoPanel(page);
}

test.describe("CUJ-115 desktop range comments", () => {
  test.use({ viewport: { width: 1300, height: 850 } });

  test("toolbar and shortcut make ranges; highlight and badge open the popover; edit stays inline", async ({ page }) => {
    const pageId = await newPage(page);
    const body = page.locator('.bn-editor[contenteditable="true"]');
    const popover = page.getByTestId("thread-popover");
    const toolbarComment = page.locator(".selection-toolbar__comment");

    // Escape cancels and leaves nothing behind.
    await doubleClickWord(body, "bravo");
    await toolbarComment.click();
    await expectComposer(page, "bravo");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("inline-composer")).toHaveCount(0);
    await expect(page.locator(".comment-range")).toHaveCount(0);
    expect(threadKinds(pageId)).toEqual([]);

    await doubleClickWord(body, "bravo");
    await toolbarComment.click();
    let thread = await send(page, body, { pageId, word: "bravo", kinds: ["range"], touch: false });
    await replyAndEdit(page, thread, false);
    await page.keyboard.press("Escape");
    await expect(popover).toHaveCount(0);
    await expectNoPanel(page);

    await doubleClickWord(body, "delta");
    await page.keyboard.press("ControlOrMeta+Shift+M");
    await send(page, body, { pageId, word: "delta", kinds: ["range", "range"], touch: false });
    await page.keyboard.press("Escape");
    await expect(popover).toHaveCount(0);

    await markOf(page, "bravo").click();
    await expect(popover).toContainText("edited words");
    await expect(popover).not.toContainText("about delta");
    await expectNoPanel(page);
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "Open comments (2)" }).click();
    await expect(popover).toContainText("edited words");
    await expect(popover).toContainText("about delta");
    await expectNoPanel(page);
    await page.keyboard.press("Escape");

    await markOf(page, "delta").click();
    thread = popover;
    await thread.getByRole("button", { name: "Comment actions" }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    await expect(markOf(page, "delta")).toHaveCount(0);
    await expectNoPanel(page);

    await markOf(page, "bravo").click();
    await resolve(popover, "bravo", false);
  });

  test("a block comment from the handle menu opens the composer, and its badge opens the popover", async ({ page }) => {
    const pageId = await newPage(page);
    const text = page.locator(".bn-editor .bn-inline-content", { hasText: LINE });
    await text.hover();
    await blockHandle(page).click();
    await page.getByRole("menuitem", { name: /^Comment/ }).click();
    const composer = page.getByTestId("inline-composer");
    await expect(composer).toBeVisible();
    await expectNoPanel(page);
    await composer.getByRole("textbox", { name: "Add a comment" }).fill("whole block");
    await page.keyboard.press("ControlOrMeta+Enter");
    const popover = page.getByTestId("thread-popover");
    await expect(popover).toContainText("whole block");
    await expect.poll(() => threadKinds(pageId)).toEqual(["block"]);
    await page.keyboard.press("Escape");
    await expect(popover).toHaveCount(0);
    await page.getByRole("button", { name: "Open comments (1)" }).click();
    await expect(popover).toContainText("whole block");
    await expectNoPanel(page);
    await replyAndEdit(page, popover, false);
  });

  test("a legacy block thread opens from its badge in the popover, and is edited there", async ({ page }) => {
    const at = await newPageAs(page);
    await seedLegacyThread(page, at);
    await page.getByRole("button", { name: "Open comments (1)" }).click();
    const popover = page.getByTestId("thread-popover");
    await expect(popover).toContainText("legacy words");
    await expectNoPanel(page);
    await replyAndEdit(page, popover, false);
  });

  test("the hover icon with a selected word makes a range", async ({ page }) => {
    const pageId = await newPage(page);
    const body = page.locator('.bn-editor[contenteditable="true"]');
    await doubleClickWord(body, "echo");
    const rect = await wordRect(body, "echo");
    await page.mouse.move(rect.x + 5, rect.y + rect.height / 2);
    await page.getByRole("button", { name: "Comment on block" }).click();
    await send(page, body, { pageId, word: "echo", kinds: ["range"], touch: false });
  });

  test("a row peek: a selected word makes a range, in a popover", async ({ page, context }) => {
    const user = await setUp(page);
    const collectionId = await seedDatabase(context, user);
    await page.goto(`/u/${user.accountIndex}/w/${user.slug}/p/${collectionId}`);
    await page.getByRole("button", { name: "New", exact: true }).click();
    const peek = page.getByRole("complementary", { name: "Row peek" });
    await expect(peek.getByLabel("Row title")).toBeFocused();
    const rowId = new URL(page.url()).searchParams.get("peek")!;
    const body = peek.locator('.bn-editor[contenteditable="true"]');
    await writeLine(body);

    await doubleClickWord(body, "charlie");
    await page.locator(".selection-toolbar__comment").click();
    await send(page, body, { pageId: rowId, word: "charlie", kinds: ["range"], touch: false });
    await page.keyboard.press("Escape");
    await expect(peek).toBeVisible();
    await page.getByRole("button", { name: "Open comments (1)" }).click();
    await expect(page.getByTestId("thread-popover")).toContainText("about charlie");
    await expectNoPanel(page);
  });
});

for (const [name, device] of [["Pixel 7", pixel7], ["iPhone 14", iphone14]] as const) {
  test.describe(`CUJ-115 mobile range comments, ${name}`, () => {
    test.use(device);

    test("a touch selection and the bar's Comment make a range, in sheets", async ({ page }) => {
      const pageId = await newPage(page);
      const body = page.locator('.bn-editor[contenteditable="true"]');
      const bar = page.getByRole("toolbar", { name: "Editing" });
      const sheet = page.getByTestId("thread-sheet");

      await longPressWord(body, "bravo");
      await bar.getByRole("button", { name: "Comment", exact: true }).tap();
      const thread = await send(page, body, { pageId, word: "bravo", kinds: ["range"], touch: true });
      await replyAndEdit(page, thread, true);
      await page.getByRole("button", { name: "Close", exact: true }).tap();
      await expect(sheet).toHaveCount(0);

      // The first long press after a sheet closes keeps its selection.
      await longPressWord(body, "delta");
      await bar.getByRole("button", { name: "Comment", exact: true }).tap();
      await send(page, body, { pageId, word: "delta", kinds: ["range", "range"], touch: true });
      await page.getByRole("button", { name: "Close", exact: true }).tap();
      await expect(sheet).toHaveCount(0);

      // A real tap after the browser has dropped the selection (the drop itself is forced by script).
      await longPressWord(body, "echo");
      await dropSelection(page);
      await bar.getByRole("button", { name: "Comment", exact: true }).tap();
      await send(page, body, { pageId, word: "echo", kinds: ["range", "range", "range"], touch: true });
      await page.getByRole("button", { name: "Close", exact: true }).tap();
      await expect(sheet).toHaveCount(0);

      await markOf(page, "bravo").tap();
      await expect(sheet).toContainText("edited words");
      await expectNoPanel(page);
      // Editing again from the reopened sheet.
      await sheet.getByRole("button", { name: "Comment actions" }).first().tap();
      await page.getByRole("menuitem", { name: "Edit" }).tap();
      await sheet.getByRole("textbox", { name: "Edit comment" }).fill("edited again");
      await sheet.getByRole("button", { name: "Save" }).tap();
      await expect(sheet.locator(".comments-body").first()).toHaveText("edited again");
      await expectNoPanel(page);
      await page.getByRole("button", { name: "Close", exact: true }).tap();
      await expect(sheet).toHaveCount(0);

      await page.getByRole("button", { name: "Open comments (3)" }).tap();
      await expect(sheet).toContainText("edited again");
      await expect(sheet).toContainText("about delta");
      await expectNoPanel(page);
      await page.getByRole("button", { name: "Close", exact: true }).tap();
      await expect(sheet).toHaveCount(0);

      await markOf(page, "bravo").tap();
      await resolve(sheet, "bravo", true);
    });

    test("the block actions sheet's Comment quotes the selected word, also after Done and a dropped selection", async ({ page }) => {
      const pageId = await newPage(page);
      const body = page.locator('.bn-editor[contenteditable="true"]');
      const bar = page.getByRole("toolbar", { name: "Editing" });
      const comment = async (word: string, kinds: string[]): Promise<void> => {
        await page.getByRole("menuitem", { name: "Comment" }).tap();
        await send(page, body, { pageId, word, kinds, touch: true });
        await page.getByRole("button", { name: "Close", exact: true }).tap();
        await expect(page.getByTestId("thread-sheet")).toHaveCount(0);
      };

      // No comment on the page yet: the long press right after Done.
      await bar.getByRole("button", { name: "Done" }).tap();
      await expect(bar).toHaveCount(0);
      await longPressWord(body, "charlie");
      await bar.getByRole("button", { name: "Block actions" }).tap();
      await comment("charlie", ["range"]);

      await longPressWord(body, "echo");
      await dropSelection(page);
      await bar.getByRole("button", { name: "Block actions" }).tap();
      await comment("echo", ["range", "range"]);
    });

    test("a legacy block thread opens from its badge in the sheet, and is edited there", async ({ page }) => {
      const at = await newPageAs(page);
      await seedLegacyThread(page, at);
      await page.getByRole("button", { name: "Open comments (1)" }).tap();
      const sheet = page.getByTestId("thread-sheet");
      await expect(sheet).toContainText("legacy words");
      await expectNoPanel(page);
      await replyAndEdit(page, sheet, true);
    });
  });
}
