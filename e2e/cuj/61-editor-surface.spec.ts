import { expect, test, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

const MOD = process.platform === "darwin" ? "Meta" : "Control";
// Mac Chromium scrolls on Home; the line-start key there is Cmd+Left.
const LINE_START = process.platform === "darwin" ? "Meta+ArrowLeft" : "Home";

async function newPage(page: Page): Promise<void> {
  const before = page.url();
  await page.getByRole("button", { name: "New page", exact: true }).first().click();
  // From a page already open, wait for the new one: the old editor would satisfy the checks below.
  await expect(page).not.toHaveURL(before);
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  await expect(page.locator(".ProseMirror[contenteditable=true]").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByLabel("Page title")).toBeFocused();
}

async function start(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1300, height: 850 });
  const user = await signIn(page.context(), { email: uniqueEmail("cuj61"), name: "Surface Tester" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  await newPage(page);
}

const body = (page: Page) => page.locator(".ProseMirror").first();
const firstLine = (page: Page) => page.locator(".ProseMirror .bn-inline-content").first();
const css = (page: Page, selector: string, prop: string): Promise<string> =>
  page.locator(selector).first().evaluate((el, name) => getComputedStyle(el).getPropertyValue(name), prop);

/** A light panel: nearly transparent, or no channel darker than 60 once composited over `--bg`. */
async function expectLightFill(page: Page, fill: string): Promise<void> {
  const base = await page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement("div"));
    probe.style.color = "var(--bg)";
    const value = getComputedStyle(probe).color;
    probe.remove();
    return value;
  });
  const channels = (value: string): number[] => {
    expect(value).toMatch(/^rgba?\(/);
    return (value.match(/[\d.]+/g) ?? []).map(Number);
  };
  const [r = 0, g = 0, b = 0, alpha = 1] = channels(fill);
  if (alpha <= 0.2) return;
  const under = channels(base);
  for (const [i, over] of [r, g, b].entries()) expect(over * alpha + (under[i] ?? 0) * (1 - alpha)).toBeGreaterThanOrEqual(60);
}

async function link(page: Page, text: string, href: string): Promise<void> {
  await page.keyboard.type(text, { delay: 20 });
  for (let i = 0; i < text.length; i++) await page.keyboard.press("Shift+ArrowLeft");
  // Cmd+K belongs to the toolbar's link button, so wait for the toolbar to mount.
  await expect(page.locator(".bn-formatting-toolbar")).toBeVisible();
  await page.keyboard.press(`${MOD}+k`);
  const input = page.getByRole("combobox", { name: "Link URL" });
  await input.fill(href);
  await input.press("Enter");
  await expect(body(page).locator(`a[href="${href}"]`)).toHaveText(text);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
}

