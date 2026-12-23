// Slash menu: opens only at a word start, never swallows Enter, Notion-sized rows.
import { type Page, expect, test } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test.use({ viewport: { width: 1300, height: 850 } });

const menu = (page: Page) => page.locator(".bn-suggestion-menu");
const body = (page: Page) => page.locator('.bn-editor[contenteditable="true"]');
const paragraphs = (page: Page) => body(page).locator('[data-content-type="paragraph"]');

async function openNewPage(page: Page, base: string): Promise<void> {
  await page.goto(base);
  await page.getByRole("button", { name: "New page in General" }).click();
  await expect(page).toHaveURL(/\/p\/.+/);
  // The new page puts the caret in its title once loaded; clicking the body before that races it.
  await expect(page.getByLabel("Page title")).toBeFocused();
  await body(page).click();
}

test.describe("slash menu", () => {
  test.beforeEach(async ({ page, context }) => {
    const { accountIndex, slug } = await signIn(context, { email: uniqueEmail("slash132"), name: "Slash" });
    await openNewPage(page, `/u/${accountIndex}/w/${slug}`);
  });

  test("a slash inside text and an empty menu leave Enter to the editor", async ({ page }) => {
    test.setTimeout(60_000);
    const lines = ["mix 1/2", "either/or", "km/h", "n/a", "I/O", "open 9/1", "https://example.com/y", "see /tmp"];
    for (const line of lines) {
      await page.keyboard.type(line, { delay: 60 });
      await page.keyboard.press("Enter");
    }
    await page.keyboard.type("NEXT");
    await expect(paragraphs(page)).toHaveText([...lines, "NEXT"]);

    await page.keyboard.press("Enter");
    await page.keyboard.type("/xyzq", { delay: 60 });
    await page.keyboard.type(" ");
    await expect(menu(page)).toBeHidden();
  });

  test("compact rows, Text in the toolbar, Link to page", async ({ page }) => {
    test.setTimeout(60_000);
    // A second page to link to: the picker leaves the open one out.
    await page.getByLabel("Page title").fill("Target");
    await page.getByLabel("Page title").press("Enter");
    const first = page.url();
    await page.getByRole("button", { name: "New page in General" }).click();
    await expect(page).not.toHaveURL(first);
    await body(page).click();
    await page.keyboard.type("word");
    await body(page).getByText("word").dblclick();
    // The block type select is the toolbar's first button.
    const blockType = page.locator(".bn-formatting-toolbar").getByRole("button").first();
    await expect(blockType).toHaveText(/^Text$/);
    await expect(blockType).not.toContainText("Paragraph");
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");

    await page.keyboard.type("/");
    const options = menu(page).getByRole("option");
    await expect(options.first()).toContainText("Text");
    const box = await menu(page).boundingBox();
    expect(box?.height).toBeLessThanOrEqual(360);
    expect(box?.width).toBeLessThanOrEqual(300);
    const sizes = await menu(page).evaluate((el) => {
      const view = el.getBoundingClientRect();
      const rows = [...el.querySelectorAll('[role="option"]')].map((row) => row.getBoundingClientRect());
      return {
        tallest: Math.max(...rows.map((row) => row.height)),
        visible: rows.filter((row) => row.top >= view.top && row.bottom <= view.bottom).length,
      };
    });
    expect(sizes.tallest).toBeLessThanOrEqual(30);
    expect(sizes.visible).toBeGreaterThanOrEqual(11);

    await page.keyboard.type("link", { delay: 60 });
    await expect(options.first()).toContainText("Link to page");
    await page.keyboard.press("Enter");
    await page.getByRole("option", { name: "Target" }).click();
    await expect(body(page).locator(".page-mention")).toHaveText("Target");
  });

  test("/database inline replaces the empty line and focuses the title", async ({ page }) => {
    test.setTimeout(60_000);
    await page.keyboard.type("/database inline", { delay: 60 });
    await expect(menu(page).getByRole("option").first()).toContainText("Database – inline");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("textbox", { name: "Database title" })).toBeFocused();
    await expect(body(page).locator("[data-content-type]").first()).toHaveAttribute("data-content-type", "databaseView");
  });
});
