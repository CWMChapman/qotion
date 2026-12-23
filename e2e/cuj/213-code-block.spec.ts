import { expect, test, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { pixel7 } from "../helpers/mobile.ts";

const block = (page: Page) => page.locator('[data-content-type="codeBlock"]');
const code = (page: Page) => block(page).locator("pre code");
const language = (page: Page) => page.getByRole("combobox", { name: "Code language" });
const copy = (page: Page) => block(page).getByRole("button", { name: /^Cop/ });

async function newCodeBlock(page: Page, mobile = false): Promise<void> {
  const user = await signIn(page.context(), { email: uniqueEmail("cuj213"), name: "Coder" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  if (mobile) await page.getByRole("button", { name: /menu|sidebar/i }).first().tap();
  const create = page.getByRole("button", { name: "New page", exact: true }).first();
  await (mobile ? create.tap() : create.click());
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  const lines = page.locator(".ProseMirror[contenteditable=true] .bn-inline-content").first();
  await (mobile ? lines.tap() : lines.click());
  await page.keyboard.type("``` ", { delay: 20 });
  await expect(block(page)).toBeVisible();
  await page.keyboard.type('const greeting = "hi";', { delay: 10 });
  await page.keyboard.press("Enter");
  await page.keyboard.type("// done", { delay: 10 });
}

const colour = (page: Page, selector: string) => code(page).locator(selector).first().evaluate((node) => getComputedStyle(node).color);

test.describe("CUJ-213 code block", () => {
  test("language picker, syntax colours in both themes, and Copy without a secure context", async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (message) => void (message.type() === "error" && errors.push(message.text())));
    // The preview is plain http: no `navigator.clipboard`. Keep what the fallback writes.
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
      const set = DataTransfer.prototype.setData;
      DataTransfer.prototype.setData = function (type: string, value: string) {
        (window as unknown as { copied: string }).copied = value;
        set.call(this, type, value);
      };
    });
    await newCodeBlock(page);
    await expect(language(page)).toHaveValue("text");
    await expect(code(page).locator("[class^=hljs-]")).toHaveCount(0);

    // Keyboard focus is visible on the picker, and it keeps a dropdown arrow.
    await copy(page).focus();
    await page.keyboard.press("Shift+Tab");
    await expect(language(page)).toBeFocused();
    await expect(language(page)).toHaveCSS("outline-style", "solid");
    await expect(language(page)).toHaveCSS("appearance", "auto");

    await language(page).selectOption({ label: "JavaScript" });
    await expect(code(page).locator(".hljs-keyword")).toHaveText("const");
    await expect(code(page).locator(".hljs-comment")).toHaveText("// done");
    const light = await colour(page, ".hljs-keyword");
    expect(light).not.toBe(await code(page).evaluate((node) => getComputedStyle(node).color));
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
    expect(await colour(page, ".hljs-keyword")).not.toBe(light);

    await block(page).hover();
    await copy(page).click();
    await expect(copy(page)).toHaveText("Copied");
    expect(await page.evaluate(() => (window as unknown as { copied: string }).copied)).toBe('const greeting = "hi";\n// done');
    await expect(copy(page)).toHaveText("Copy");

    // Typing goes on in the block, and the language survives a reload.
    await code(page).locator(".hljs-comment").click();
    await page.keyboard.type("now");
    await expect(code(page).locator(".hljs-comment")).toContainText("now");
    await page.reload();
    await expect(language(page)).toHaveValue("javascript");
    await expect(code(page).locator(".hljs-keyword")).toHaveText("const");
    expect(errors.filter((text) => /content security|highlight/i.test(text))).toEqual([]);
  });

  test.describe("on a phone", () => {
    test.use(pixel7);

    test("the picker and Copy are visible, 44px, and inside the screen", async ({ page }) => {
      await newCodeBlock(page, true);
      await language(page).selectOption("javascript");
      await expect(code(page).locator(".hljs-keyword")).toHaveText("const");
      for (const control of [language(page), copy(page)]) {
        await expect(control).toBeVisible();
        const box = (await control.boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
      }
      expect(await copy(page).evaluate((node) => getComputedStyle(node).opacity)).toBe("1");
      await copy(page).tap();
      await expect(copy(page)).toHaveText("Copied");
    });
  });
});
