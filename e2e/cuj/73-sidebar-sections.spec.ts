// Sidebar sections and tree data: icons, indent, collapse, team rows.
import { expect, test } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test.use({ viewport: { width: 1300, height: 850 } });

const headers = (user: SignedIn): Record<string, string> => ({
  Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
  "X-TN-Account": String(user.accountIndex),
  "X-TN-User": user.userId,
});

async function setup(page: Page, context: BrowserContext): Promise<{ user: SignedIn; teamId: string; home: string }> {
  const user = await signIn(context, { email: uniqueEmail("cuj73"), name: "Sidebar Sections" });
  const res = await context.request.get(`/api/v1/workspaces/${user.workspaceId}`, { headers: headers(user) });
  const body = (await res.json()) as { teams: Array<{ id: string; name: string }> };
  const teamId = body.teams.find((team) => team.name === "General")?.id ?? "";
  const home = `/u/${user.accountIndex}/w/${user.slug}`;
  await page.goto(home);
  return { user, teamId, home };
}

const sidebarOf = (page: Page) => page.getByRole("navigation", { name: "Sidebar" });

test.describe("CUJ-73 sidebar sections", () => {
  test("a duplicated page keeps its icon, and root pages line up with favorites", async ({ page, context }) => {
    const { user, teamId } = await setup(page, context);
    const sidebar = sidebarOf(page);
    const privateSection = sidebar.getByTestId("private-section");
    await privateSection.locator(".sb-team").hover();
    await privateSection.getByRole("button", { name: "New page in Private" }).click();
    await expect(page).toHaveURL(/\/p\/.+/);
    const pageId = new URL(page.url()).pathname.split("/p/")[1] ?? "";
    const res = await context.request.patch(`/api/v1/workspaces/${user.workspaceId}/pages/${pageId}`, {
      headers: headers(user),
      data: { icon: "🚀" },
    });
    expect(res.ok()).toBe(true);
    expect(teamId).not.toBe("");
    const row = sidebar.locator(`.sb-row[data-page-id="${pageId}"]`);
    await expect(row.locator(".sb-emoji")).toHaveText("🚀");

    await row.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Add to Favorites" }).click();
    const favorite = sidebar.getByRole("region", { name: "Favorites" }).locator(".sb-emoji").first();
    await expect(favorite).toBeVisible();
    const favoriteBox = await favorite.boundingBox();
    const rootBox = await row.locator(".sb-emoji").boundingBox();
    expect(Math.abs((favoriteBox?.x ?? 0) - (rootBox?.x ?? 99))).toBeLessThanOrEqual(4);

    await page.getByRole("button", { name: "Page actions" }).click();
    await page.getByRole("menuitem", { name: "Duplicate" }).click();
    const copy = privateSection.locator(".sb-row").filter({ hasText: "(copy)" });
    await expect(copy.locator(".sb-emoji")).toHaveText("🚀");
  });

  test("collapsed sections stay collapsed, and team rows take right-click, drag and emoji names", async ({ page, context }) => {
    const { user, home } = await setup(page, context);
    const sidebar = sidebarOf(page);
    const general = sidebar.locator(".sb-team").filter({ hasText: "General" });

    await general.click({ button: "right" });
    await expect(page.getByRole("menuitem", { name: "Rename teamspace" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Teamspace settings" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Leave teamspace" })).toBeVisible();
    await page.keyboard.press("Escape");

    const created = await context.request.post(`/api/v1/workspaces/${user.workspaceId}/teams`, {
      headers: headers(user),
      data: { name: "🚀 Rocket", visibility: "open" },
    });
    expect(created.ok()).toBe(true);
    await page.reload();
    await expect(sidebar.locator(".sb-team").filter({ hasText: "Rocket" }).locator(".team-icon")).toHaveText("🚀");

    // A real drag held over the team header, without dropping.
    await sidebar.getByRole("button", { name: "New page in General" }).click();
    await expect(page).toHaveURL(/\/p\/.+/);
    const row = sidebar.locator(".sb-row").first();
    await row.hover();
    await page.mouse.down();
    await general.hover();
    await general.hover();
    await expect(general).toHaveClass(/sb-team--drop/);
    await page.mouse.up();
    await expect(general).not.toHaveClass(/sb-team--drop/);

    await page.goto(home);
    const homeLink = sidebar.getByRole("link", { name: "Home" });
    await expect(homeLink).toHaveClass(/active/);
    await sidebar.getByRole("button", { name: /^Inbox/ }).click();
    await expect(homeLink).not.toHaveClass(/active/);
    await expect(sidebar.getByRole("button", { name: /^Inbox/ })).toHaveClass(/active/);

    await page.reload();
    await sidebar.getByRole("button", { name: "Collapse General" }).click();
    await sidebar.getByRole("button", { name: "Collapse Private" }).click();
    await page.reload();
    await expect(sidebar.getByRole("button", { name: "Expand General" })).toHaveAttribute("aria-expanded", "false");
    await expect(sidebar.getByRole("button", { name: "Expand Private" })).toHaveAttribute("aria-expanded", "false");
  });

  test("a new full-page database gets the table icon without a reload", async ({ page, context }) => {
    await setup(page, context);
    const sidebar = sidebarOf(page);
    await sidebar.getByRole("button", { name: "New page in General" }).click();
    await expect(page).toHaveURL(/\/p\/.+/);
    const hostId = new URL(page.url()).pathname.split("/p/")[1] ?? "";
    await page.locator('.bn-editor[contenteditable="true"]').click();
    await page.keyboard.type("/database", { delay: 80 });
    await page.locator(".bn-suggestion-menu").getByRole("option").filter({ hasText: /full page/i }).click();
    await expect(page).not.toHaveURL(new RegExp(hostId));
    const databaseId = new URL(page.url()).pathname.split("/p/")[1] ?? "";
    const row = sidebar.locator(`.sb-row[data-page-id="${databaseId}"]`);
    await expect(row.locator('.sb-emoji path[d="M3 8h14M3 12h14M8 8v8"]')).toHaveCount(1);
  });
});