test.describe("CUJ-61 editor surface", () => {
  // The first open of a page loads the editor bundle.
  test.describe.configure({ timeout: 60_000 });

  test("body links open: web links in a new tab, page links in place", async ({ page, context }) => {
    await context.route("https://example.org/**", (route) => route.fulfill({ body: "ok" }));
    await start(page);
    const target = page.url();
    await newPage(page);
    await firstLine(page).click();
    await link(page, "outside", "https://example.org/abc");
    await link(page, "inside", target);

    const popup = page.waitForEvent("popup");
    await body(page).getByText("outside").click();
    await expect(await popup).toHaveURL("https://example.org/abc");

    const here = page.url();
    const modified = page.waitForEvent("popup");
    await body(page).getByText("outside").click({ modifiers: [MOD] });
    await expect(await modified).toHaveURL("https://example.org/abc");
    expect(page.url()).toBe(here);
    await (await modified).close();

    // Off the link, so its hover toolbar does not cover the next one.
    await page.mouse.move(900, 700);
    const internal = context.waitForEvent("page");
    await body(page).getByText("inside").click({ modifiers: [MOD] });
    await expect(await internal).toHaveURL(target);
    expect(page.url()).toBe(here);
    await (await internal).close();

    await page.mouse.move(900, 700);
    await body(page).getByText("inside").click();
    await expect(page).toHaveURL(target);
  });

  test("Escape keeps the caret, the keyboard reaches the title and a click below continues", async ({ page }) => {
    await start(page);
    const title = page.getByLabel("Page title");
    await page.keyboard.type("T");
    await firstLine(page).click();
    await page.keyboard.press("Backspace");
    await expect(title).toBeFocused();

    await firstLine(page).click();
    await page.keyboard.type("plain", { delay: 20 });
    await page.keyboard.press("Escape");
    await page.keyboard.type("MORE", { delay: 20 });
    await expect(firstLine(page)).toHaveText("plainMORE");

    // With a selection, Escape still dismisses the formatting toolbar.
    await page.keyboard.press("Shift+ArrowLeft");
    await page.keyboard.press("Shift+ArrowLeft");
    await expect(page.locator(".bn-formatting-toolbar")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(".bn-formatting-toolbar")).toBeHidden();

    await firstLine(page).click();
    await page.keyboard.press(LINE_START);
    await page.keyboard.press("ArrowUp");
    await page.keyboard.type("X");
    await expect(title).toHaveValue("TX");

    // Walk left past the start of "plainMORE": the press at offset 0 leaves the body.
    await firstLine(page).click();
    for (let i = 0; i <= "plainMORE".length; i++) await page.keyboard.press("ArrowLeft", { delay: 20 });
    await expect(title).toBeFocused();

    await page.mouse.click(700, 800);
    await page.keyboard.type("after", { delay: 20 });
    await expect(body(page).locator(".bn-inline-content").last()).toContainText("after");
    expect(await page.evaluate(() => document.activeElement?.closest(".bn-editor") !== null)).toBe(true);
  });

  for (const scheme of ["light", "dark"] as const) {
    test(`block styles follow the ${scheme} theme`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await start(page);
      await firstLine(page).click();
      await page.keyboard.type("para", { delay: 20 });
      await page.keyboard.press("Enter");
      await page.keyboard.type("[] done", { delay: 20 });
      await body(page).locator("input[type=checkbox]").click();
      const todo = '.ProseMirror [data-content-type="checkListItem"] .bn-inline-content';
      const para = '.ProseMirror [data-content-type="paragraph"] .bn-inline-content';
      expect(await css(page, todo, "color")).not.toBe(await css(page, para, "color"));
      expect(await css(page, todo, "text-decoration-line")).toBe("line-through");

      await page.keyboard.press("Enter");
      await page.keyboard.press("Enter");
      await page.keyboard.type("/", { delay: 20 });
      const menu = page.locator(".bn-suggestion-menu");
      await expect(menu).toBeVisible();
      const icon = '.bn-suggestion-menu-item [data-position="left"]';
      expect(await css(page, icon, "background-color")).toBe(await css(page, ".bn-suggestion-menu", "background-color"));
      const badge = menu.locator('.bn-suggestion-menu-item [data-position="right"] > div').first();
      await expect(badge).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");

      const heading = menu.getByRole("option", { name: /^Heading 1/ });
      await heading.hover();
      const selected = menu.locator('[role="option"][aria-selected="true"]');
      await expect(selected).toHaveCount(1);
      await expect(heading).not.toHaveAttribute("aria-selected", "true");
      const fill = await selected.evaluate((el) => getComputedStyle(el).backgroundColor);
      await expect(heading).not.toHaveCSS("background-color", fill);
      await page.keyboard.press("Escape");
      await expect(menu).toBeHidden();

      await page.keyboard.press("Backspace");
      await page.keyboard.type("``` x = 1", { delay: 20 });
      const pre = '.ProseMirror [data-content-type="codeBlock"] > pre';
      const code = await css(page, pre, "background-color");
      const text = await css(page, pre, "color");
      expect(text).toBe(await css(page, para, "color"));
      if (scheme === "light") await expectLightFill(page, code);
      expect(await css(page, '.ProseMirror [data-content-type="codeBlock"]', "background-color")).not.toBe("rgb(22, 22, 22)");
    });
  }

  test("table borders use the border token", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await start(page);
    await firstLine(page).click();
    await page.keyboard.type("/table", { delay: 20 });
    await page.locator(".bn-suggestion-menu").getByRole("option", { name: /Table/ }).first().click();
    const border = await css(page, ".ProseMirror td", "border-top-color");
    const token = await page.evaluate(() => {
      const probe = document.body.appendChild(document.createElement("div"));
      probe.style.color = "var(--border)";
      const value = getComputedStyle(probe).color;
      probe.remove();
      return value;
    });
    expect(border).toBe(token);
  });
});
