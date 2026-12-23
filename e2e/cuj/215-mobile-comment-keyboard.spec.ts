// Row 40.3: with the on-screen keyboard up, the comment sheet sits on it and the commented words stay in view above.
// Playwright has no keyboard, so `visualViewport` is replaced by one the test can shrink, as iOS Safari's does.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { openNewPage, wordRect } from "../helpers/comments.ts";
import { iphone14 } from "../helpers/mobile.ts";

const KEYBOARD = 344;

async function fakeKeyboard(page: Page): Promise<void> {
  await page.addInitScript(() => {
    let covered = 0;
    let pan = 0;
    const fake = new EventTarget();
    Object.defineProperties(fake, {
      height: { get: () => window.innerHeight - covered },
      width: { get: () => window.innerWidth },
      offsetTop: { get: () => pan },
      offsetLeft: { get: () => 0 },
      scale: { get: () => 1 },
    });
    Object.defineProperty(window, "visualViewport", { configurable: true, get: () => fake });
    Object.assign(window, {
      showKeyboard: (height: number, offsetTop: number) => {
        covered = height;
        pan = offsetTop;
        fake.dispatchEvent(new Event("resize"));
        fake.dispatchEvent(new Event("scroll"));
      },
    });
  });
}

/** `offsetTop` is how far iOS has panned the visual viewport to show the focused field. */
const keyboard = (page: Page, height: number, offsetTop = 0): Promise<void> =>
  page.evaluate(
    ([h, top]) => (window as unknown as { showKeyboard: (height: number, offsetTop: number) => void }).showKeyboard(h!, top!),
    [height, offsetTop],
  );

/** A page of 18 lines with "bravo" where the keyboard will be, and its comment composer open. */
async function composeOnBravo(page: Page): Promise<Locator> {
  await fakeKeyboard(page);
  const { body } = await openNewPage(page, "cuj215");
  await body.click();
  for (let line = 1; line <= 18; line++) {
    await page.keyboard.type(line === 14 ? "alpha bravo charlie" : `line ${line}`);
    await page.keyboard.press("Enter");
  }
  await expect.poll(async () => (await wordRect(body, "bravo")).y).toBeGreaterThan(844 - KEYBOARD);

  await select(body, "bravo");
  await page.getByRole("toolbar", { name: "Editing" }).getByRole("button", { name: "Comment", exact: true }).tap();
  const composer = page.getByTestId("inline-composer");
  await expect(composer.getByRole("textbox", { name: "Add a comment" })).toBeFocused();
  return composer;
}

/** Selects `word` as a finger would leave it: the editor focused, the word in the DOM selection. */
async function select(body: Locator, word: string): Promise<void> {
  const rect = await wordRect(body, word);
  await body.page().touchscreen.tap(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await expect(body).toBeFocused();
  await body.evaluate((root, wanted) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.textContent?.indexOf(wanted) ?? -1;
      if (at < 0) continue;
      window.getSelection()!.setBaseAndExtent(node, at, node, at + wanted.length);
      return;
    }
  }, word);
}

/** The sheet ends where the keyboard starts, and `mark` is whole between the top bar and the sheet. */
async function expectClear(content: Locator, mark: Locator, control: Locator): Promise<void> {
  const page = content.page();
  const sheet = page.locator(".sheet-root:not(.sheet-root--leaving) .sheet").filter({ has: content });
  const visible = page.viewportSize()!.height - KEYBOARD;
  await expect
    .poll(async () => {
      const [box, word, bar, button] = await Promise.all([
        sheet.boundingBox(),
        mark.first().boundingBox(),
        page.locator(".topbar").boundingBox(),
        control.boundingBox(),
      ]);
      return {
        sheetOnKeyboard: Math.abs(box!.y + box!.height - visible) <= 1,
        wordBelowTopBar: word!.y >= bar!.y + bar!.height,
        wordAboveSheet: word!.y + word!.height <= box!.y,
        controlInView: button!.y >= box!.y && button!.y + button!.height <= visible,
      };
    })
    .toEqual({ sheetOnKeyboard: true, wordBelowTopBar: true, wordAboveSheet: true, controlInView: true });
}

test.describe("CUJ-215 mobile comment sheets over the keyboard", () => {
  test.use(iphone14);

  test("the composer and the thread sheet leave the commented word visible", async ({ page }) => {
    const composer = await composeOnBravo(page);
    const input = composer.getByRole("textbox", { name: "Add a comment" });
    await keyboard(page, KEYBOARD);
    await input.fill("one\ntwo\nthree");
    const draft = page.locator(".comment-range--draft");
    await expect(draft).toHaveText("bravo");
    const submit = composer.getByRole("button", { name: "Comment", exact: true });
    await expectClear(composer, draft, submit);

    await submit.tap();
    const thread = page.getByTestId("thread-sheet");
    await expect(thread).toContainText("three");
    const reply = thread.getByRole("textbox", { name: "Reply" });
    // A thread longer than what the keyboard leaves.
    for (let n = 1; n <= 8; n++) {
      await reply.fill(`reply ${n}`);
      await thread.getByRole("button", { name: /^(Reply|Comment|Send)$/ }).tap();
      await expect(thread.locator(".comments-body")).toHaveCount(n + 1);
    }
    await reply.tap();
    await keyboard(page, KEYBOARD);
    const mark = page.locator(".comment-range:not(.comment-range--draft)", { hasText: "bravo" });
    await expectClear(thread, mark, reply);
    await reply.fill("last words");
    await expectClear(thread, mark, thread.getByRole("button", { name: /^(Reply|Comment|Send)$/ }));
  });

  test("a panned visual viewport still shows the commented word", async ({ page }) => {
    const composer = await composeOnBravo(page);
    const pan = 200;
    await keyboard(page, KEYBOARD, pan);
    const sheet = page.locator(".sheet-root .sheet").filter({ has: composer });
    const draft = page.locator(".comment-range--draft");
    await expect
      .poll(async () => {
        const [box, word] = await Promise.all([sheet.boundingBox(), draft.boundingBox()]);
        return {
          sheetOnKeyboard: Math.abs(box!.y + box!.height - (844 - KEYBOARD + pan)) <= 1,
          wordInBand: word!.y >= pan && word!.y + word!.height <= box!.y,
        };
      })
      .toEqual({ sheetOnKeyboard: true, wordInBand: true });
  });

  // Sideways there is no room for the word as well; the sheet must still hold the box and its button.
  test("a phone turned sideways keeps the comment button in reach", async ({ page }) => {
    const composer = await composeOnBravo(page);
    await composer.getByRole("textbox", { name: "Add a comment" }).fill("sideways");
    await page.setViewportSize({ width: 667, height: 375 });
    await keyboard(page, 220);
    const sheet = page.locator(".sheet-root .sheet").filter({ has: composer });
    const submit = composer.getByRole("button", { name: "Comment", exact: true });
    await expect
      .poll(async () => {
        const [box, button] = await Promise.all([sheet.boundingBox(), submit.boundingBox()]);
        return {
          tall: box!.height >= 140,
          onScreen: box!.y >= 0 && Math.abs(box!.y + box!.height - 155) <= 1,
          buttonInSheet: button!.y >= box!.y && button!.y + button!.height <= 155,
        };
      })
      .toEqual({ tall: true, onScreen: true, buttonInSheet: true });
  });
});
