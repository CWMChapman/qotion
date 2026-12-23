import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { openDrawer, pixel7 } from "../helpers/mobile.ts";

const LONG = "A very long page title that has to be cut off with an ellipsis at any depth";

async function seed(page: Page, context: BrowserContext) {
  const user = await signIn(context, { email: uniqueEmail("cuj150"), name: "Indent Tester" });
  const headers = {
    Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
    "X-TN-Account": String(user.accountIndex),
    "X-TN-User": user.userId,
  };
  const api = `/api/v1/workspaces/${user.workspaceId}`;
  const ws = (await (await context.request.get(api, { headers })).json()) as { teams: { id: string; name: string }[] };
  const teamId = ws.teams.find((t) => t.name === "General")!.id;
  let parentPageId: string | null = null;
  const titles = ["L1", "L2", "L3", "L4", "L5", LONG];
  for (const title of titles) {
    const res = await context.request.post(`${api}/pages`, { headers, data: { teamId, parentPageId, afterId: null, title } });
    expect(res.ok()).toBe(true);
    // Adjust to the create response's shape if the id is not nested under `page`.
    const body = (await res.json()) as { id?: string; page?: { id: string } };
    parentPageId = body.page?.id ?? body.id!;
  }
  const db = await context.request.post(`${api}/collections`, {
    headers,
    data: { parent: { type: "team", teamId }, inline: false, title: "DB" },
  });
  expect(db.ok()).toBe(true);
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  return titles;
}

/** x from the drawer's left edge. */
async function x(page: Page, target: Locator): Promise<number> {
  return (await target.boundingBox())!.x - (await page.locator(".sidebar").boundingBox())!.x;
}
const near = (actual: number, expected: number) => expect(Math.abs(actual - expected), `${actual} vs ${expected}`).toBeLessThanOrEqual(1);

async function check(page: Page, titles: string[], press: (l: Locator) => Promise<void>) {
  const team = page.locator(".sb-team-section").filter({ hasText: "General" });
  for (const title of [...titles.slice(0, -1), "DB"]) {
    await press(team.getByRole("button", { name: `Expand ${title}`, exact: true }));
  }
  near(await x(page, team.locator(".team-icon")), 16);
  near(await x(page, team.locator("> .sb-team > .sb-text")), 45);

  for (const [i, title] of titles.entries()) {
    const depth = i + 1;
    const row = team.locator(".sb-page[data-page-id]").filter({ has: page.getByText(title, { exact: true }) });
    near(await x(page, row), 8);
    near(await x(page, row.locator(".sb-emoji")), 17 + 8 * depth);
    near(await x(page, row.locator(".sb-link > .sb-text")), 46 + 8 * depth);
  }
  const view = team.locator(".sb-view").first();
  near(await x(page, view.locator(".sb-emoji")), 33);
  near(await x(page, view.locator(".sb-text")), 62);

  const long = team.getByText(LONG, { exact: true });
  await expect(long).toHaveCSS("text-overflow", "ellipsis");
  expect(await long.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
}

test.describe("CUJ-150 sidebar indentation, desktop", () => {
  test.use({ viewport: { width: 1280, height: 850 } });
  test("Notion offsets at every depth", async ({ page, context }) => {
    const titles = await seed(page, context);
    await check(page, titles, (l) => l.click({ force: false }));
    near(await x(page, page.locator(".sb-teamspaces-header > .sb-text")), 16);

    for (const title of ["L1", LONG]) {
      const row = page.locator(".sb-page[data-page-id]").filter({ has: page.getByText(title, { exact: true }) });
      await row.hover();
      const outer = (await row.boundingBox())!;
      const add = (await row.locator(".sb-row-actions .icon-btn").first().boundingBox())!;
      const more = (await row.getByRole("button", { name: `Actions for ${title}` }).boundingBox())!;
      near(outer.x + outer.width - (more.x + more.width), 8);
      near(more.x - (add.x + add.width), 2);
    }
  });
});

test.describe("CUJ-150 sidebar indentation, mobile drawer", () => {
  test.use(pixel7);
  test("same offsets with 44px rows", async ({ page, context }) => {
    const titles = await seed(page, context);
    await openDrawer(page);
    await check(page, titles, (l) => l.tap());
    const row = page.locator(".sb-team-section .sb-page[data-page-id]").first();
    expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  });
});

test.describe("CUJ-150 sidebar indentation, wide touch screen", () => {
  test.use({ viewport: { width: 1180, height: 820 }, hasTouch: true, isMobile: true });
  test("view rows sit one step in from their database", async ({ page, context }) => {
    await seed(page, context);
    const team = page.locator(".sb-team-section").filter({ hasText: "General" });
    await team.getByRole("button", { name: "Expand DB", exact: true }).tap();
    const db = team.locator(".sb-page[data-page-id]").filter({ has: page.getByText("DB", { exact: true }) });
    const view = team.locator(".sb-view").first();
    near(await x(page, view.locator(".sb-emoji")), (await x(page, db.locator(".sb-emoji"))) + 8);
  });
});
