// Editor edge cases: mention retry, multi-line paste, indenting a selection, undo beside a peer, slash menu room.
import { type Browser, type BrowserContext, type Page, expect, test } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { seedMember } from "../helpers/seed.ts";

test.use({ viewport: { width: 1280, height: 800 } });

const editorOf = (page: Page) => page.locator('.page-body .bn-editor[contenteditable="true"]');
const blocks = (page: Page) => editorOf(page).locator(".bn-block-content");
const menu = (page: Page) => page.locator(".bn-suggestion-menu");

async function openNewPage(page: Page, context: BrowserContext, name: string): Promise<void> {
  const { accountIndex, slug } = await signIn(context, { email: uniqueEmail(name), name: "Edna Edge" });
  await page.goto(`/u/${accountIndex}/w/${slug}`);
  await page.getByRole("button", { name: "New page in General" }).click();
  await expect(page).toHaveURL(/\/p\/.+/);
  await editorOf(page).click();
}

/** The caret line's box in the window. */
function caretBox(page: Page): Promise<{ top: number; bottom: number }> {
  return page.evaluate(() => {
    const node = window.getSelection()?.anchorNode;
    const element = node instanceof Element ? node : node?.parentElement;
    const { top, bottom } = element!.closest(".bn-inline-content")!.getBoundingClientRect();
    return { top, bottom };
  });
}

test("a mention is found after a typo, and Enter with no match makes a block", async ({ page, context }) => {
  await openNewPage(page, context, "edge189a");
  await page.keyboard.type("hi @", { delay: 60 });
  await expect(page.getByRole("option", { name: "Edna Edge" })).toBeVisible();
  await page.keyboard.type("x", { delay: 60 });
  await expect(page.getByRole("option")).toHaveCount(0);
  await page.keyboard.press("Backspace");
  await page.keyboard.type("Ed", { delay: 60 });
  await expect(page.getByRole("option", { name: "Edna Edge" })).toBeVisible();
  await page.keyboard.type("q", { delay: 60 });
  await expect(page.getByRole("option")).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(blocks(page)).toHaveText(["hi @Edq", ""]);
});

test("a mention is found for a name committed by an input method", async ({ page, context }) => {
  await openNewPage(page, context, "edge189f");
  await page.keyboard.type("hi @", { delay: 60 });
  await expect(page.getByRole("option", { name: "Edna Edge" })).toBeVisible();
  const ime = await context.newCDPSession(page);
  // The half-composed text matches nobody; the committed one does.
  await ime.send("Input.imeSetComposition", { text: "zz", selectionStart: 2, selectionEnd: 2 });
  await expect(page.getByRole("option")).toHaveCount(0);
  await ime.send("Input.insertText", { text: "Ed" });
  await expect(page.getByRole("option", { name: "Edna Edge" })).toBeVisible();
});

test("every pasted line is a block, and Tab indents a selection from the first block", async ({ page, context }) => {
  await openNewPage(page, context, "edge189b");
  await editorOf(page).evaluate((root) => {
    const data = new DataTransfer();
    data.setData("text/plain", "See https://example.com\nsecond **bold** line\nthird line");
    root.querySelector(".bn-inline-content")!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(blocks(page)).toHaveText(["See https://example.com", "second bold line", "third line"]);
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Tab");
  const nested = editorOf(page).locator(".bn-block-group .bn-block-group .bn-block-content");
  await expect(nested).toHaveText(["second bold line", "third line"]);
});

async function joinAsPeer(browser: Browser, slug: string, pagePath: string): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext();
  const email = uniqueEmail("edge189peer");
  await seedMember(context.request, { workspaceSlug: slug, email, name: "Bo Peer", role: "member" });
  const peer = await signIn(context, { email, name: "Bo Peer" });
  const page = await context.newPage();
  await page.goto(`/u/${peer.accountIndex}/w/${slug}/p/${pagePath}`);
  return { context, page };
}

test("undo keeps what a peer typed into the block", async ({ page, context, browser, baseURL }) => {
  const owner = await signIn(context, { email: uniqueEmail("edge189c"), name: "Edna Edge" });
  const created = await context.request.post("/api/v1/workspaces", {
    headers: {
      Origin: new URL(baseURL!).origin,
      "X-TN-Account": String(owner.accountIndex),
      "X-TN-User": owner.userId,
      "X-TN-Mutation-Id": crypto.randomUUID(),
    },
    data: { name: `Edge ${Date.now()}` },
  });
  const { workspace } = (await created.json()) as { workspace: { slug: string } };
  await page.goto(`/u/${owner.accountIndex}/w/${workspace.slug}`);
  await page.getByRole("button", { name: "New page in General" }).click();
  await expect(page).toHaveURL(/\/p\/.+/);
  await editorOf(page).click();
  await page.keyboard.type("first");
  await page.waitForTimeout(700);
  await page.keyboard.press("Enter");
  await page.keyboard.type("mine");

  const peer = await joinAsPeer(browser, workspace.slug, page.url().split("/p/")[1]!);
  await expect(blocks(peer.page)).toHaveText(["first", /mine/]);
  await blocks(peer.page).nth(1).click();
  await peer.page.keyboard.press("End");
  await peer.page.keyboard.type(" and theirs");
  await expect(blocks(page).nth(1)).toContainText("mine and theirs");

  await page.keyboard.press("ControlOrMeta+z");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(editorOf(page)).not.toContainText("mine");
  await expect(editorOf(page)).toContainText("and theirs");
  await expect(editorOf(peer.page)).toContainText("and theirs");
  await peer.context.close();
});

test("in a short window the slash menu leaves the caret line in sight", async ({ page, context }) => {
  await page.setViewportSize({ width: 800, height: 400 });
  await openNewPage(page, context, "edge189d");
  await page.keyboard.type("a long line of text that wraps onto two lines in this narrow window because it goes on and on and on /", { delay: 5 });
  await expect(menu(page).getByRole("option").first()).toBeVisible();
  await expect
    .poll(async () => {
      const box = (await menu(page).boundingBox())!;
      const caret = await caretBox(page);
      // The caret is on the second line of the block.
      return box.y >= caret.bottom || box.y + box.height <= caret.bottom - 20;
    })
    .toBe(true);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true });

  test("the line with the slash query is above the docked menu", async ({ page, context }) => {
    // A page is made at desktop width, where the sidebar's button is; the phone layout follows from the width.
    await page.setViewportSize({ width: 1280, height: 800 });
    await openNewPage(page, context, "edge189e");
    await page.setViewportSize({ width: 390, height: 664 });
    for (let i = 0; i < 16; i++) await page.keyboard.press("Enter");
    await page.keyboard.type("/hea", { delay: 120 });
    await expect(menu(page).getByRole("option").first()).toBeVisible();
    await expect.poll(async () => (await caretBox(page)).bottom - (await menu(page).boundingBox())!.y).toBeLessThanOrEqual(0);
  });

  test("the line with the mention query is above the docked menu", async ({ page, context }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openNewPage(page, context, "edge189g");
    await page.setViewportSize({ width: 390, height: 664 });
    for (let i = 0; i < 16; i++) await page.keyboard.press("Enter");
    await page.keyboard.type("@Ed", { delay: 120 });
    await expect(page.getByRole("option", { name: "Edna Edge" })).toBeVisible();
    const docked = page.locator(".mention-menu");
    await expect.poll(async () => (await caretBox(page)).bottom - (await docked.boundingBox())!.y).toBeLessThanOrEqual(0);
  });
});
