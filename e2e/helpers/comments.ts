// Shared steps of the comment specs (113, 114): a signed-in page with text, threads over REST, and a finger's selection.
import { expect, type Locator, type Page } from "@playwright/test";
import { signIn, type SignedIn } from "./auth.ts";
import { headersOf } from "./commentFlows.ts";
import { uniqueEmail } from "./ids.ts";

export interface CommentedPage {
  user: SignedIn;
  pageId: string;
  body: Locator;
}

export interface ListedThread {
  id: string;
  blockId: string | null;
  anchor: { kind: string; quote?: string; start?: unknown; end?: unknown };
}

/** A new, empty page of a new user, the caret in its title. */
export async function openNewPage(page: Page, prefix: string): Promise<CommentedPage> {
  const user = await signIn(page.context(), { email: uniqueEmail(prefix), name: "Cora Comment" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  await expect(page.locator(".scroller")).toBeVisible();
  const before = page.url();
  await page.keyboard.press("ControlOrMeta+Shift+N");
  await expect.poll(() => page.url()).not.toBe(before);
  await expect(page.getByLabel("Page title")).toBeFocused();
  const body = page.locator('.bn-editor[contenteditable="true"]');
  await expect(body).toBeVisible({ timeout: 15_000 });
  return { user, pageId: new URL(page.url()).pathname.split("/p/")[1]!, body };
}

export async function listThreads(page: Page, at: CommentedPage): Promise<ListedThread[]> {
  const res = await page.context().request.get(`/api/v1/comments?pageId=${at.pageId}`, { headers: headersOf(at.user) });
  expect(res.ok(), res.ok() ? "" : `${res.status()} ${await res.text()}`).toBe(true);
  return ((await res.json()) as { threads: ListedThread[] }).threads;
}

/** A thread created over REST; `target` is the legacy `blockId` or an `anchor`. */
export function postThread(at: CommentedPage, target: Record<string, unknown>, text: string) {
  return at.body.page().context().request.post("/api/v1/comments/threads", {
    headers: headersOf(at.user),
    data: { pageId: at.pageId, ...target, body: { v: 1, spans: [{ type: "text", text }] } },
  });
}

export const blockOf = (page: Page, text: string): Locator =>
  page.locator('.bn-editor [data-node-type="blockContainer"][data-id]', { hasText: text }).last();

/** The client rect of `word` inside the editor's text. */
export function wordRect(body: Locator, word: string): Promise<{ x: number; y: number; width: number; height: number }> {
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

export const selectedText = (page: Page): Promise<string> => page.evaluate(() => window.getSelection()?.toString().trim() ?? "");

/** A long press with a real touch point, as a finger selects a word. `lastWord` ends the text: the caret goes there first. */
export async function longPressWord(body: Locator, word: string, lastWord: string): Promise<void> {
  const page = body.page();
  const last = await wordRect(body, lastWord);
  await expect(async () => {
    await page.touchscreen.tap(last.x + last.width - 2, last.y + last.height / 2);
    await page.waitForTimeout(200);
    const atEnd = await page.evaluate((end) => {
      const at = window.getSelection();
      const text = at?.anchorNode?.textContent ?? "";
      return text.endsWith(end) && at !== null && at.anchorOffset >= text.length - 1;
    }, lastWord);
    expect(atEnd).toBe(true);
  }).toPass({ timeout: 5_000 });
  const rect = await wordRect(body, word);
  const cdp = await page.context().newCDPSession(page);
  const point = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  await cdp.send("Input.synthesizeTapGesture", { ...point, duration: 900, gestureSourceType: "touch" });
  await cdp.detach();
  await expect.poll(() => selectedText(page)).toBe(word);
}

/**
 * How far the margin icon of a block is from the centre of the block's first line. The line is measured here, apart
 * from the app's own helper: the first character of the block's own content (table: first cell; image: top + 12px;
 * database: its title field's content box).
 */
export function iconOffset(icon: Locator, blockId: string): Promise<number> {
  return icon.evaluate((button, id) => {
    const block = document.querySelector(`.bn-editor [data-node-type="blockContainer"][data-id="${id}"]`)!;
    const content = block.querySelector(".bn-block-content")!;
    const type = content.getAttribute("data-content-type");
    const centre = (element: Element): number => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if ((node.textContent ?? "").trim() === "") continue;
        const range = document.createRange();
        range.setStart(node, 0);
        range.setEnd(node, 1);
        const rect = range.getClientRects()[0]!;
        return rect.top + rect.height / 2;
      }
      throw new Error(`no text in ${type}`);
    };
    let line: number;
    if (type === "image") line = content.querySelector("img")!.getBoundingClientRect().top + 12;
    else if (type === "table") line = centre(content.querySelector("td, th")!);
    else if (type === "databaseView") {
      const title = content.querySelector(".database-view-title input")!;
      const style = getComputedStyle(title);
      const [above, below] = [parseFloat(style.paddingTop), parseFloat(style.paddingBottom)];
      const textTop = title.getBoundingClientRect().top + parseFloat(style.borderTopWidth) + above;
      line = textTop + (title.clientHeight - above - below) / 2;
    }
    else line = centre(content.querySelector(".bn-inline-content")!);
    const box = button.getBoundingClientRect();
    return Math.round(Math.abs(box.top + box.height / 2 - line) * 10) / 10;
  }, blockId);
}
