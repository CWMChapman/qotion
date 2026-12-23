import { expect, test } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

interface Seeded extends SignedIn {
  teamId: string;
}

const headers = (user: SignedIn): Record<string, string> => ({
  Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
  "X-TN-Account": String(user.accountIndex),
  "X-TN-User": user.userId,
});

async function setup(page: Page, context: BrowserContext): Promise<Seeded> {
  await page.setViewportSize({ width: 1300, height: 850 });
  const user = await signIn(context, { email: uniqueEmail("cuj26"), name: "Sidebar Polish" });
  const res = await context.request.get(`/api/v1/workspaces/${user.workspaceId}`, { headers: headers(user) });
  const body = (await res.json()) as { teams: Array<{ id: string }> };
  return { ...user, teamId: body.teams[0]?.id ?? "" };
}

async function addPage(context: BrowserContext, user: Seeded, input: { title: string; parentPageId?: string }): Promise<string> {
  const res = await context.request.post(`/api/v1/workspaces/${user.workspaceId}/pages`, {
    headers: headers(user),
    data: { teamId: user.teamId, parentPageId: null, afterId: null, ...input },
  });
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { page: { id: string } }).page.id;
}

async function addDatabase(context: BrowserContext, user: Seeded, title: string): Promise<string> {
  const res = await context.request.post(`/api/v1/workspaces/${user.workspaceId}/collections`, {
    headers: headers(user),
    data: { parent: { type: "team", teamId: user.teamId }, inline: false, title },
  });
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { collection: { id: string } }).collection.id;
}

const home = (user: SignedIn): string => `/u/${user.accountIndex}/w/${user.slug}`;

test.describe("CUJ-26 sidebar polish", () => {
  test("opened rows survive a reload, the open page is revealed, and menus and rename behave", async ({ page, context }) => {
    const user = await setup(page, context);
    const gamma = await addPage(context, user, { title: "Gamma" });
    const child = await addPage(context, user, { title: "Child one", parentPageId: gamma });
    const grand = await addPage(context, user, { title: "Grandchild", parentPageId: child });
    await addPage(context, user, { title: "Renamed in sidebar" });
    await addDatabase(context, user, "Hidden DB");
    await page.goto(home(user));
    const sidebar = page.getByRole("navigation", { name: "Sidebar" });
    const row = (id: string) => sidebar.locator(`.sb-row[data-page-id="${id}"]`);

    await sidebar.getByRole("button", { name: "Expand Gamma", exact: true }).click();
    await sidebar.getByRole("button", { name: "Expand Child one", exact: true }).click();
    // Persistence: at home no page is open, so only the remembered rows can show Grandchild.
    await page.goto(home(user));
    await expect(row(grand)).toBeVisible();
    await sidebar.getByRole("button", { name: "Collapse Child one", exact: true }).click();
    await page.reload();
    await expect(row(child)).toBeVisible();
    await expect(row(grand)).toHaveCount(0);

    // Reveal: opening a page under a collapsed row expands its ancestors.
    await page.goto(`${home(user)}/p/${grand}`);
    await expect(row(grand)).toBeVisible();
    await expect(row(grand)).toHaveAttribute("aria-current", "page");

    // Labels use the full row until it is hovered.
    const label = sidebar.getByText("Renamed in sidebar", { exact: true });
    expect(await label.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

    await row(gamma).click({ button: "right" });
    const items = page.getByRole("menuitem");
    await expect(items.first()).toBeVisible();
    for (const item of await items.all()) expect(await item.locator("svg").count()).toBeGreaterThan(0);
    await page.getByRole("menuitem", { name: "Move to…" }).click();
    const picker = page.getByRole("menu", { name: "Move to" });
    await expect(picker.getByRole("menuitem", { name: "Renamed in sidebar" })).toBeVisible();
    await expect(picker.getByRole("menuitem", { name: "Hidden DB" })).toHaveCount(0);
    await page.keyboard.press("Escape");

    // Rename selects the old title, so typing replaces it.
    await row(gamma).getByText("Gamma", { exact: true }).dblclick();
    await page.keyboard.type("Z");
    await page.keyboard.press("Enter");
    await expect(row(gamma).locator(".sb-text")).toHaveText("Z");

    await row(gamma).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Add to Favorites" }).click();
    const favorites = sidebar.getByRole("region", { name: "Favorites" });
    await favorites.getByRole("link", { name: "Z" }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Rename" }).click();
    await expect(favorites.getByLabel("Rename favorite page")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(favorites.getByLabel("Rename favorite page")).toHaveCount(0);
  });

  test("a drag move can be undone, double-click '+' causes no error, and offline shows no codes", async ({ page, context }) => {
    const user = await setup(page, context);
    const beta = await addPage(context, user, { title: "Beta" });
    const alpha = await addPage(context, user, { title: "Alpha" });
    await page.goto(home(user));
    const sidebar = page.getByRole("navigation", { name: "Sidebar" });
    const row = (id: string) => sidebar.locator(`.sb-row[data-page-id="${id}"]`);

    await row(alpha).dragTo(row(beta));
    const toast = page.getByRole("status").filter({ hasText: "Moved to Beta" });
    await expect(toast).toBeVisible();
    await expect(row(alpha)).toHaveCount(0);
    await toast.getByRole("button", { name: "Undo" }).click();
    await expect(row(alpha)).toBeVisible();

    const failed: number[] = [];
    page.on("response", (res) => {
      if (res.url().includes("/api/") && res.status() >= 400) failed.push(res.status());
    });
    const privateSection = sidebar.getByTestId("private-section");
    const before = await privateSection.locator(".sb-row").count();
    await privateSection.locator(".sb-team").hover();
    const created = page.waitForResponse((res) => res.request().method() === "POST" && res.url().endsWith("/pages"));
    await privateSection.getByRole("button", { name: "New page in Private" }).dblclick();
    await created;
    await expect.poll(() => privateSection.locator(".sb-row").count()).toBeGreaterThan(before);
    await expect(sidebar.getByRole("alert")).toHaveCount(0);
    expect(failed).toEqual([]);

    await context.setOffline(true);
    await page.keyboard.press("ControlOrMeta+Shift+N");
    await expect(page.getByRole("status").filter({ hasText: "You're offline" })).toBeVisible();
    await expect(page.getByText("OFFLINE_UNSUPPORTED")).toHaveCount(0);
  });

  test("database rows: one highlight per view, a '+' that opens a row peek, and a view menu", async ({ page, context }) => {
    const user = await setup(page, context);
    const db = await addDatabase(context, user, "Tasks DB");
    await page.goto(`${home(user)}/p/${db}`);
    const sidebar = page.getByRole("navigation", { name: "Sidebar" });
    const current = sidebar.locator('.sb-row[aria-current="page"]');

    await sidebar.getByRole("button", { name: "Expand Tasks DB", exact: true }).click();
    const view = sidebar.locator(".sb-view").first();
    await expect(view).toHaveAttribute("aria-current", "page");
    await expect(current).toHaveCount(1);
    await view.getByRole("link").click();
    await expect(page).toHaveURL(/\?v=/);
    await expect(current).toHaveCount(1);

    await view.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Rename" }).click();
    await expect(sidebar.getByLabel("Rename view")).toBeFocused();
    await page.keyboard.type("Backlog");
    await page.keyboard.press("Enter");
    await expect(view).toContainText("Backlog");

    await sidebar.locator(`.sb-row[data-page-id="${db}"]`).hover();
    await sidebar.getByRole("button", { name: "New row in Tasks DB" }).click();
    await expect(page).toHaveURL(/peek=/);
  });
});
