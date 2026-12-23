// CUJ-216: a comment on words inside a table cell anchors to those words, not to the whole table. The mobile run is
// Chromium with a phone's metrics; iOS Safari's selection is not covered here.
import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  addMember,
  bodyOf,
  closePopover,
  highlighted,
  highlights,
  newPage,
  newSpace,
  pagePathOf,
  popoverOf,
  selectText,
  sendComposer,
  textRect,
  threadsOf,
  type Space,
} from "../helpers/commentFlows.ts";
import { pixel7 } from "../helpers/mobile.ts";

const FIRST = "alpha bravo charlie";
const SECOND = "delta echo foxtrot";

/** A new page holding a table whose first two cells have text. */
async function tablePage(space: Space, create: (space: Space) => Promise<string> = (at) => newPage(at, [])): Promise<{ pageId: string; body: Locator }> {
  const { page } = space.owner;
  const pageId = await create(space);
  const body = bodyOf(page);
  await body.click();
  await page.keyboard.type("/table");
  await expect(page.getByRole("option", { name: /^Table/ }).first()).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(body.locator("table")).toBeVisible();
  await body.locator("td, th").first().click();
  await page.keyboard.type(FIRST);
  await page.keyboard.press("Tab");
  await page.keyboard.type(SECOND);
  await expect(body.locator("table")).toContainText(SECOND);
  return { pageId, body };
}

const draft = (page: Page): Locator => page.locator(".comment-range--draft");
const wholeBlock = (page: Page): Locator => page.locator(".comment-block");
const markOf = (page: Page, text: string): Locator => page.locator(".comment-range:not(.comment-range--draft)", { hasText: text });

async function expectDraftOn(page: Page, text: string): Promise<void> {
  await expect(page.getByTestId("inline-composer")).toBeVisible();
  await expect(draft(page)).toHaveText(text);
  await expect(wholeBlock(page)).toHaveCount(0);
}

const anchorKinds = async (space: Space, pageId: string): Promise<(string | undefined)[]> =>
  (await threadsOf(space.owner, pageId)).map((thread) => thread.anchor?.kind);

/** The popover opens beside the commented words: not over them, and near them. */
async function expectBeside(page: Page, body: Locator, word: string): Promise<void> {
  await expect(async () => {
    const mark = await textRect(body, word);
    const card = (await popoverOf(page).boundingBox())!;
    const below = card.y - (mark.y + mark.height);
    const above = mark.y - (card.y + card.height);
    expect(Math.max(below, above)).toBeGreaterThanOrEqual(-1);
    expect(Math.max(below, above)).toBeLessThan(60);
  }).toPass({ timeout: 5_000 });
}

/** A phone has no sidebar on screen: the new-page shortcut instead. */
async function newPageByKeys({ owner, slug }: Space): Promise<string> {
  await owner.page.goto(`/u/${owner.user.accountIndex}/w/${slug}`);
  await expect(owner.page.locator(".scroller")).toBeVisible();
  await owner.page.keyboard.press("ControlOrMeta+Shift+N");
  await expect(owner.page.getByLabel("Page title")).toBeFocused();
  return new URL(owner.page.url()).pathname.split("/p/")[1]!;
}

