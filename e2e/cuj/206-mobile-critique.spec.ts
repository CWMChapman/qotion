// The phone critique's fixes — buffered title keys, header, notifications row, slash type, drawer drag.
import { expect, test, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, openDrawer } from "../helpers/mobile.ts";

test.use(iphone14);
test.describe.configure({ timeout: 120_000 });

async function workspace(page: Page): Promise<string> {
  const user = await signIn(page.context(), { email: uniqueEmail("cuj206"), name: "Critique Tester" });
  const base = `/u/${user.accountIndex}/w/${user.slug}`;
  await page.goto(base);
  return base;
}

async function newPage(page: Page): Promise<void> {
  const from = page.url();
  await openDrawer(page);
  await page.locator(".sidebar .sb-team .sb-new-page").first().tap();
  await expect(page).toHaveURL((url) => url.href !== from && /\/p\/[^/]+$/.test(url.pathname));
  // The previous page's title stays on screen until the new one has loaded.
  await expect(page.locator(".page-title")).toHaveValue("");
}

const blocks = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".page-body .bn-block-content")].map((b) => `${b.dataset["contentType"]}:${b.textContent}`),
  );

test("keys typed while the editor loads keep their lines and shortcuts", async ({ page }) => {
  await workspace(page);
  // Hold the live document back, so every key below lands before there is an editor.
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.routeWebSocket(/\/collab/, async (socket) => {
    await held;
    socket.connectToServer();
  });
  await newPage(page);
  await page.locator(".page-title").fill("Buffered");
  await page.keyboard.press("Enter");
  await page.keyboard.type("A paragraph");
  await page.keyboard.press("Enter");
  await page.keyboard.type("# Heading one");
  await page.keyboard.press("Enter");
  await page.keyboard.type("more");
  release();
  await expect.poll(() => blocks(page)).toEqual(["paragraph:A paragraph", "heading:Heading one", "paragraph:more"]);
});

// The reported loss: a wrapping paragraph typed straight after Enter, on a brand new page.
test("typing straight after the title loses nothing, page after page", async ({ page }) => {
  await workspace(page);
  const long = "A paragraph of body text that is long enough to wrap onto a second line on a phone.";
  for (let index = 0; index < 3; index += 1) {
    await newPage(page);
    await page.locator(".page-title").fill(`Live ${index}`);
    await page.keyboard.press("Enter");
    await page.keyboard.type(long, { delay: 2 });
    await page.keyboard.press("Enter");
    await page.keyboard.type("# Heading one", { delay: 5 });
    await page.keyboard.press("Enter");
    await page.keyboard.type("more", { delay: 5 });
    await expect.poll(() => blocks(page)).toEqual([`paragraph:${long}`, "heading:Heading one", "paragraph:more"]);
  }
});

test("header, slash menu and the notifications row", async ({ page }) => {
  await workspace(page);
  await newPage(page);
  await page.locator(".page-title").fill("Centred");

  const title = page.locator(".topbar .crumb").last();
  await expect(title).toHaveText("Centred");
  const box = (await title.boundingBox())!;
  expect(Math.abs(box.x + box.width / 2 - page.viewportSize()!.width / 2)).toBeLessThanOrEqual(1);
  expect(await title.evaluate((n) => getComputedStyle(n).fontSize)).toBe("17px");

  await page.keyboard.press("Enter");
  await expect(page.locator(".ProseMirror[contenteditable=true]")).toBeFocused();
  await page.keyboard.type("/");
  const item = page.locator(".bn-suggestion-menu-item").first();
  await expect(item).toBeVisible();
  expect((await item.boundingBox())!.height).toBeGreaterThanOrEqual(52);
  expect(await item.locator(".bn-mt-suggestion-menu-item-title").evaluate((n) => getComputedStyle(n).fontSize)).toBe("16px");
  await expect.poll(() => item.evaluate((n) => getComputedStyle(n).backgroundColor)).toBe("rgba(0, 0, 0, 0)");
  const menu = (await page.locator(".bn-suggestion-menu").boundingBox())!;
  const bar = (await page.locator(".mobile-editor-bar").boundingBox())!;
  expect(Math.round(menu.y + menu.height)).toBe(Math.round(bar.y));
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Page actions" }).tap();
  const row = page.getByRole("menuitem", { name: /^Notifications/ });
  await expect(row).toContainText("Default");
  await row.tap();
  await expect(page.getByRole("menuitemradio", { name: "Default notifications" })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("menuitemradio", { name: "Mute page" }).tap();
  await expect(page.locator(".sheet")).toHaveCount(0);
  await page.getByRole("button", { name: "Page actions" }).tap();
  await expect(page.getByRole("menuitem", { name: /^Notifications/ })).toContainText("Muted");
});

test("a failed notifications choice shows its error in the open sub-sheet", async ({ page }) => {
  await workspace(page);
  await newPage(page);
  await page.route(/\/watches\//, (route) => (route.request().method() === "GET" ? route.continue() : route.abort()));
  await page.getByRole("button", { name: "Page actions" }).tap();
  await page.getByRole("menuitem", { name: /^Notifications/ }).tap();
  await page.getByRole("menuitemradio", { name: "Mute page" }).tap();
  await expect(page.locator(".sheet").last().getByRole("alert")).toBeVisible();
  await expect(page.getByRole("menuitemradio", { name: "Mute page" })).toBeVisible();
});

/** A finger drag, `steps` moves of 16ms. */
async function swipe(page: Page, from: number, to: number): Promise<void> {
  const y = 400;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: from, y }] });
  for (let step = 1; step <= 8; step += 1) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: from + ((to - from) * step) / 8, y }] });
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

test("the drawer is pulled open from the edge and pushed back", async ({ page }) => {
  await workspace(page);
  const app = page.locator(".app");
  await expect(page.locator(".sb-open-btn")).toBeVisible();
  await swipe(page, 5, 300);
  await expect(app).toHaveClass(/sb-open/);
  await expect.poll(async () => (await page.locator(".sidebar").boundingBox())?.x).toBe(0);
  await swipe(page, 300, 20);
  await expect(app).toHaveClass(/sb-closed/);
  // A swipe that starts away from the edge is not the drawer's.
  await swipe(page, 150, 360);
  await expect(app).toHaveClass(/sb-closed/);
});
