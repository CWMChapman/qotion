import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

const sidebar = (page: Page) => page.getByRole("navigation", { name: "Sidebar" });
const row = (page: Page, pageId: string) => sidebar(page).locator(`[data-page-id="${pageId}"]`);
const toast = (page: Page, text: string) => page.getByRole("status").filter({ hasText: text });
const title = (page: Page) => page.getByLabel("Page title");

async function createPage(page: Page, name: string): Promise<string> {
  const before = page.url();
  await sidebar(page).getByRole("button", { name: "New page", exact: true }).click();
  await expect.poll(() => page.url()).not.toBe(before);
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  const pageId = new URL(page.url()).pathname.split("/").at(-1) ?? "";
  const saved = page.waitForResponse(
    (res) => res.request().method() === "PATCH" && res.url().includes(`/pages/${pageId}`) && res.ok(),
  );
  await title(page).fill(name);
  await saved;
  await expect(row(page, pageId)).toContainText(name);
  await title(page).blur();
  return pageId;
}

async function chooseFromRowMenu(page: Page, pageId: string, item: string): Promise<void> {
  await row(page, pageId).hover();
  await row(page, pageId).getByRole("button", { name: /^Actions for/ }).click();
  await page.getByRole("menuitem", { name: item }).click();
}

async function chooseFromPageMenu(page: Page, item: string): Promise<void> {
  await page.getByRole("button", { name: "Page actions" }).click();
  await page.getByRole("menuitem", { name: item }).click();
}

/** Leaves any editable target, so Cmd+Z belongs to the app. */
async function clickBackground(page: Page): Promise<void> {
  await page.getByRole("main").getByText(/^Edited /).click();
}

async function setup(page: Page): Promise<void> {
  const user = await signIn(page.context(), { email: uniqueEmail("cuj140"), name: "Undo Everywhere" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
}

test.describe("CUJ-140 undo, trash and duplicate from the page menu", () => {
  test.use({ viewport: { width: 1300, height: 850 } });

  test("Cmd+Z undoes the last trash wherever it came from", async ({ page }) => {
    await setup(page);
    const first = await createPage(page, "Alpha");
    const second = await createPage(page, "Beta");
    await chooseFromRowMenu(page, first, "Move to Trash");
    await expect(toast(page, "Moved “Alpha” to Trash")).toBeVisible();
    await chooseFromPageMenu(page, "Move to Trash");
    await expect(toast(page, "Moved “Beta” to Trash")).toBeVisible();
    await expect(row(page, second)).toHaveCount(0);

    await clickBackground(page);
    await page.keyboard.press("ControlOrMeta+z");
    await expect(row(page, second)).toBeVisible();
    await expect(row(page, first)).toHaveCount(0);
    await expect(title(page)).toHaveValue("Beta");
    await clickBackground(page);
    await page.keyboard.press("ControlOrMeta+z");
    await expect(row(page, first)).toBeVisible();
  });

  test("page-menu Move to, then Cmd+Z puts it back", async ({ page }) => {
    await setup(page);
    const parent = await createPage(page, "Parent");
    const child = await createPage(page, "Child");
    const moves: (string | null)[] = [];
    page.on("request", (req) => {
      if (req.url().endsWith(`/pages/${child}/move`)) moves.push(req.postData());
    });
    await chooseFromPageMenu(page, "Move to…");
    const moved = page.waitForResponse((res) => res.url().endsWith(`/pages/${child}/move`) && res.ok());
    await page.getByRole("dialog").getByText("Parent", { exact: true }).click();
    await moved;
    await expect(toast(page, "Moved to Parent")).toBeVisible();

    await clickBackground(page);
    const back = page.waitForResponse((res) => res.url().endsWith(`/pages/${child}/move`) && res.ok());
    await page.keyboard.press("ControlOrMeta+z");
    await back;
    expect(moves).toHaveLength(2);
    expect(moves[1]).toContain('"parentPageId":null');
    expect(moves[1]).not.toContain(parent);
    await expect(row(page, child)).toBeVisible();
  });

  test("offline page-menu trash says it needs a connection, and nothing is queued", async ({ page, context }) => {
    await setup(page);
    const pageId = await createPage(page, "Stays");
    await context.setOffline(true);
    await chooseFromPageMenu(page, "Move to Trash");
    await expect(toast(page, "You're offline — this needs a connection")).toBeVisible();
    await context.setOffline(false);
    await page.reload();
    await expect(row(page, pageId)).toBeVisible();
  });

  test("a slow Duplicate says so and leaves the user where they went", async ({ page }) => {
    await setup(page);
    const source = await createPage(page, "Source");
    const other = await createPage(page, "Other");
    await page.route("**/duplicate", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 3_000));
      await route.continue();
    });
    const copied = page.waitForResponse((res) => res.url().endsWith("/duplicate") && res.ok());
    await row(page, source).click();
    await expect(title(page)).toHaveValue("Source");
    await chooseFromRowMenu(page, source, "Duplicate");
    await expect(toast(page, "Duplicating…")).toBeVisible();
    await row(page, other).click();
    await expect(title(page)).toHaveValue("Other");
    const editor = page.locator('.bn-editor[contenteditable="true"]');
    await editor.click();
    await page.keyboard.type("still here");
    await copied;
    await expect(toast(page, "Duplicated “Source”")).toBeVisible();
    await expect(toast(page, "Duplicating…")).toHaveCount(0);
    expect(page.url()).toContain(`/p/${other}`);
    await expect(editor).toContainText("still here");
  });
});
