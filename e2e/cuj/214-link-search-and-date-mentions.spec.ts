// CUJ-214: Cmd+K searches pages and links one (URLs still work); @today/@tomorrow/@yesterday insert a date mention.
import { expect, test, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14 } from "../helpers/mobile.ts";

const MOD = process.platform === "darwin" ? "Meta" : "Control";
const body = (page: Page) => page.locator(".ProseMirror").first();

async function start(page: Page, mobile: boolean): Promise<void> {
  const user = await signIn(page.context(), { email: uniqueEmail("cuj214"), name: "Link Tester" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  await newPage(page, mobile);
}

async function newPage(page: Page, mobile: boolean): Promise<void> {
  const before = page.url();
  if (mobile) await page.locator(".sb-open-btn").tap();
  const create = page.getByRole("button", { name: "New page", exact: true }).first();
  await (mobile ? create.tap() : create.click());
  await expect(page).not.toHaveURL(before);
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  await expect(page.locator(".ProseMirror[contenteditable=true]").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByLabel("Page title")).toBeVisible();
}

/** A titled page to link to, then a second page with the caret in its body. */
async function seed(page: Page, mobile: boolean): Promise<string> {
  await start(page, mobile);
  await page.getByLabel("Page title").fill("VO target");
  await page.getByLabel("Page title").press("Enter");
  const target = new URL(page.url()).pathname;
  if (!mobile) await expect(page.locator(".sidebar").getByText("VO target")).toBeVisible();
  await newPage(page, mobile);
  const line = page.locator(".ProseMirror .bn-inline-content").first();
  await (mobile ? line.tap() : line.click());
  return target;
}

async function select(page: Page, text: string): Promise<void> {
  await page.keyboard.type(text, { delay: 20 });
  for (let i = 0; i < text.length; i++) await page.keyboard.press("Shift+ArrowLeft");
}

async function dates(page: Page): Promise<void> {
  for (const word of ["today", "tomorrow", "yesterday"]) {
    const label = word.charAt(0).toUpperCase() + word.slice(1);
    await page.keyboard.type(`@${word}`, { delay: 20 });
    await expect(page.getByRole("option", { name: label, exact: true })).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(body(page).locator("time.date-mention").filter({ hasText: `@${label}` })).toBeVisible();
    await page.keyboard.type(" ");
  }
}

test.describe("CUJ-214 desktop", () => {
  test("Cmd+K links a searched page or a URL; @ words insert dates that persist", async ({ page }) => {
    await page.setViewportSize({ width: 1300, height: 850 });
    const target = await seed(page, false);
    await select(page, "see this");
    await expect(page.locator(".bn-formatting-toolbar")).toBeVisible();
    await page.keyboard.press(`${MOD}+k`);
    const input = page.getByRole("combobox", { name: "Link URL" });
    await input.pressSequentially("VO", { delay: 30 });
    await expect(page.getByRole("option", { name: "VO target" })).toBeVisible();
    await input.press("Enter");
    const pageLink = body(page).locator(`a[href$="${target}"]`);
    await expect(pageLink).toHaveText("see this");

    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await select(page, "web");
    await expect(page.locator(".bn-formatting-toolbar")).toBeVisible();
    await page.keyboard.press(`${MOD}+k`);
    await input.fill("example.org/abc");
    await input.press("Enter");
    await expect(body(page).locator('a[href="https://example.org/abc"]')).toHaveText("web");

    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await dates(page);
    await expect(page.getByRole("status").filter({ hasText: /Saving/ })).toHaveCount(0);
    await page.waitForTimeout(1500);
    await page.reload();
    await expect(body(page).locator("time.date-mention")).toHaveCount(3);
    await pageLink.click();
    await expect(page).toHaveURL(new RegExp(`${target}$`));
  });
});

test.describe("CUJ-214 iPhone", () => {
  test.use(iphone14);

  test("the bar's Link button searches pages; @today inserts a date", async ({ page }) => {
    const target = await seed(page, true);
    await page.keyboard.type("outside", { delay: 20 });
    await page.locator(".ProseMirror .bn-inline-content").first().dblclick();
    await page.locator(".mobile-editor-bar").getByRole("button", { name: "Link", exact: true }).tap();
    await page.getByRole("combobox", { name: "Link URL" }).pressSequentially("VO", { delay: 30 });
    const option = page.locator(".link-sheet").getByRole("button", { name: "VO target" });
    expect((await option.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await option.tap();
    await expect(body(page).locator(`a[href$="${target}"]`)).toHaveText("outside");

    // Not a tap on the line: that is a tap on the new link, which opens its sheet.
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await page.keyboard.type("@today", { delay: 20 });
    await page.getByRole("option", { name: "Today", exact: true }).getByRole("button").tap();
    await expect(body(page).locator("time.date-mention")).toHaveText("@Today");
  });
});
