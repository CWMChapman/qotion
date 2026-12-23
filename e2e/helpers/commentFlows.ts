// Shared steps of the inline-comment and page-discussion CUJs 110-112.
import { randomUUID } from "node:crypto";
import { expect, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { signIn, type SignedIn } from "./auth.ts";
import { uniqueEmail } from "./ids.ts";
import { seedMember } from "./seed.ts";

export interface Member {
  user: SignedIn;
  name: string;
  context: BrowserContext;
  page: Page;
}

export interface Space {
  owner: Member;
  slug: string;
  workspaceId: string;
}

const origin = (): string => new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin;

export function headersOf(user: SignedIn): Record<string, string> {
  return {
    Origin: origin(),
    "X-TN-Account": String(user.accountIndex),
    "X-TN-User": user.userId,
    "X-TN-Mutation-Id": randomUUID(),
  };
}

/** A signed-in owner of a fresh team workspace. */
export async function newSpace(page: Page, name = "Olive Owner"): Promise<Space> {
  const context = page.context();
  const user = await signIn(context, { email: uniqueEmail("cmt-owner"), name });
  const res = await context.request.post("/api/v1/workspaces", {
    headers: headersOf(user),
    data: { name: `Comments ${randomUUID().slice(0, 6)}` },
  });
  expect(res.ok()).toBe(true);
  const { workspace } = (await res.json()) as { workspace: { id: string; slug: string } };
  return { owner: { user, name, context, page }, slug: workspace.slug, workspaceId: workspace.id };
}

/** A second person of the workspace, in a browser of their own. */
export async function addMember(browser: Browser, space: Space, who: { name: string; role?: "member" | "admin" }): Promise<Member> {
  const email = uniqueEmail("cmt-member");
  const context = await browser.newContext({ viewport: { width: 1920, height: 900 } });
  await seedMember(space.owner.context.request, { workspaceSlug: space.slug, email, name: who.name, role: who.role ?? "member" });
  const user = await signIn(context, { email, name: who.name });
  return { user, name: who.name, context, page: await context.newPage() };
}

export const pagePathOf = (space: Space, who: Member, pageId: string): string =>
  `/u/${who.user.accountIndex}/w/${space.slug}/p/${pageId}`;

export const bodyOf = (page: Page): Locator => page.locator('.page-body:not(.peek-body) .bn-editor[contenteditable="true"]');

/** A new page of the "General" teamspace holding `lines`, one block each; returns its id. */
export async function newPage(space: Space, lines: readonly string[]): Promise<string> {
  const { page, user } = space.owner;
  await page.goto(`/u/${user.accountIndex}/w/${space.slug}`);
  await page.getByRole("navigation", { name: "Sidebar" }).getByRole("button", { name: "New page in General", exact: true }).click();
  await expect(page).toHaveURL(/\/p\/[^/?]+$/);
  await expect(page.getByLabel("Page title")).toBeFocused();
  if (lines.length > 0) await writeLines(bodyOf(page), lines);
  return new URL(page.url()).pathname.split("/p/")[1]!;
}

export async function writeLines(body: Locator, lines: readonly string[]): Promise<void> {
  await expect(body).toBeVisible({ timeout: 15_000 });
  await body.click();
  const { keyboard } = body.page();
  for (const [index, line] of lines.entries()) {
    if (index > 0) await keyboard.press("Enter");
    await keyboard.type(line);
  }
  await expect(body).toContainText(lines[lines.length - 1]!);
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The client rect of the `nth` occurrence of `text` inside one text node of `body`. */
export function textRect(body: Locator, text: string, nth = 0): Promise<Rect> {
  return body.evaluate(
    (root, wanted) => {
      let seen = 0;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const data = node.textContent ?? "";
        for (let at = data.indexOf(wanted.text); at >= 0; at = data.indexOf(wanted.text, at + 1)) {
          if (seen++ !== wanted.nth) continue;
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + wanted.text.length);
          const { x, y, width, height } = range.getBoundingClientRect();
          return { x, y, width, height };
        }
      }
      throw new Error(`no ${wanted.text}`);
    },
    { text, nth },
  );
}

