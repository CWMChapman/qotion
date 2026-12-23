// Inline comments on a phone: the thread sheet, not the panel, and what it keeps visible.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { blockOf, iconOffset, listThreads, longPressWord, openNewPage, postThread, wordRect, type CommentedPage } from "../helpers/comments.ts";
import { iphone14, pixel7 } from "../helpers/mobile.ts";

const HEADING = "Release plan";
const FIRST = "alpha bravo charlie delta echo";
const SECOND = "foxtrot golf hotel";

const panelOf = (page: Page): Locator => page.getByRole("region", { name: "Comments panel" });
const sheetOf = (page: Page): Locator => page.getByTestId("thread-sheet");
const bar = (page: Page): Locator => page.getByRole("toolbar", { name: "Editing" });
const markOf = (page: Page, word: string): Locator => page.locator(".comment-range:not(.comment-range--draft)", { hasText: word });

/** An H1 and two paragraphs; the caret at the end of the last. */
async function writePage(page: Page): Promise<CommentedPage> {
  const at = await openNewPage(page, "cuj113");
  await at.body.click();
  await page.keyboard.type(`# ${HEADING}`);
  await page.keyboard.press("Enter");
  await page.keyboard.type(FIRST);
  await page.keyboard.press("Enter");
  await page.keyboard.type(SECOND);
  await expect(at.body).toContainText(SECOND);
  return at;
}

async function closeSheet(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Close", exact: true }).tap();
  await expect(sheetOf(page)).toHaveCount(0);
}

const sheetAround = (page: Page, content: Locator): Locator =>
  page.locator(".sheet-root").filter({ has: content }).locator(".sheet").first();

/** The composer is the phone's bottom sheet, not the desktop card. */
async function expectComposerSheet(page: Page): Promise<void> {
  const sheet = sheetAround(page, page.getByTestId("inline-composer"));
  await expect(sheet).toContainText("New comment");
  const height = page.viewportSize()!.height;
  // Polled: the sheet slides in.
  await expect
    .poll(async () => {
      const box = (await sheet.boundingBox())!;
      return Math.round(box.y + box.height);
    })
    .toBe(height);
  await expect(panelOf(page)).toHaveCount(0);
}

/** The thread sheet: half height at the bottom, and the panel is not up. */
async function expectThreadSheet(page: Page): Promise<void> {
  const dialog = sheetAround(page, sheetOf(page));
  await expect(sheetOf(page)).toBeVisible();
  const height = page.viewportSize()!.height;
  // Polled: the sheet slides in.
  await expect.poll(async () => Math.round((await dialog.boundingBox())!.y + (await dialog.boundingBox())!.height)).toBe(height);
  expect((await dialog.boundingBox())!.y).toBeGreaterThan(height * 0.4);
  await expect(panelOf(page)).toHaveCount(0);
}

async function expectAboveSheet(page: Page, mark: Locator, content: Locator = sheetOf(page)): Promise<void> {
  const sheet = sheetAround(page, content);
  await expect
    .poll(async () => {
      const box = (await mark.first().boundingBox())!;
      return box.y >= 0 && box.y + box.height <= (await sheet.boundingBox())!.y;
    })
    .toBe(true);
}

