import { expect, test, type Locator, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

const NAME = "Style Tester";

const body = (page: Page): Locator => page.locator(".page-body .bn-editor").first();
const box = async (target: Locator) => (await target.boundingBox())!;
const css = (target: Locator, prop: string, pseudo?: string): Promise<string> =>
  target.evaluate((el, [name, on]) => getComputedStyle(el, on || null).getPropertyValue(name!), [prop, pseudo ?? ""]);

/** A token as the browser resolves it, so it can be compared with a computed colour. */
const token = (page: Page, name: string): Promise<string> =>
  page.evaluate((variable) => {
    const probe = document.body.appendChild(document.createElement("i"));
    probe.style.color = `var(${variable})`;
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }, name);

async function newPage(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1300, height: 850 });
  const user = await signIn(page.context(), { email: uniqueEmail("cuj133"), name: NAME });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  await page.getByRole("button", { name: "New page", exact: true }).first().click();
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  await expect(page.locator(".ProseMirror[contenteditable=true]").first()).toBeVisible();
  await expect(page.getByLabel("Page title")).toBeFocused();
}

const type = (page: Page, text: string) => page.keyboard.type(text, { delay: 20 });

async function line(page: Page, text: string): Promise<void> {
  await type(page, text);
  await page.keyboard.press("Enter");
}

/** The bottom of the first text run in `target`: with one font and size, its offset is the baseline's offset. */
const textBottom = (target: Locator): Promise<number> =>
  target.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()!);
    return range.getBoundingClientRect().bottom;
  });

for (const scheme of ["light", "dark"] as const) {
  test.describe(`CUJ-133 page body style, ${scheme}`, () => {
    test.use({ colorScheme: scheme });

    test("placeholder, headings, divider, table and toggle", async ({ page }) => {
      await newPage(page);
      const first = body(page).locator(".bn-block-content").first();
      expect(await css(first, "content", "::after")).toBe("none");
      await first.locator(".bn-inline-content").click();
      expect(await css(first, "content", "::after")).toContain("press '/'");

      await line(page, "# Top");
      await line(page, "above");
      await line(page, "### Three");
      await line(page, "## Two");
      await type(page, "---below");
      await page.keyboard.press("Enter");
      await line(page, "> folded");
      await page.keyboard.press("Enter");
      await type(page, "/table");
      await page.locator(".bn-suggestion-menu-item", { hasText: "Table" }).first().click();

      const heading = (level: string) => body(page).locator(`[data-content-type="heading"]${level}`);
      const h1 = heading(":not([data-level])");
      await expect(heading('[data-level="3"]')).toHaveCSS("padding-top", "16px");
      await expect(heading('[data-level="3"]')).toHaveCSS("padding-bottom", "4px");
      await expect(heading('[data-level="2"]')).toHaveCSS("padding-top", "22px");
      await expect(h1).toHaveCSS("padding-top", "3px");
      const title = await box(page.getByLabel("Page title"));
      expect((await box(h1)).y - (title.y + title.height)).toBeLessThanOrEqual(8);

      const rule = body(page).locator("hr");
      await expect(rule).toHaveCSS("border-top-color", await token(page, "--border"));
      await expect(rule).toHaveCSS("margin-top", "8px");

      const text = await box(body(page).locator("p", { hasText: "above" }));
      const table = body(page).locator("table");
      expect(Math.abs((await box(table)).x - text.x)).toBeLessThanOrEqual(1);
      await expect(table.locator("td, th").first()).toHaveCSS("padding-left", "8px");

      const toggle = body(page).locator(".bn-toggle-button").first();
      expect(await box(toggle)).toMatchObject({ width: 24, height: 24 });
      await expect(toggle).toHaveCSS("color", await token(page, "--text-2"));
      await expect(toggle).toHaveCSS("transition-duration", "0.15s");
      expect(Math.abs((await box(toggle.locator("path"))).height - 10)).toBeLessThanOrEqual(1);
      await toggle.click();
      await expect(toggle).toHaveCSS("transform", "matrix(0, 1, -1, 0, 0, 0)");
    });

    test("page mention sits on the baseline, @ rows are centred, page icon is large", async ({ page }) => {
      await newPage(page);
      await type(page, "Mentioned");
      await expect(page.locator(".sidebar, nav").getByText("Mentioned").first()).toBeVisible();
      await page.getByRole("button", { name: "New page", exact: true }).first().click();
      await expect(page.getByLabel("Page title")).toHaveValue("");
      await expect(page.getByLabel("Page title")).toBeFocused();

      await page.getByLabel("Page title").hover();
      await page.getByRole("button", { name: "Add icon" }).click();
      await page.getByRole("searchbox", { name: "Search emoji" }).fill("rocket");
      await page.keyboard.press("Enter");
      const icon = page.getByRole("button", { name: "Change page icon" });
      await expect(icon).toHaveText("🚀");
      expect(parseFloat(await css(icon, "font-size"))).toBeGreaterThanOrEqual(72);
      expect(await box(icon)).toMatchObject({ width: 80, height: 80 });

      await body(page).locator(".bn-inline-content").first().click();
      await type(page, "see @");
      const menu = page.locator(".mention-menu");
      await expect(menu.getByRole("option", { name: NAME }).locator(".mention-menu__avatar")).toBeVisible();
      await expect(menu.getByRole("option", { name: "Mentioned" })).toBeVisible();
      for (const [option, mark] of [[NAME, ".mention-menu__avatar"], ["Mentioned", ".mention-menu__icon"]] as const) {
        const row = await box(menu.getByRole("option", { name: option }).getByRole("button"));
        const glyph = await box(menu.getByRole("option", { name: option }).locator(mark));
        expect(row.height).toBe(28);
        expect(Math.abs(glyph.y + glyph.height / 2 - (row.y + row.height / 2))).toBeLessThanOrEqual(1);
      }
      await menu.getByRole("option", { name: "Mentioned" }).getByRole("button").click();

      const chip = body(page).locator(".page-mention");
      await expect(chip).toContainText("Mentioned");
      const paragraph = body(page).locator("p.bn-inline-content").first();
      expect(Math.abs((await textBottom(chip.locator(".page-mention__title"))) - (await textBottom(paragraph)))).toBeLessThanOrEqual(1);
      await expect(chip).toHaveCSS("padding-left", "2px");
      await expect(chip).toHaveCSS("margin-left", "0px");
    });
  });
}
