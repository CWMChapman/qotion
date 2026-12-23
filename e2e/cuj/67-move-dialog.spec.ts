import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { APIRequestContext, Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test.use({ viewport: { width: 1300, height: 850 } });

const sidebar = (page: Page) => page.getByRole("navigation", { name: "Sidebar" });
const actions = (page: Page) => page.getByRole("button", { name: "Page actions", exact: true });
const dialog = (page: Page) => page.getByRole("dialog", { name: "Move page to" });
const status = (page: Page, text: string) => page.getByRole("status").filter({ hasText: text });

async function setup(page: Page): Promise<SignedIn> {
  const user = await signIn(page.context(), { email: uniqueEmail("cuj67"), name: "Mover" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  return user;
}

async function createPage(page: Page, title: string, button = "New page"): Promise<string> {
  const before = page.url();
  await sidebar(page).getByRole("button", { name: button, exact: true }).click();
  await expect.poll(() => page.url()).not.toBe(before);
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  const pageId = new URL(page.url()).pathname.split("/").at(-1) ?? "";
  const saved = page.waitForResponse(
    (res) => res.request().method() === "PATCH" && res.url().includes(`/pages/${pageId}`) && res.ok(),
  );
  await page.getByLabel("Page title").fill(title);
  await saved;
  await page.getByLabel("Page title").blur();
  return pageId;
}

function headers(user: SignedIn): Record<string, string> {
  return {
    Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
    "X-TN-Account": String(user.accountIndex),
    "X-TN-User": user.userId,
    "X-TN-Mutation-Id": randomUUID(),
  };
}

/** A database with one row, made over the API; returns the row's page id. */
async function seedRow(request: APIRequestContext, user: SignedIn): Promise<string> {
  const base = `/api/v1/workspaces/${user.workspaceId}`;
  const tree = (await (await request.get(`${base}/pages/tree`, { headers: headers(user) })).json()) as {
    teams: Array<{ id: string }>;
  };
  const created = await request.post(`${base}/collections`, {
    headers: headers(user),
    data: { parent: { type: "team", teamId: tree.teams[0]?.id }, inline: false, title: "Tasks" },
  });
  expect(created.ok()).toBe(true);
  const { collection } = (await created.json()) as { collection: { id: string } };
  const row = await request.post(`${base}/collections/${collection.id}/rows`, { headers: headers(user), data: { props: {} } });
  expect(row.ok()).toBe(true);
  const body = (await row.json()) as { row: { id: string } };
  return body.row.id;
}

test.describe("CUJ-67 move dialog", () => {
  test("moves with the keyboard, after the last child, and keeps Tab and Escape inside", async ({ page }) => {
    await setup(page);
    await createPage(page, "Existing child", "New page in General");
    const moverId = await createPage(page, "Mover");

    await actions(page).click();
    await page.getByRole("menuitem", { name: "Move to…" }).click();
    await expect(dialog(page).getByRole("option").first()).toHaveAttribute("aria-selected", "true");
    for (let i = 0; i < 10; i += 1) await page.keyboard.press("Tab");
    await expect(page.locator(".move-dialog :focus")).toHaveCount(1);
    await page.keyboard.press("ArrowDown");
    await expect(dialog(page).getByRole("option").nth(1)).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
    await expect(actions(page)).toBeFocused();

    // The shortcut follows the browser's user agent, not the machine running the test.
    const mod = (await page.evaluate(() => navigator.userAgent.includes("Mac"))) ? "Meta" : "Control";
    await page.keyboard.press(`${mod}+Shift+P`);
    await dialog(page).getByLabel("Search destination").fill("General");
    await expect(dialog(page).getByRole("option", { name: "General" })).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expect(status(page, "Moved to General")).toBeVisible();
    const siblings = sidebar(page).locator("[data-page-id]").filter({ hasText: /Existing child|Mover/ });
    await expect(siblings.last()).toHaveAttribute("data-page-id", moverId);
  });

  test("drops a page trashed in another tab, and Restore page leaves one toast", async ({ page, context }) => {
    await setup(page);
    const targetId = await createPage(page, "Tgt");
    await createPage(page, "Doc");

    await actions(page).click();
    await page.getByRole("menuitem", { name: "Move to…" }).click();
    const option = dialog(page).getByRole("option", { name: "Tgt" });
    await expect(option).toBeVisible();
    const other = await context.newPage();
    await other.goto(page.url());
    const row = sidebar(other).locator(`[data-page-id="${targetId}"]`);
    await row.hover();
    await row.getByRole("button", { name: /^Actions for/ }).click();
    await other.getByRole("menuitem", { name: "Move to Trash" }).click();
    await expect(option).toHaveCount(0);
    await other.close();
    await page.keyboard.press("Escape");

    await actions(page).click();
    await page.getByRole("menuitem", { name: "Move to Trash" }).click();
    await expect(status(page, "to Trash")).toBeVisible();
    await page.getByRole("button", { name: "Restore page" }).click();
    await expect(status(page, "Page restored")).toBeVisible();
    await expect(status(page, "to Trash")).toHaveCount(0);
  });

  test("offers neither picker an inline database, and the server refuses it", async ({ page, context }) => {
    const user = await setup(page);
    const hostId = await createPage(page, "Host inline", "New page in General");
    const base = `/api/v1/workspaces/${user.workspaceId}`;
    const created = await context.request.post(`${base}/collections`, {
      headers: headers(user),
      data: { parent: { type: "page", pageId: hostId }, inline: true, title: "InlineTasksDB" },
    });
    expect(created.ok(), await created.text()).toBe(true);
    const databaseId = ((await created.json()) as { collection: { id: string } }).collection.id;
    const moverId = await createPage(page, "Mover", "New page in General");
    await page.reload();
    await expect(sidebar(page).locator(`[data-page-id="${moverId}"]`)).toBeVisible();

    await actions(page).click();
    await page.getByRole("menuitem", { name: "Move to…" }).click();
    await expect(dialog(page).getByRole("option", { name: "Host inline" })).toBeVisible();
    await expect(dialog(page).getByRole("option", { name: "InlineTasksDB" })).toHaveCount(0);
    await page.keyboard.press("Escape");

    const row = sidebar(page).locator(`[data-page-id="${moverId}"]`);
    await row.hover();
    await row.getByRole("button", { name: /^Actions for/ }).click();
    await page.getByRole("menuitem", { name: "Move to…" }).click();
    const picker = page.getByRole("menu", { name: "Move to" });
    await expect(picker.getByRole("menuitem", { name: "Host inline" })).toBeVisible();
    await expect(picker.getByRole("menuitem", { name: "InlineTasksDB" })).toHaveCount(0);

    const tree = (await (await context.request.get(`${base}/pages/tree`, { headers: headers(user) })).json()) as { teams: Array<{ id: string }> };
    const moved = await context.request.post(`${base}/pages/${moverId}/move`, {
      headers: headers(user),
      data: { teamId: tree.teams[0]?.id, parentPageId: databaseId, afterId: null },
    });
    expect(moved.status()).toBeGreaterThanOrEqual(400);
    expect(await moved.text()).toContain("INVALID_PARENT");
  });

  test("offers no Move to… on a database row", async ({ page, context }) => {
    const user = await setup(page);
    const rowId = await seedRow(context.request, user);
    await page.goto(`/u/${user.accountIndex}/w/${user.slug}/p/${rowId}`);
    await actions(page).click();
    await expect(page.getByRole("menuitem", { name: "Duplicate" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Move to…" })).toHaveCount(0);
  });
});