for (const [name, device] of [["Pixel 7", pixel7], ["iPhone 14", iphone14]] as const) {
  test.describe(`CUJ-113 mobile comments, ${name}`, () => {
    test.use(device);

    test("the bar's Comment at a caret comments the whole block, in sheets", async ({ page }) => {
      const at = await writePage(page);
      await bar(page).getByRole("button", { name: "Comment", exact: true }).tap();
      const composer = page.getByTestId("inline-composer");
      await expectComposerSheet(page);
      await composer.getByRole("textbox", { name: "Add a comment" }).fill("all of it");
      await composer.getByRole("button", { name: "Comment", exact: true }).tap();
      await expect(sheetOf(page)).toContainText("all of it");
      await expectThreadSheet(page);
      await expect.poll(async () => (await listThreads(page, at)).map((t) => t.anchor.kind)).toEqual(["block"]);
      await expect(markOf(page, SECOND)).toHaveText(SECOND);
    });

    test("a selection is highlighted exactly; the icon and the highlight open the thread sheet", async ({ page, context }) => {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      const at = await writePage(page);
      await longPressWord(at.body, "bravo", "hotel");
      await bar(page).getByRole("button", { name: "Comment", exact: true }).tap();
      const composer = page.getByTestId("inline-composer");
      await expectComposerSheet(page);
      const draft = page.locator(".comment-range--draft");
      await expect(draft).toHaveText("bravo");
      await expectAboveSheet(page, draft, composer);
      await composer.getByRole("textbox", { name: "Add a comment" }).fill("about bravo");
      await composer.getByRole("button", { name: "Comment", exact: true }).tap();
      await expect(sheetOf(page)).toContainText("about bravo");
      await expect(markOf(page, "bravo")).toHaveText("bravo");
      await expectAboveSheet(page, markOf(page, "bravo"));
      await closeSheet(page);

      const other = await blockOf(page, SECOND).getAttribute("data-id");
      expect((await postThread(at, { blockId: other }, "about the second")).ok()).toBe(true);
      await expect(markOf(page, SECOND)).toHaveCount(1);

      const first = (await blockOf(page, FIRST).getAttribute("data-id"))!;
      const icon = page.locator(`.comment-badges__badge[data-block-id="${first}"]`);
      await icon.tap();
      await expect(sheetOf(page)).toContainText("about bravo");
      await expect(sheetOf(page)).not.toContainText("about the second");
      await expectThreadSheet(page);
      await expectAboveSheet(page, markOf(page, "bravo"));

      await sheetOf(page).getByRole("button", { name: "Comment actions" }).tap();
      const rows = page.getByRole("menuitem");
      await expect(rows.first()).toBeVisible();
      for (const row of await rows.all()) expect(Math.round((await row.boundingBox())!.height)).toBeGreaterThanOrEqual(44);
      await page.getByRole("menuitem", { name: "Copy link" }).tap();
      await expect(page.locator(".toast", { hasText: "Link copied" })).toBeVisible();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(
        /\/u\/\d+\/w\/[^/]+\/p\/[^?]+\?thread=[^&]+&comment=[^&#]+$/,
      );
      await closeSheet(page);

      await markOf(page, "bravo").tap();
      await expect(sheetOf(page)).toContainText("about bravo");
      await expect(sheetOf(page)).not.toContainText("about the second");
      await expectThreadSheet(page);
    });

    test("two threads of a block list in the sheet with back; the panel sheet has Open and Resolved", async ({ page }) => {
      const at = await writePage(page);
      const first = (await blockOf(page, FIRST).getAttribute("data-id"))!;
      expect((await postThread(at, { blockId: first }, "one")).ok()).toBe(true);
      expect((await postThread(at, { blockId: first }, "two")).ok()).toBe(true);
      const icon = page.getByRole("button", { name: "Open comments (2)" });
      await icon.tap();
      const rows = sheetOf(page).locator(".thread-sheet__row");
      await expect(rows).toHaveCount(2);
      await rows.filter({ hasText: "two" }).tap();
      const back = page.getByRole("dialog").getByRole("button", { name: "Back", exact: true });
      await expect(back).toBeVisible();
      await expect(page.getByRole("button", { name: "Resolve thread" })).toHaveCount(1);
      await back.tap();
      await expect(back).toHaveCount(0);
      await expect(rows).toHaveCount(2);
      await rows.filter({ hasText: "two" }).tap();
      await page.getByRole("button", { name: "Resolve thread" }).tap();
      await expect(rows).toHaveCount(0);
      await expect(sheetOf(page)).toContainText("one");
      await closeSheet(page);

      await page.locator(".topbar").getByRole("button", { name: "Page actions" }).tap();
      await page.getByRole("menuitem", { name: /^Comments/ }).tap();
      const panel = panelOf(page);
      await expect(panel.getByRole("tab", { name: "Open" })).toHaveAttribute("aria-selected", "true");
      await expect(panel.locator(".comments-body")).toHaveText(["one"]);
      await panel.getByRole("tab", { name: "Resolved" }).tap();
      await expect(panel.locator(".comments-body")).toHaveText(["two"]);
    });

    test("the margin icon is centred on the first line of an H1 and a paragraph", async ({ page }) => {
      const at = await writePage(page);
      for (const text of [HEADING, FIRST]) {
        const id = (await blockOf(page, text).getAttribute("data-id"))!;
        expect((await postThread(at, { blockId: id }, "aligned?")).ok()).toBe(true);
        const icon = page.locator(`.comment-badges__badge[data-block-id="${id}"]`);
        await expect.poll(() => iconOffset(icon, id)).toBeLessThanOrEqual(2);
        const box = (await icon.boundingBox())!;
        expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
        expect(box.x).toBeGreaterThan((await wordRect(at.body, text.split(" ")[0]!)).x);
      }
    });
  });
}