test.describe("CUJ-216 desktop", () => {
  test.use({ viewport: { width: 1600, height: 900 } });

  test("words in a cell: toolbar and shortcut anchor to them; reload, second user, reply, resolve, delete", async ({ page, browser }) => {
    const space = await newSpace(page);
    const { pageId, body } = await tablePage(space);
    const other = await addMember(browser, space, { name: "Wanda Watcher" });
    await other.page.goto(pagePathOf(space, other, pageId));
    await expect(bodyOf(other.page)).toContainText(SECOND);

    await selectText(body, "bravo");
    await page.locator(".selection-toolbar__comment").click();
    await expectDraftOn(page, "bravo");
    await sendComposer(page, "about bravo");
    await expect(highlights(page)).toHaveText("bravo");
    await expectBeside(page, body, "bravo");
    await expect.poll(() => anchorKinds(space, pageId)).toEqual(["range"]);
    await expect(highlights(other.page)).toHaveText("bravo");
    await expect(wholeBlock(other.page)).toHaveCount(0);

    await popoverOf(page).getByRole("textbox", { name: "Reply" }).fill("a reply");
    await popoverOf(page).getByRole("button", { name: /^(Reply|Comment|Send)$/ }).click();
    await expect(popoverOf(page).locator(".comments-body")).toHaveCount(2);
    await closePopover(page);

    await selectText(body, "echo");
    await page.keyboard.press("ControlOrMeta+Shift+M");
    await expectDraftOn(page, "echo");
    await sendComposer(page, "about echo");
    await closePopover(page);

    await page.reload();
    await expect(markOf(page, "bravo")).toHaveText("bravo", { timeout: 15_000 });
    await expect(markOf(page, "echo")).toHaveText("echo");
    await expect(wholeBlock(page)).toHaveCount(0);

    await markOf(page, "echo").click();
    await expect(popoverOf(page)).toContainText("about echo");
    await popoverOf(page).getByRole("button", { name: "Comment actions" }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    await expect(markOf(page, "echo")).toHaveCount(0);
    if (await popoverOf(page).count()) await closePopover(page);

    await markOf(page, "bravo").click();
    await expect(popoverOf(page)).toContainText("a reply");
    await popoverOf(page).getByRole("button", { name: "Resolve thread" }).click();
    await expect(highlights(page)).toHaveCount(0);
    // The deleted thread leaves for others once its undo window ends.
    await expect(highlights(other.page)).toHaveCount(0, { timeout: 15_000 });
  });

  test("a drag across two cells anchors to the text of those cells", async ({ page, browser }) => {
    const space = await newSpace(page);
    const { pageId, body } = await tablePage(space);

    const from = await textRect(body, "bravo");
    const to = await textRect(body, "echo");
    await page.mouse.move(from.x + 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + 2, to.y + to.height / 2, { steps: 10 });
    await page.mouse.up();
    await page.keyboard.press("ControlOrMeta+Shift+M");
    await expect(page.getByTestId("inline-composer")).toBeVisible();
    await expect(wholeBlock(page)).toHaveCount(0);
    await sendComposer(page, "about two cells");
    await expect.poll(() => highlighted(page)).toBe(FIRST + SECOND);
    await expect.poll(() => anchorKinds(space, pageId)).toEqual(["range"]);

    const other = await addMember(browser, space, { name: "Wanda Watcher" });
    await other.page.goto(pagePathOf(space, other, pageId));
    await expect.poll(() => highlighted(other.page), { timeout: 15_000 }).toBe(FIRST + SECOND);
  });
});

test.describe("CUJ-216 mobile", () => {
  test.use(pixel7);

  test("a long-pressed word in a cell, then the bar's Comment", async ({ page }) => {
    const space = await newSpace(page);
    const { pageId, body } = await tablePage(space, newPageByKeys);
    const rect = await textRect(body, "bravo");
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.synthesizeTapGesture", { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, duration: 900, gestureSourceType: "touch" });
    await cdp.detach();
    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString().trim())).toBe("bravo");
    await page.getByRole("toolbar", { name: "Editing" }).getByRole("button", { name: "Comment", exact: true }).tap();
    await expectDraftOn(page, "bravo");
    const composer = page.getByTestId("inline-composer");
    await composer.getByRole("textbox", { name: "Add a comment" }).fill("on a phone");
    await composer.getByRole("button", { name: "Comment", exact: true }).tap();
    await expect(page.getByTestId("thread-sheet")).toContainText("on a phone");
    await expect(highlights(page)).toHaveText("bravo");
    await expect.poll(() => anchorKinds(space, pageId)).toEqual(["range"]);
  });
});
