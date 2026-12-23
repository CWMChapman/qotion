// Mobile round 3 gaps (28.4): the typed line stays above the keyboard bar, the body does not jump when
// discussions arrive, and the comment count never sits on the text.
import { expect, test, type Page } from "@playwright/test";
import { blockOf, openNewPage, postThread } from "../helpers/comments.ts";
import { iphone14 } from "../helpers/mobile.ts";

test.use(iphone14);
test.setTimeout(120_000);

const LONG = "a paragraph whose first line runs the full width of the phone so that nothing is left over";

/** Bottom of the caret's line and top of the keyboard bar. */
const caretAndBar = (page: Page) =>
  page.evaluate(() => ({
    caret: window.getSelection()!.getRangeAt(0).startContainer.parentElement!.getBoundingClientRect().bottom,
    bar: document.querySelector(".mobile-editor-bar")!.getBoundingClientRect().top,
  }));

test("the line being typed stays above the keyboard bar", async ({ page }) => {
  const { body } = await openNewPage(page, "cuj205a");
  await body.locator(".bn-inline-content").first().tap();
  for (let i = 1; i <= 24; i++) {
    await page.keyboard.type(`line ${i}`);
    await page.keyboard.press("Enter");
  }
  // The keyboard: under `resizes-content` the window itself gets shorter.
  await page.setViewportSize({ width: 390, height: 400 });
  const line = blockOf(page, "line 12").locator(".bn-inline-content");
  await line.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await line.tap();
  await page.keyboard.press("End");
  // The line sits just above the bar, with the rest of the page behind the keyboard.
  await line.evaluate((el) => {
    const bar = document.querySelector(".mobile-editor-bar")!.getBoundingClientRect().top;
    el.closest(".scroller")!.scrollTop += el.getBoundingClientRect().bottom - bar + 4;
  });
  for (let i = 1; i <= 5; i++) {
    await page.keyboard.press("Enter");
    await page.keyboard.type(`typed ${i}`);
    const at = await caretAndBar(page);
    expect(at.caret, `line ${i}`).toBeLessThanOrEqual(at.bar);
  }
});

test("the body waits for the discussions above it, and the count stays off the text", async ({ page }) => {
  const at = await openNewPage(page, "cuj205b");
  await at.body.locator(".bn-inline-content").first().tap();
  await page.keyboard.type(LONG);
  const blockId = await blockOf(page, "first line").getAttribute("data-id");
  expect((await postThread(at, { anchor: { v: 1, kind: "page" } }, "about the page")).ok()).toBe(true);
  expect((await postThread(at, { blockId }, "about the line")).ok()).toBe(true);

  await page.route("**/api/v1/comments?*", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    await route.continue();
  });
  await page.reload();
  const editor = page.locator(".page-body .bn-editor");
  await expect(editor).toBeVisible({ timeout: 15_000 });
  // Whatever is above the body is already there when the body first shows.
  await expect(page.getByRole("region", { name: "Discussions" })).toBeVisible({ timeout: 100 });

  const badge = page.locator(".comment-badges__badge svg");
  await expect(badge).toBeVisible();
  await expect
    .poll(async () => {
      const icon = (await badge.boundingBox())!;
      const textRight = await blockOf(page, "first line")
        .locator(".bn-inline-content")
        .evaluate((el) => Math.max(...[...el.getClientRects()].map((r) => r.right)));
      return textRight - icon.x;
    })
    .toBeLessThanOrEqual(0);
});
