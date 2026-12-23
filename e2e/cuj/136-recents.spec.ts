import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test.use({ viewport: { width: 1300, height: 850 } });

const sidebar = (page: Page) => page.getByRole("navigation", { name: "Sidebar" });

async function createPage(page: Page, name: string): Promise<void> {
  const before = page.url();
  await sidebar(page).getByRole("button", { name: "New page", exact: true }).click();
  await expect.poll(() => page.url()).not.toBe(before);
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  const pageId = new URL(page.url()).pathname.split("/").at(-1) ?? "";
  const saved = page.waitForResponse(
    (res) => res.request().method() === "PATCH" && res.url().includes(`/pages/${pageId}`) && res.ok(),
  );
  await page.getByLabel("Page title").fill(name);
  await saved;
  await page.getByLabel("Page title").blur();
}

async function seedDatabase(page: Page, user: SignedIn): Promise<string> {
  const headers = {
    Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
    "X-TN-Account": String(user.accountIndex),
    "X-TN-User": user.userId,
  };
  const request = page.context().request;
  const tree = (await (await request.get(`/api/v1/workspaces/${user.workspaceId}/pages/tree`, { headers })).json()) as {
    teams: Array<{ id: string }>;
  };
  const res = await request.post(`/api/v1/workspaces/${user.workspaceId}/collections`, {
    headers: { ...headers, "X-TN-Mutation-Id": randomUUID() },
    data: { parent: { type: "team", teamId: tree.teams[0]?.id }, inline: false, title: "Recent base" },
  });
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { collection: { id: string } }).collection.id;
}

test.describe("CUJ-136 recently visited", () => {
  test("Home keeps the visited pages across a reload and names the tab", async ({ page }) => {
    const user = await signIn(page.context(), { email: uniqueEmail("cuj136"), name: "Recents Tester" });
    await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
    for (const name of ["Alpha", "Bravo", "Charlie"]) await createPage(page, name);
    await page.getByRole("link", { name: "Home" }).click();
    await page.reload();

    await expect(page.locator(".home-card-title")).toHaveText(["Charlie", "Bravo", "Alpha"]);
    await expect(page).toHaveTitle("Home");
    await page.locator(".home-card").filter({ hasText: "Bravo" }).click();
    await expect(page.getByLabel("Page title")).toHaveValue("Bravo");
  });

  test("Cmd+K Recent shows a row under its database and drops it once trashed", async ({ page }) => {
    const user = await signIn(page.context(), { email: uniqueEmail("cuj136row"), name: "Recents Tester" });
    const url = `/u/${user.accountIndex}/w/${user.slug}/p/${await seedDatabase(page, user)}`;
    await page.goto(url);
    const peek = page.getByRole("complementary", { name: "Row peek" });
    await page.getByRole("button", { name: "New", exact: true }).click();
    await expect(peek.getByLabel("Row title")).toBeFocused();
    await page.keyboard.type("Visited row");
    await page.keyboard.press("Enter");
    await peek.getByRole("button", { name: "Open in full page" }).click();
    await expect(page.locator(".page-body .bn-editor")).toBeVisible({ timeout: 15_000 });
    const rowId = new URL(page.url()).pathname.split("/").at(-1) ?? "";

    const palette = page.getByRole("dialog", { name: "Search" });
    const hit = palette.getByRole("option").filter({ hasText: "Visited row" });
    await page.keyboard.press("ControlOrMeta+k");
    await expect(hit).toContainText("Recent base");
    await page.keyboard.press("Escape");
    await expect(palette).toHaveCount(0);

    await page.goto(url);
    const row = page.locator(".t-row.t-body").filter({ hasText: "Visited row" });
    await row.hover();
    await row.locator(".open-btn").click();
    await peek.getByRole("button", { name: "Row actions" }).click();
    await page.getByRole("menuitem", { name: "Move to Trash" }).click();
    await expect(row).toHaveCount(0);
    // The row is listed until this check answers, so wait for it before asserting the row is gone.
    const checked = page.waitForResponse(
      async (res) =>
        res.request().method() === "GET" &&
        res.url().endsWith(`/pages/${rowId}`) &&
        res.status() === 200 &&
        ((await res.json()) as { page: { trashedAt: string | null } }).page.trashedAt !== null,
    );
    await page.keyboard.press("ControlOrMeta+k");
    await checked;
    await expect(hit).toHaveCount(0);
    await expect(palette.getByRole("option").filter({ hasText: "Recent base" })).toBeVisible();
  });
});
