// Plain http on a LAN or tailnet address is not a secure context: no crypto.randomUUID, crypto.subtle or
// navigator.clipboard. Turn into, Copy link to block and Move to must still work (46.2, 46.3, 46.8).
import { expect, test, type Page } from "@playwright/test";
import { blockTexts, body, MOD, newPage, team } from "../core/cuj08-helpers.ts";

test.use({ viewport: { width: 1280, height: 900 } });
test.setTimeout(120_000);

test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => {
    Object.defineProperty(Crypto.prototype, "randomUUID", { configurable: true, value: undefined });
    Object.defineProperty(Crypto.prototype, "subtle", { configurable: true, get: () => undefined });
    Object.defineProperty(Navigator.prototype, "clipboard", { configurable: true, get: () => undefined });
  });
});

async function run(page: Page, query: string): Promise<void> {
  await page.keyboard.press(`${MOD}+/`);
  await page.getByLabel("Search actions").fill(query);
  await page.keyboard.press("Enter");
}

/** What a real paste yields, read through a scratch field. */
async function pasted(page: Page): Promise<string> {
  await page.evaluate(() => {
    const field = document.createElement("textarea");
    field.id = "paste-probe";
    document.body.append(field);
    field.focus();
  });
  await page.keyboard.press(`${MOD}+v`);
  const value = await page.locator("#paste-probe").inputValue();
  await page.evaluate(() => document.getElementById("paste-probe")?.remove());
  return value;
}

test("Turn into splits a code block, Copy link to block copies, and Move to moves", async ({ page, context }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const t = await team(context, "c196a");
  await newPage(page, t, "Target B");
  await page.keyboard.type("already here");
  await expect(body(page)).toContainText("already here");
  await newPage(page, t, "Source A");
  expect(await page.evaluate(() => [typeof crypto.randomUUID, typeof navigator.clipboard])).toEqual(["undefined", "undefined"]);

  await run(page, "code");
  await page.keyboard.type("first line");
  await page.keyboard.press("Enter");
  await page.keyboard.type("second line");
  await run(page, "text");
  await expect.poll(() => blockTexts(page)).toEqual(["first line", "second line"]);
  await expect(body(page).locator('[data-content-type="codeBlock"]')).toHaveCount(0);

  await body(page).locator(".bn-inline-content", { hasText: "second line" }).click();
  await run(page, "copy link");
  await expect(page.getByRole("status").filter({ hasText: "Link copied" })).toBeVisible();
  expect(await pasted(page)).toMatch(/\/p\/[^/]+#block-.+$/);

  await body(page).locator(".bn-inline-content", { hasText: "second line" }).click();
  await run(page, "move to");
  const picker = page.getByRole("dialog", { name: "Move to", exact: true });
  await picker.getByLabel("Search destination").fill("Target B");
  await expect(picker.getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "Moved to Target B" })).toBeVisible();
  await expect.poll(() => blockTexts(page)).toEqual(["first line"]);
  expect(errors).toEqual([]);
});

test("says so when the link cannot be copied at all", async ({ page, context }) => {
  await context.addInitScript(() => {
    document.execCommand = () => false;
  });
  const t = await team(context, "c196b");
  await newPage(page, t, "Source A");
  await page.keyboard.type("a line");
  await run(page, "copy link");
  await expect(page.getByRole("status").filter({ hasText: "Couldn't copy the link" })).toBeVisible();
});
