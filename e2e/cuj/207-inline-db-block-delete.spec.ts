// An inline database deleted by its block goes to Trash (undo brings both back); duplicating its block copies it.
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test.use({ viewport: { width: 1300, height: 850 } });
test.setTimeout(120_000);

const body = (page: Page) => page.locator(".page-body .bn-editor").first();
const block = (page: Page) => page.locator(".database-view-block");

/** Opens Trash again until it reads as expected: the server trashes the database a few seconds after the delete. */
async function expectTrash(trash: Page, text: string): Promise<void> {
  await expect
    .poll(
      async () => {
        await trash.reload();
        await expect(trash.locator(".trash-panel")).not.toContainText("Loading trash…");
        return trash.locator(".trash-panel").innerText();
      },
      { timeout: 30_000, intervals: [1_000, 2_000] },
    )
    .toContain(text);
}

// One worker per file: the account of the test that is running.
let user: SignedIn;

/** A new page with "keep", then an inline database named `name`. */
async function pageWithDatabase(page: Page, context: BrowserContext, name: string): Promise<string> {
  user = await signIn(context, { email: uniqueEmail("cuj207"), name: "Delete Tester" });
  const home = `/u/${user.accountIndex}/w/${user.slug}`;
  await page.goto(home);
  await page.getByRole("button", { name: "New page", exact: true }).first().click();
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  await expect(body(page)).toHaveAttribute("contenteditable", "true", { timeout: 20_000 });
  await body(page).locator(".bn-inline-content").first().click();
  await page.keyboard.type("keep");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/database");
  await page.getByRole("option", { name: /Database – inline/ }).click();
  const title = block(page).getByRole("textbox", { name: "Database title" });
  await title.fill(name);
  const renamed = page.waitForResponse((res) => res.request().method() === "PATCH" && res.url().includes("/pages/") && res.ok());
  await title.press("Enter");
  await renamed;
  return home;
}

const openBlockMenu = async (page: Page): Promise<void> => {
  await block(page).first().hover();
  await page.locator(".bn-side-menu button[aria-label*='Open block menu'], .bn-side-menu [data-test='dragHandle']").first().click();
};

test("duplicating an inline database block copies the database; undo trashes the copy", async ({ page, context }) => {
  const home = await pageWithDatabase(page, context, "Original base");
  const titles = block(page).getByRole("textbox", { name: "Database title" });
  await openBlockMenu(page);
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  await expect(block(page)).toHaveCount(2, { timeout: 20_000 });
  await expect(titles.nth(1)).toHaveValue("Original base (copy)");

  // Two databases, not two views of one: renaming the copy leaves the original alone.
  await titles.nth(1).fill("Second base");
  const renamed = page.waitForResponse((res) => res.request().method() === "PATCH" && res.url().includes("/pages/") && res.ok());
  await titles.nth(1).press("Enter");
  await renamed;
  await expect(titles.first()).toHaveValue("Original base");

  // It survives the unclaimed sweep and a reload.
  await page.reload();
  await expect(titles.nth(1)).toHaveValue("Second base", { timeout: 20_000 });
  const trash = await context.newPage();
  await trash.goto(`${home}/trash`);
  await expectTrash(trash, "Trash is empty.");

  await page.bringToFront();
  await openBlockMenu(page);
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  await expect(block(page)).toHaveCount(3, { timeout: 20_000 });
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(block(page)).toHaveCount(2);
  await expectTrash(trash, "Original base (copy)");

  // Undo on the toast after the copy is already gone does nothing, rather than throw.
  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));
  await openBlockMenu(page);
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  await expect(block(page)).toHaveCount(3, { timeout: 20_000 });
  await body(page).getByText("keep").click();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(block(page)).toHaveCount(2);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toHaveCount(0);
  await expect(block(page)).toHaveCount(2);
  expect(errors).toEqual([]);
});

