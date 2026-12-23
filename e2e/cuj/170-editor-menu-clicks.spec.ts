// CUJ-170: clicking a slash menu item below the last block keeps the caret (so the emoji picker stays open and
// loads from the app itself), and a link URL typed right after the toolbar's link button arrives whole.
import { expect, test } from "@playwright/test";
import { body, newPage, team } from "../core/cuj08-helpers.ts";

test.use({ viewport: { width: 1280, height: 900 } });

test("slash Emoji inserts an emoji without any third-party request", async ({ page, context, baseURL }) => {
  const external: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.protocol.startsWith("http") && url.host !== new URL(baseURL!).host) external.push(url.href);
  });
  const t = await team(context, "c170e");
  await newPage(page, t, "Emoji");
  await page.keyboard.type("/emoji", { delay: 80 });
  await page.locator(".bn-suggestion-menu").getByRole("option").filter({ hasText: /^Emoji/ }).first().click();
  await page.locator(".bn-frimousse-emoji:visible").first().click();
  await expect(body(page).locator('[data-content-type="paragraph"]').first()).toHaveText(/\p{Extended_Pictographic}/u);
  await expect(body(page).locator('[data-content-type="paragraph"]'), "the clicks added no blocks").toHaveCount(1);
  expect(external).toEqual([]);
});

test("a link typed straight after the toolbar button keeps the whole URL", async ({ page, context }) => {
  const t = await team(context, "c170l");
  await newPage(page, t, "Links");
  await page.keyboard.type("anchorword");
  await page.keyboard.press("Shift+Home");
  await page.locator(".selection-toolbar").getByRole("button", { name: /link/i }).click();
  await page.keyboard.type("https://example.com/toolbar");
  await page.keyboard.press("Enter");
  await expect(body(page).locator('a[href="https://example.com/toolbar"]')).toHaveText("anchorword");
});