const selection = (page: Page): Promise<string> =>
  page.evaluate(() => (window.getSelection()?.toString() ?? "").replace(/\s+/g, " ").trim());

/** Drags from the start of `from` to the end of `to`, as a mouse selects. */
export async function selectText(body: Locator, words: Selected | string): Promise<void> {
  const { from, to = from, expected = from } = typeof words === "string" ? { from: words } : words;
  const page = body.page();
  await expect(async () => {
    const start = await textRect(body, from);
    const end = await textRect(body, to);
    await page.mouse.move(start.x + 0.5, start.y + start.height / 2);
    await page.mouse.down();
    await page.mouse.move(end.x + end.width - 0.5, end.y + end.height / 2, { steps: 8 });
    await page.mouse.up();
    expect(await selection(page)).toBe(expected);
  }).toPass({ timeout: 10_000 });
}

export const popoverOf = (page: Page): Locator => page.getByTestId("thread-popover");

/** The composer's text box, filled and sent; the new thread's popover is left open. */
export async function sendComposer(page: Page, text: string): Promise<void> {
  const composer = page.getByTestId("inline-composer");
  await composer.getByRole("textbox", { name: "Add a comment" }).fill(text);
  const saved = page.waitForResponse((res) => res.url().endsWith("/api/v1/comments/threads") && res.request().method() === "POST");
  await composer.getByRole("button", { name: "Comment", exact: true }).click();
  expect((await saved).ok()).toBe(true);
  await expect(composer).toHaveCount(0);
  await expect(popoverOf(page)).toContainText(text);
}

export async function closePopover(page: Page): Promise<void> {
  await page.keyboard.press("Escape");
  await expect(popoverOf(page)).toHaveCount(0);
}

export interface Selected {
  from: string;
  to?: string;
  /** What the selection reads as; `from` for one word. */
  expected?: string;
}

/** Selection toolbar "Comment" on the words, posted and closed. */
export async function commentOn(body: Locator, words: Selected | string, text: string): Promise<void> {
  const page = body.page();
  await selectText(body, words);
  await page.locator(".selection-toolbar__comment").click();
  await sendComposer(page, text);
  await closePopover(page);
}

export const highlights = (page: Page): Locator =>
  page.locator(".comment-range:not(.comment-range--draft), .comment-block:not(.comment-block--draft)");

/** The highlighted text, all segments joined, without a collaborator's caret label. */
export const highlighted = (page: Page): Promise<string> =>
  page.locator(".comment-range:not(.comment-range--draft)").evaluateAll((marks) =>
    marks
      .map((mark) => {
        const copy = mark.cloneNode(true) as Element;
        for (const caret of copy.querySelectorAll('[class*="collaboration-cursor"]')) caret.remove();
        return (copy.textContent ?? "").replaceAll("\u2060", "");
      })
      .join(""),
  );

export const panelOf = (page: Page): Locator => page.getByRole("region", { name: "Comments panel" });

export const commentsButton = (page: Page): Locator => page.locator(".topbar").getByRole("button", { name: "Comments", exact: true });

export async function expectPanelClosed(page: Page): Promise<void> {
  await expect(panelOf(page)).toHaveCount(0);
  await expect(commentsButton(page)).not.toHaveAttribute("aria-pressed", "true");
}

export interface ServerThread {
  id: string;
  blockId: string | null;
  anchor?: { kind: string };
  resolvedAt: string | null;
  comments: { id: string }[];
}

export async function threadsOf(who: Member, pageId: string): Promise<ServerThread[]> {
  const res = await who.context.request.get(`/api/v1/comments?pageId=${pageId}&includeResolved=true`, { headers: headersOf(who.user) });
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { threads: ServerThread[] }).threads;
}