test("an inline database whose block is selected and deleted from the keyboard goes to Trash", async ({ page, context }) => {
  const home = await pageWithDatabase(page, context, "Keyboard base");
  await openBlockMenu(page);
  await page.keyboard.press("Escape");
  await expect(page.locator(".bn-drag-handle-menu")).toHaveCount(0);
  await body(page).getByText("keep").click();
  await page.keyboard.press("End");
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Backspace");
  await expect(block(page)).toHaveCount(0);
  const trash = await context.newPage();
  await trash.goto(`${home}/trash`);
  await expectTrash(trash, "Keyboard base");
});

test("an inline database deleted from the mobile block sheet goes to Trash", async ({ page, context }) => {
  const home = await pageWithDatabase(page, context, "Phone base");
  await page.setViewportSize({ width: 390, height: 800 });
  await body(page).getByText("keep").click();
  await page.keyboard.press("End");
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Shift+ArrowDown");
  await page.locator(".mobile-editor-bar").getByRole("button", { name: "Block actions" }).click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await expect(block(page)).toHaveCount(0);
  const trash = await context.newPage();
  await trash.goto(`${home}/trash`);
  await expectTrash(trash, "Phone base");
});

test("an inline database deleted from its block menu goes to Trash, and undo, redo and restore work", async ({ page, context }) => {
  const home = await pageWithDatabase(page, context, "Doomed base");
  const title = block(page).getByRole("textbox", { name: "Database title" });

  const trash = await context.newPage();
  await trash.goto(`${home}/trash`);
  await expectTrash(trash, "Trash is empty.");

  await page.bringToFront();
  await block(page).hover();
  await page.locator(".bn-side-menu button[aria-label*='Open block menu'], .bn-side-menu [data-test='dragHandle']").first().click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(block(page)).toHaveCount(0);
  await expectTrash(trash, "Doomed base");

  // Undo: the block comes back with its database, which leaves Trash.
  await page.bringToFront();
  await body(page).getByText("keep").click();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(title).toHaveValue("Doomed base", { timeout: 20_000 });
  await expectTrash(trash, "Trash is empty.");
  await page.bringToFront();
  await expect(block(page).getByRole("tab", { name: "Table" })).toBeVisible();

  // Redo, then leave the page: it is in Trash, and Restore brings the database back.
  await body(page).getByText("keep").click();
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(block(page)).toHaveCount(0);
  await page.goto(`${home}/trash`);
  await expectTrash(page, "Doomed base");
  await page.getByRole("button", { name: "Restore Doomed base" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Restored “Doomed base”" })).toBeVisible();
  await expectTrash(trash, "Trash is empty.");
});

test("restoring an inline database from Trash puts its block back where it was", async ({ page, context }) => {
  const home = await pageWithDatabase(page, context, "Return base");
  const hostUrl = page.url();
  await body(page).locator(".bn-block-content[data-content-type='paragraph']").last().click();
  await page.keyboard.type("zebraafter");
  // The server notes the block's place when it indexes the body: wait until search finds the new text.
  await expect
    .poll(
      async () => {
        const res = await context.request.get(`/api/v1/workspaces/${user.workspaceId}/search?q=zebraafter`, {
          headers: { "X-TN-Account": String(user.accountIndex), "X-TN-User": user.userId },
        });
        return res.text();
      },
      { timeout: 30_000, intervals: [1_000, 2_000] },
    )
    .toContain(page.url().split("/p/")[1]);
  await openBlockMenu(page);
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(block(page)).toHaveCount(0);
  const trash = await context.newPage();
  await trash.goto(`${home}/trash`);
  await expectTrash(trash, "Return base");

  await trash.getByRole("button", { name: "Restore Return base" }).click();
  await expect(trash.getByRole("status").filter({ hasText: "Restored “Return base”" })).toBeVisible();
  await page.goto(hostUrl);
  await expect(block(page)).toHaveCount(1, { timeout: 20_000 });
  await expect(block(page).getByRole("textbox", { name: "Database title" })).toHaveValue("Return base");
  // Between "keep" and "after", once.
  await expect(body(page)).toHaveText(/keep[\s\S]*Table[\s\S]*zebraafter/);
  await page.reload();
  await expect(block(page)).toHaveCount(1, { timeout: 20_000 });
  await expectTrash(trash, "Trash is empty.");
});
