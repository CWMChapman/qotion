// Inline/linked database block and slash menu.
import { type Page, expect, test } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test.use({ viewport: { width: 1300, height: 850 } });

async function openNewPage(page: Page, base: string): Promise<void> {
  await page.goto(base);
  await page.getByRole("button", { name: "New page in General" }).click();
  await expect(page).toHaveURL(/\/p\/.+/);
  await page.locator('.bn-editor[contenteditable="true"]').click();
}

const menu = (page: Page) => page.locator(".bn-suggestion-menu");

test.describe("inline database block and slash menu", () => {
  test("slash menu: order, Text on Enter, No results, simple table, emoji Escape, picker focus", async ({ page, context }) => {
    test.setTimeout(60_000);
    const warnings: string[] = [];
    page.on("console", (message) => {
      if (message.text().includes("same key")) warnings.push(message.text());
    });
    const { accountIndex, slug } = await signIn(context, { email: uniqueEmail("db32a"), name: "DB32" });
    await openNewPage(page, `/u/${accountIndex}/w/${slug}`);
    const editor = page.locator('.bn-editor[contenteditable="true"]');

    await page.keyboard.type("/");
    await expect(menu(page).getByRole("option").first()).toContainText("Text");
    await expect(menu(page).getByRole("option").nth(1)).toContainText("Page");
    await page.keyboard.press("Enter");
    await expect(editor.locator('[data-content-type="paragraph"]').first()).toBeVisible();
    await expect(menu(page)).toBeHidden();

    // Typed at human speed: BlockNote closes the menu when several keys arrive before it has loaded any match.
    // Not "/call": that finds the Callout block.
    await page.keyboard.type("/zzqx", { delay: 120 });
    await expect(menu(page)).toContainText("No results");
    await expect(menu(page).locator(".bn-suggestion-menu-label")).toHaveCount(0);
    await page.keyboard.press("Escape");
    for (let i = 0; i < 5; i++) await page.keyboard.press("Backspace");

    await page.keyboard.type("/emoji");
    await page.keyboard.press("Enter");
    await expect(page.locator(".bn-frimousse-emoji").first()).toBeAttached();
    await page.keyboard.press("Escape");
    await expect(editor.locator('[data-content-type="paragraph"]').first()).toHaveText("");
    await expect(page.locator(".bn-frimousse-emoji")).toHaveCount(0);
    await expect(editor).toBeFocused();

    await page.keyboard.type("/linked");
    await expect(menu(page).getByRole("option").first()).toContainText("Linked view");
    await page.keyboard.press("Enter");
    const picker = page.getByRole("dialog", { name: "Link a database" });
    await expect(picker).toBeVisible();
    await page.keyboard.type("Content");
    await expect(picker.getByRole("searchbox")).toHaveValue("Content");
    await page.keyboard.press("Escape");
    await expect(picker).toBeHidden();
    await page.keyboard.type("x");
    await expect(editor).toContainText("x");

    await page.keyboard.press("Enter");
    await page.keyboard.type("/table");
    await page.keyboard.press("Enter");
    await expect(editor.locator('[data-content-type="table"]')).toHaveCount(1);
    await expect(page.locator(".database-view-block")).toHaveCount(0);
    expect(warnings).toEqual([]);
  });

  test("inline database: title rename, Filter opens in place, New opens a peek", async ({ page, context }) => {
    test.setTimeout(60_000);
    const { accountIndex, slug } = await signIn(context, { email: uniqueEmail("db32b"), name: "DB32" });
    await openNewPage(page, `/u/${accountIndex}/w/${slug}`);
    const hostPath = new URL(page.url()).pathname;

    await page.keyboard.type("/database");
    await expect(menu(page).getByRole("option").first()).toContainText("Database – inline");
    await page.keyboard.press("Enter");
    const block = page.locator(".database-view-block");
    const title = block.getByRole("textbox", { name: "Database title" });
    await expect(title).toHaveAttribute("placeholder", "Untitled");

    await title.click();
    await page.keyboard.type("Tasks");
    const renamed = page.waitForResponse((res) => res.request().method() === "PATCH" && res.url().includes("/pages/") && res.ok());
    await page.keyboard.press("Enter");
    await renamed;
    await expect(title).toHaveValue("Tasks");
    // The view tab reads the view name only: no "Tasks: " prefix.
    await expect(block.getByRole("tab", { name: "Table", exact: true })).toHaveText("Table");
    await page.getByRole("button", { name: "Expand" }).click();
    await expect(page.getByRole("navigation", { name: "Sidebar" }).getByRole("link", { name: "Tasks" })).toBeVisible();

    const scrollBefore = await page.evaluate(() => window.scrollY);
    await block.getByRole("button", { name: "Filter" }).locator("svg").click();
    await expect(block.locator(".filter-bar")).toBeVisible();
    await expect(page.locator(".ProseMirror-selectednode")).toHaveCount(0);
    expect(Math.abs((await page.evaluate(() => window.scrollY)) - scrollBefore)).toBeLessThan(50);
    // A click on plain database chrome (not a button or input) must not select the block either.
    await block.locator(".view-bar").click({ position: { x: 300, y: 20 } });
    await expect(page.locator(".ProseMirror-selectednode")).toHaveCount(0);

    await block.getByRole("button", { name: "New", exact: true }).click();
    await expect(page).toHaveURL(/[?&]peek=/);
    expect(new URL(page.url()).pathname).toBe(hostPath);
    await expect(page.locator(".peek")).toBeVisible();
  });
});
