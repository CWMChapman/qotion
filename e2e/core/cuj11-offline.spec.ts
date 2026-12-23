// CUJ 11, offline. Not repeated here: offline read after reload, body edit + checkbox replay, never-opened page,
// cache wipe on sign-out (e2e/cuj/08). Here: banner without edits, edits surviving an offline reload and a closed
// tab, offline title rename, merge with a peer's edit, and the pending count draining.
// Needs a production web build (the service worker has no precache under the Vite dev server).
import { expect, test, type Page } from "@playwright/test";
import { body, newPage, openB, team } from "./cuj08-helpers.ts";

test.use({ viewport: { width: 1280, height: 900 } });
test.setTimeout(180_000);

const status = (page: Page) => page.getByRole("status").filter({ hasText: "Offline" });

async function controlled(page: Page): Promise<void> {
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 30_000 });
}

test("banner appears and clears; queued title and body edits survive reload and a closed tab, then sync", async ({ page, context, browser }) => {
  const t = await team(context, "c11q");
  const id = await newPage(page, t, "Queue page");
  await page.keyboard.type("online-line");
  await controlled(page);
  await page.reload();
  await expect(body(page)).toContainText("online-line");
  await page.waitForTimeout(3_000);
  const url = page.url();

  await context.setOffline(true);
  await expect(status(page)).toBeVisible({ timeout: 20_000 });
  const title = page.getByRole("textbox", { name: "Page title" });
  await title.fill("Renamed offline");
  await title.press("Enter");
  await body(page).locator(".bn-block-content").filter({ hasText: "online-line" }).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("queued-line");
  await expect(status(page)).toContainText("pending", { timeout: 20_000 });
  await page.waitForTimeout(2_000);

  await page.reload();
  await expect(body(page)).toContainText("queued-line", { timeout: 30_000 });
  await expect.soft(title, "queued title shows after an offline reload").toHaveValue("Renamed offline");
  await expect(status(page)).toBeVisible();
  await page.close();
  const again = await context.newPage();
  await again.goto(url);
  await expect(body(again)).toContainText("queued-line", { timeout: 30_000 });

  await context.setOffline(false);
  await expect(status(again)).toHaveCount(0, { timeout: 60_000 });
  const b = await openB(browser, t, id);
  try {
    await expect(body(b.page)).toContainText("queued-line", { timeout: 30_000 });
    await expect.soft(b.page.getByRole("textbox", { name: "Page title" })).toHaveValue("Renamed offline", { timeout: 30_000 });
    await expect.soft(b.page.getByRole("navigation", { name: "Sidebar" }).getByRole("link", { name: "Renamed offline" })).toBeVisible();
  } finally {
    await b.ctx.close();
  }
});

test("offline edits merge with a peer's online edits made meanwhile", async ({ page, context, browser }) => {
  const t = await team(context, "c11m");
  const id = await newPage(page, t, "Merge page");
  await page.keyboard.type("base");
  await controlled(page);
  const b = await openB(browser, t, id);
  try {
    await expect(body(b.page)).toContainText("base", { timeout: 30_000 });
    await context.setOffline(true);
    await expect(status(page)).toBeVisible({ timeout: 20_000 });
    await page.keyboard.press("Enter");
    await page.keyboard.type("mine-offline");
    await body(b.page).locator(".bn-block-content").filter({ hasText: "base" }).click();
    await b.page.keyboard.press("End");
    await b.page.keyboard.type(" theirs-online");
    await context.setOffline(false);
    for (const p of [page, b.page]) {
      await expect(body(p)).toContainText("mine-offline", { timeout: 60_000 });
      await expect(body(p)).toContainText("base theirs-online", { timeout: 60_000 });
    }
    await expect(status(page)).toHaveCount(0, { timeout: 60_000 });
  } finally {
    await b.ctx.close();
  }
});
