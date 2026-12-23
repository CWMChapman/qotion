import { type Page, expect, test } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

const rows = (page: Page) => page.locator(".t-row.t-body");
const titleInput = (page: Page) => page.getByRole("textbox", { name: "Title of new page" });
const scroller = (page: Page) => page.locator(".scroller");
const scrollTop = (page: Page) => scroller(page).evaluate((el) => el.scrollTop);
const focusedTag = (page: Page) => page.evaluate(() => document.activeElement?.tagName);

async function createDatabase(page: Page, kind: RegExp): Promise<void> {
  await page.getByRole("button", { name: "New page in General", exact: true }).click();
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  const editor = page.locator('.bn-editor[contenteditable="true"]');
  await expect(editor).toBeVisible({ timeout: 15_000 });
  await editor.click();
  await page.keyboard.type("/database");
  await page.getByRole("option", { name: kind }).first().click();
  await expect(page.locator("button.t-new")).toBeVisible({ timeout: 15_000 });
}

/** Resolves once no row write has been seen for a while. */
async function settled(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(500);
}

test.describe("CUJ-122 new row flow", () => {
  test.use({ viewport: { width: 1300, height: 800 } });
  test.setTimeout(120_000);

  test.beforeEach(async ({ page, context }) => {
    const user = await signIn(context, { email: uniqueEmail("cuj122"), name: "Row Flow Tester" });
    await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  });

  test("Enter goes on to the next row without losing keys or focus", async ({ page }) => {
    await createDatabase(page, /Database.*inline|Inline database/i);
    // An inline table starts with blank rows (cuj/212).
    await expect(rows(page)).toHaveCount(3);
    const typed = rows(page).filter({ hasText: /Alpha|Beta|Gamma/ });
    await page.locator("button.t-new").click();
    for (const name of ["Alpha", "Beta", "Gamma"]) {
      await page.keyboard.type(name);
      await page.keyboard.press("Enter");
      expect(await focusedTag(page)).not.toBe("BODY");
    }
    await expect(typed).toHaveText([/Alpha/, /Beta/, /Gamma/]);
    // The empty next row reads as pending and is not counted.
    await expect(page.locator(".t-pending.is-draft")).toHaveCSS("opacity", "0.55");
    await expect(page.locator(".t-count")).toContainText(/Count\s*6/);
    // Enter on the empty next row closes it and lands on the last title.
    await page.keyboard.press("Enter");
    expect(await focusedTag(page)).not.toBe("BODY");
    await settled(page);
    await page.reload();
    await expect(typed).toHaveText([/Alpha/, /Beta/, /Gamma/], { timeout: 20_000 });
  });

  test("a slow create shows the row at once and ignores a second click", async ({ page }) => {
    await createDatabase(page, /Full-page database/i);
    let posts = 0;
    await page.route(/\/rows(\?|$)/, async (route) => {
      if (route.request().method() === "POST") {
        posts += 1;
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
      await route.continue();
    });
    await page.locator("button.t-new").click();
    await expect(titleInput(page)).toBeFocused({ timeout: 200 });
    await expect(page.locator("button.t-new")).toHaveAttribute("aria-busy", "true");
    await page.locator("button.t-new").click();
    // The ignored click must leave the typing where it was.
    await expect(titleInput(page)).toBeFocused();
    await page.keyboard.type("Slow");
    await expect(rows(page)).toHaveCount(1);
    await expect(page.getByRole("textbox", { name: "Row title" })).toHaveValue("Slow");
    await page.keyboard.press("Escape");
    await expect(rows(page).locator(".t-title .editable")).toBeFocused();
    expect(posts).toBe(1);
    await settled(page);
    await page.reload();
    await expect(rows(page)).toHaveText([/Slow/], { timeout: 20_000 });
  });

  test("a card added under No Status stays there", async ({ page }) => {
    await createDatabase(page, /Full-page database/i);
    await page.locator("button.t-new").click();
    await page.keyboard.type("Old");
    await page.keyboard.press("Enter");
    await expect(rows(page)).toHaveCount(1);
    await page.keyboard.press("Escape");
    await settled(page);
    await page.getByRole("button", { name: "Add view" }).click();
    await page.getByRole("menuitem", { name: "Board" }).click();
    const none = page.locator('.b-col[data-group="__empty"]');
    // The row that was there before the Status property starts on its default.
    await expect(page.locator(".b-card", { hasText: "Old" })).toBeVisible();
    await expect(none.locator(".b-card")).toHaveCount(0);
    // The UI cannot clear a status, so the card without one is made by rewriting the create.
    await page.route(/\/rows$/, (route) => {
      const body = route.request().postData();
      return route.continue(body === null ? {} : { postData: body.replace(/("props":\{"[^"]+":)"[^"]+"/, "$1null") });
    });
    await page.locator(".b-col").first().getByRole("button", { name: "New page", exact: true }).click();
    await page.keyboard.type("Nil");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    await expect(none.locator(".b-card")).toHaveText([/Nil/]);
    await settled(page);
    await page.unroute(/\/rows$/);
    await none.getByRole("button", { name: "New page", exact: true }).click();
    await page.keyboard.type("Fresh");
    await page.keyboard.press("Enter");
    await settled(page);
    await page.reload();
    await expect(none.locator(".b-card")).toHaveText([/Nil/, /Fresh/], { timeout: 20_000 });
  });

  test("board header + and toolbar New put the row first, where the click was", async ({ page }) => {
    await createDatabase(page, /Full-page database/i);
    await expect(page.locator('[aria-label="New options"]')).toHaveCount(0);
    // Enough rows that the first one can be scrolled out of sight.
    await page.setViewportSize({ width: 1300, height: 450 });
    const names = ["Old", ...Array.from({ length: 11 }, (_, i) => `Filler ${i + 1}`)];
    await page.locator("button.t-new").click();
    for (const name of names) {
      await page.keyboard.type(name);
      await page.keyboard.press("Enter");
    }
    await expect(rows(page)).toHaveCount(names.length);
    await page.keyboard.press("Escape");
    await settled(page);

    await page.locator(".view-tools").getByRole("button", { name: "New", exact: true }).click();
    const peek = page.getByRole("complementary", { name: "Row peek" });
    await expect(peek.getByLabel("Row title")).toBeFocused();
    await expect(rows(page)).toHaveCount(names.length + 1);
    await scroller(page).evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await expect(rows(page).first()).not.toBeInViewport();
    await peek.getByRole("button", { name: "Close peek" }).click();
    await expect(peek).toHaveCount(0);
    await expect(rows(page).first()).toBeInViewport();
    await settled(page);
    await page.reload();
    await expect(rows(page).nth(1)).toContainText("Old", { timeout: 20_000 });
    await expect(rows(page).nth(0)).not.toContainText("Old");

    // With a select property already there, the new board groups by it instead of making a Status one.
    await page.locator(".t-head .prop-editor__add-btn").click();
    await page.getByRole("list", { name: "Property types" }).getByRole("button", { name: "Select", exact: true }).click();
    await expect(page.locator(".t-head").getByText("Select", { exact: true })).toBeVisible();
    await settled(page);
    await page.getByRole("button", { name: "Add view" }).click();
    await page.getByRole("menuitem", { name: "Board" }).click();
    const column = page.locator(".b-col").first();
    await expect(column.locator(".b-card")).toHaveCount(names.length + 1);
    // Scrolled a little down (the header stays in sight), so a jump either way would show.
    await scroller(page).evaluate((el) => el.scrollTo(0, 60));
    await column.locator(".b-head").hover();
    const scrolled = await scrollTop(page);
    expect(scrolled).toBeGreaterThan(0);
    await column.getByRole("button", { name: "New page in group" }).click();
    await expect(page.getByRole("textbox", { name: "Row title" })).toBeFocused();
    await page.keyboard.type("Top");
    await page.keyboard.press("Enter");
    await expect(column.locator(".b-card").first()).toContainText("Top");
    expect(await scrollTop(page)).toBe(scrolled);
  });
});
