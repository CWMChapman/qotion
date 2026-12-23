import { type BrowserContext, type Page, expect, test } from "@playwright/test";
import { type SignedIn, signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

async function openHome(page: Page, context: BrowserContext, tag: string): Promise<SignedIn> {
  const user = await signIn(context, { email: uniqueEmail(tag), name: "Row Lifecycle Tester" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  await expect(page.locator(".sidebar")).toBeVisible();
  return user;
}

async function createDatabase(page: Page): Promise<void> {
  await page.getByRole("button", { name: "New page in General", exact: true }).click();
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  const editor = page.locator('.bn-editor[contenteditable="true"]');
  await expect(editor).toBeVisible({ timeout: 15_000 });
  await editor.click();
  await page.keyboard.type("/database");
  await page.getByRole("option", { name: /Full-page database/i }).first().click();
  await expect(page.getByRole("tab", { name: "Table" })).toBeVisible();
}

async function newRow(page: Page, title: string): Promise<void> {
  await page.locator("button.t-new").click();
  const input = page.getByRole("textbox", { name: "Row title" });
  await expect(input).toBeFocused({ timeout: 30_000 });
  await page.keyboard.type(title);
  await page.keyboard.press("Enter");
  await expect(input).toHaveCount(0);
}

test.describe("CUJ-53 database row lifecycle", () => {
  test.use({ viewport: { width: 1300, height: 850 } });
  test.setTimeout(300_000);

  test("a row made under a search stays visible and leaves no blank row", async ({ page, context }) => {
    const user = await openHome(page, context, "cuj53-search");
    const res = await page.request.post("/api/test/import", {
      headers: { Origin: new URL(page.url()).origin, "X-TN-Account": String(user.accountIndex), "X-TN-User": user.userId },
      data: { workspaceSlug: user.slug },
    });
    expect(res.status()).toBe(200);
    await page.reload();
    await page.locator(".sidebar").getByRole("link", { name: "Event Planner" }).first().click();
    const rows = page.locator(".t-row.t-body");
    await expect(rows.first()).toBeVisible({ timeout: 15_000 });
    const blank = page.locator(".t-row.t-body .t-title .placeholder");
    const blanksBefore = await blank.count();

    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page.getByRole("textbox", { name: "Search this view" }).fill("Compost");
    await newRow(page, "my brand new post");
    const made = rows.filter({ hasText: "my brand new post" });
    await expect(made).toBeVisible();

    await page.reload();
    await expect(made).toHaveCount(1);
    await expect(blank).toHaveCount(blanksBefore);
  });

  test("a trashed row page lists its properties read-only and Restore makes them editable", async ({ page, context }) => {
    await openHome(page, context, "cuj53-trash");
    await createDatabase(page);
    await page.getByRole("button", { name: "+ Property" }).click();
    await page.locator(".prop-editor__type-menu").getByRole("button", { name: "Text", exact: true }).click();
    await newRow(page, "Row A");
    await page.locator(".t-row.t-body").first().click({ button: "right" });
    await page.getByRole("menuitem", { name: "Open", exact: true }).click();
    const value = page.locator(".row-prop-value .editable").first();
    await expect(value).toHaveAttribute("role", "button");

    await page.getByRole("button", { name: "Page actions" }).click();
    await page.getByRole("menuitem", { name: "Move to Trash" }).click();
    const banner = page.getByRole("region", { name: "Trashed page notice" });
    await expect(banner).toBeAttached({ timeout: 30_000 });
    await expect(page.locator(".row-prop")).toHaveCount(1);
    await expect(value).toHaveClass(/readonly/);
    await expect(page.getByRole("button", { name: "+ Add a property" })).toHaveCount(0);

    // A reload of the already trashed page reads the row again; its property names open no schema menu.
    await page.reload();
    await expect(banner).toBeAttached({ timeout: 30_000 });
    await expect(page.locator(".row-prop")).toHaveCount(1, { timeout: 15_000 });
    await expect(value).toHaveClass(/readonly/);
    await expect(page.locator(".row-prop-btn")).toHaveCount(0);

    await banner.getByRole("button", { name: "Restore page" }).click();
    await expect(value).toHaveAttribute("role", "button", { timeout: 2000 });
    await value.click();
    await expect(page.locator(".popover")).toBeVisible();
  });

  test("a new board shows title-only cards", async ({ page, context }) => {
    await openHome(page, context, "cuj53-board");
    await createDatabase(page);
    await page.getByRole("button", { name: "+ Property" }).click();
    await page.locator(".prop-editor__type-menu").getByRole("button", { name: "Select", exact: true }).click();
    await newRow(page, "Card A");
    await page.getByRole("button", { name: "Add view" }).click();
    await page.getByRole("menuitem", { name: "Board" }).click();
    const card = page.locator(".b-card", { hasText: "Card A" });
    await expect(card).toBeVisible({ timeout: 30_000 });
    expect((await card.boundingBox())?.height ?? 999).toBeLessThan(60);
  });
});
