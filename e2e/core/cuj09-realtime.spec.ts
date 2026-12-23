// CUJ 9, realtime. Not repeated here: one-way typing, avatar appearing and sidebar replay (e2e/cuj/03),
// reload while typing (79). Here: both directions at once, presence leaving, offline divergence and reconnect.
import { expect, test } from "@playwright/test";
import { blockTexts, body, newPage, openB, team } from "./cuj08-helpers.ts";

test.use({ viewport: { width: 1280, height: 900 } });
test.setTimeout(180_000);

test("two users type at once and converge; presence shows both ways and leaves", async ({ page, context, browser }) => {
  const t = await team(context, "c9t");
  const id = await newPage(page, t, "Live");
  await page.keyboard.type("top");
  await page.keyboard.press("Enter");
  await page.keyboard.type("bottom");
  const b = await openB(browser, t, id);
  try {
    await expect(body(b.page)).toContainText("bottom", { timeout: 30_000 });
    await body(b.page).locator(".bn-block-content").filter({ hasText: "top" }).click();
    await b.page.keyboard.press("End");
    await Promise.all([
      page.keyboard.type(" from-alice-0123456789", { delay: 50 }),
      b.page.keyboard.type(" from-bob-9876543210", { delay: 50 }),
    ]);
    for (const p of [page, b.page]) {
      await expect.poll(() => blockTexts(p), { timeout: 30_000 }).toEqual(["top from-bob-9876543210", "bottom from-alice-0123456789"]);
    }
    const people = (p: typeof page) => p.getByRole("list", { name: "People on this page" });
    await expect(people(page).locator('[title="Bob Core"]')).toBeVisible();
    await expect(people(b.page).locator('[title="Alice Core"]')).toBeVisible();
    await expect(body(page).getByText("Bob Core")).toBeAttached();
    await b.page.close();
    await expect(people(page)).toHaveCount(0, { timeout: 45_000 });
  } finally {
    await b.ctx.close();
  }
});

test("a user who drops offline merges both sides on reconnect and gets presence back", async ({ page, context, browser }) => {
  const t = await team(context, "c9r");
  const id = await newPage(page, t, "Reconnect");
  await page.keyboard.type("shared");
  const b = await openB(browser, t, id);
  try {
    await expect(body(b.page)).toContainText("shared", { timeout: 30_000 });
    await b.ctx.setOffline(true);
    await expect(b.page.getByRole("status").filter({ hasText: "Offline" })).toBeVisible({ timeout: 20_000 });
    await body(b.page).locator(".bn-block-content").filter({ hasText: "shared" }).click();
    await b.page.keyboard.press("End");
    await b.page.keyboard.press("Enter");
    await b.page.keyboard.type("bob-while-offline");
    await page.keyboard.press("Enter");
    await page.keyboard.type("alice-while-bob-gone");
    await page.waitForTimeout(3_000);
    await expect(body(page)).not.toContainText("bob-while-offline");
    await b.ctx.setOffline(false);
    for (const p of [page, b.page]) {
      await expect(body(p)).toContainText("bob-while-offline", { timeout: 60_000 });
      await expect(body(p)).toContainText("alice-while-bob-gone", { timeout: 60_000 });
    }
    await expect.poll(async () => JSON.stringify(await blockTexts(page)) === JSON.stringify(await blockTexts(b.page)), { timeout: 20_000 }).toBe(true);
    await expect(b.page.getByRole("status").filter({ hasText: "Offline" })).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByRole("list", { name: "People on this page" }).locator('[title="Bob Core"]')).toBeVisible({ timeout: 30_000 });
    // Live again after the reconnect, without a reload.
    await page.keyboard.type(" after-reconnect");
    await expect(body(b.page)).toContainText("after-reconnect", { timeout: 20_000 });
  } finally {
    await b.ctx.close();
  }
});
