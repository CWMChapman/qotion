// View chrome: inline view tabs, inline search, tab strip, header spacing, no group chip.
import { type Locator, type Page, expect, test } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test.use({ viewport: { width: 1300, height: 850 } });

async function newPage(page: Page, base: string): Promise<void> {
  await page.goto(base);
  await page.getByRole("button", { name: "New page in General", exact: true }).click();
  await expect(page).toHaveURL(/\/p\/.+/);
  const editor = page.locator('.bn-editor[contenteditable="true"]');
  await expect(editor).toBeVisible({ timeout: 15_000 });
  await editor.click();
  await page.keyboard.type("/database");
}

async function fullPage(page: Page): Promise<void> {
  await page.getByRole("option", { name: /Full-page database/i }).first().click();
  await expect(page.getByRole("tab", { name: "Table" })).toBeVisible({ timeout: 30_000 });
}

/** Creates a view from the "+" under `scope` and waits for the server. */
async function addView(page: Page, scope: Page | Locator, type: "Board" | "Table"): Promise<void> {
  await scope.getByRole("button", { name: "Add view", exact: true }).click();
  const made = page.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/views") && r.ok());
  await page.getByRole("menuitem", { name: type, exact: true }).click();
  await made;
}

async function box(target: Locator) {
  await expect(target).toBeVisible();
  const found = await target.boundingBox();
  if (found === null) throw new Error("no box");
  return found;
}

test("CUJ-126 an inline database has view tabs, and the chosen one survives a reload", async ({ page, context }) => {
  test.setTimeout(120_000);
  const { accountIndex, slug } = await signIn(context, { email: uniqueEmail("cuj126a"), name: "View Chrome" });
  await newPage(page, `/u/${accountIndex}/w/${slug}`);
  await page.getByRole("option", { name: /Database – inline/ }).click();
  const block = page.locator(".database-view-block");
  await expect(block.getByRole("tab")).toHaveCount(1, { timeout: 30_000 });
  await addView(page, block, "Board");
  await expect(block.getByRole("tab")).toHaveCount(2);
  await expect(block.getByRole("tab", { name: "Board", selected: true })).toBeVisible();
  await expect(block.locator(".view-board")).toBeVisible();
  // The block's new view id is part of the page document: wait for it to be saved.
  await expect
    .poll(
      async () => {
        await page.reload();
        await expect(block.getByRole("tab")).toHaveCount(2, { timeout: 15_000 });
        return block.getByRole("tab", { selected: true }).innerText();
      },
      { timeout: 30_000 },
    )
    .toBe("Board");
});

test("CUJ-126 header spacing, active pill, search in place, and the N more menu", async ({ page, context }) => {
  test.setTimeout(180_000);
  const { accountIndex, slug } = await signIn(context, { email: uniqueEmail("cuj126b"), name: "View Chrome" });
  await newPage(page, `/u/${accountIndex}/w/${slug}`);
  await fullPage(page);

  const rowMade = page.waitForResponse((r) => r.request().method() === "POST" && /\/rows$/.test(r.url()) && r.ok());
  await page.locator("button.t-new").click();
  await rowMade;
  expect((await box(page.locator(".t-row.t-body").first())).y).toBeLessThanOrEqual(270);

  const active = page.getByRole("tab", { selected: true });
  expect(await active.evaluate((el) => getComputedStyle(el, "::after").content)).toBe("none");
  await expect(active).toHaveCSS("height", "28px");
  await expect(active).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");

  for (let i = 0; i < 5; i++) await addView(page, page, "Table");
  await expect(page.getByRole("tab", { selected: true })).toBeVisible();
  await page.setViewportSize({ width: 900, height: 850 });
  const tools = page.locator(".view-tools");
  const more = page.getByRole("button", { name: /\d+ more…/ });

  await expect(more).toBeVisible();
  const shownBefore = await page.getByRole("tab").count();
  await tools.getByRole("button", { name: "Search", exact: true }).click();
  const search = page.getByRole("textbox", { name: "Search this view" });
  await expect(search).toBeFocused();
  const input = page.locator(".search-box");
  await expect.poll(async () => (await box(input)).width).toBe(160);
  await expect.poll(() => page.getByRole("tab").count()).toBeLessThanOrEqual(shownBefore);
  await expect(more).toBeVisible();
  const searchBox = await box(input);
  const others = [...(await tools.getByRole("button").all()), more, page.getByRole("button", { name: "Add view", exact: true })];
  for (const button of others) {
    const b = await box(button);
    const apart = b.x + b.width <= searchBox.x + 0.5 || b.x >= searchBox.x + searchBox.width - 0.5;
    expect(apart, `${await button.getAttribute("aria-label")} overlaps the search box`).toBe(true);
  }
  await search.fill("zzz");
  await page.keyboard.press("Escape");
  await expect(search).toHaveValue("");
  const icon = tools.getByRole("button", { name: "Search", exact: true });
  await expect(icon).toHaveClass(/accent/);
  await page.keyboard.press("Escape");
  await expect(search).toHaveCount(0);
  await expect(icon).not.toHaveClass(/accent/);
  // Collapsed by leaving the field, a query keeps the icon accented.
  await icon.click();
  await search.fill("zzz");
  await page.getByRole("button", { name: "Add view", exact: true }).focus();
  await expect(search).toHaveCount(0);
  await expect(icon).toHaveClass(/accent/);
  await icon.click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(search).toHaveCount(0);

  await more.click();
  const menu = page.locator(".popover.view-more");
  await expect(menu.getByRole("button", { name: "Add view" })).toBeVisible();
  const count = await menu.getByRole("menuitem").count();
  const row = menu.locator(".view-more-row").last();
  await row.hover();
  await row.getByRole("button", { name: /^Actions for/ }).click();
  const copied = page.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/duplicate") && r.ok());
  await page.getByRole("menuitem", { name: "Duplicate view" }).click();
  await copied;
  await more.click();
  await expect(menu.getByRole("menuitem")).toHaveCount(count + 1);

  // Rename in the row, then delete from the same "…".
  await row.hover();
  await row.getByRole("button", { name: /^Actions for/ }).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await menu.getByRole("textbox", { name: "Rename view" }).fill("Renamed");
  await page.keyboard.press("Enter");
  const renamed = menu.locator(".view-more-row", { hasText: "Renamed" });
  await expect(renamed).toBeVisible();
  await renamed.hover();
  await renamed.getByRole("button", { name: "Actions for Renamed" }).click();
  await page.getByRole("menuitem", { name: "Delete view" }).click();
  await page.getByRole("button", { name: "Delete view", exact: true }).click();
  await more.click();
  await expect(menu.getByRole("menuitem")).toHaveCount(count);

  // A click outside the popover keeps the typed name.
  await row.hover();
  await row.getByRole("button", { name: /^Actions for/ }).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await menu.getByRole("textbox", { name: "Rename view" }).fill("Kept");
  await page.mouse.click(5, 400);
  await expect(menu).toHaveCount(0);
  await more.click();
  await expect(menu.locator(".view-more-row", { hasText: "Kept" })).toBeVisible();
});

test("CUJ-126 a grouped view shows no Group chip; View settings lists the property", async ({ page, context }) => {
  test.setTimeout(120_000);
  const { accountIndex, slug } = await signIn(context, { email: uniqueEmail("cuj126c"), name: "View Chrome" });
  await newPage(page, `/u/${accountIndex}/w/${slug}`);
  await fullPage(page);
  const added = page.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/properties") && r.ok());
  await page.locator(".t-head").getByRole("button", { name: "+ Property" }).click();
  await page.locator(".prop-editor__type-menu").getByRole("button", { name: "Status", exact: true }).click();
  await added;
  await page.keyboard.press("Escape");
  await addView(page, page, "Board");
  await expect(page.locator(".view-board")).toBeVisible();

  const tools = page.locator(".view-tools");
  await tools.getByRole("button", { name: "Filter" }).click();
  await page.keyboard.press("Escape");
  await expect(page.locator(".filter-bar")).toBeVisible();
  await expect(page.locator(".filter-bar").getByRole("button", { name: /^Group/ })).toHaveCount(0);
  await tools.getByRole("button", { name: "More", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: /Group.*Status/ })).toBeVisible();
});
