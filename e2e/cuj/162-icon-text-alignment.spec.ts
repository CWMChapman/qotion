import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { iconOffsets, type IconOffset } from "../helpers/iconAlign.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { openDrawer, pixel7 } from "../helpers/mobile.ts";

interface Seeded {
  me: SignedIn;
  base: string;
  child: string;
  database: string;
}

async function seed(page: Page, context: BrowserContext): Promise<Seeded> {
  const me = await signIn(context, { email: uniqueEmail("cuj162"), name: "Align Tester" });
  const base = `/u/${me.accountIndex}/w/${me.slug}`;
  const headers = {
    Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
    "X-TN-Account": String(me.accountIndex),
    "X-TN-User": me.userId,
  };
  const api = `/api/v1/workspaces/${me.workspaceId}`;
  const tree = (await (await context.request.get(`${api}/pages/tree`, { headers })).json()) as {
    teams: { id: string; name: string }[];
  };
  const teamId = tree.teams.find((team) => team.name === "General")?.id;

  const create = async (title: string, parentPageId: string | null, icon: string | null): Promise<string> => {
    const res = await context.request.post(`${api}/pages`, {
      headers,
      data: { teamId, parentPageId, afterId: null, title },
    });
    expect(res.ok()).toBe(true);
    const { id } = ((await res.json()) as { page: { id: string } }).page;
    if (icon !== null) {
      const patched = await context.request.patch(`${api}/pages/${id}`, { headers, data: { icon } });
      expect(patched.ok()).toBe(true);
    }
    return id;
  };
  const parent = await create("Roadmap", null, "🚀");
  const child = await create("Task List (Q4 2026)", parent, "✅");
  const database = await create("Event Planner", parent, null);

  await page.goto(`${base}/p/${database}`);
  const editor = page.locator('.bn-editor[contenteditable="true"]');
  await editor.click();
  await page.keyboard.type("/database");
  await page.getByRole("option", { name: /Full-page database/i }).first().click();
  await expect(page).not.toHaveURL(new RegExp(`/p/${database}$`));
  await expect(page.locator(".database")).toBeVisible();
  return { me, base, child, database: new URL(page.url()).pathname.split("/").at(-1) ?? "" };
}

/** Offenders only, tagged with the screen they were found on. */
async function offenders(page: Page, state: string, minimum = 1): Promise<(IconOffset & { state: string })[]> {
  const all = await iconOffsets(page, "body");
  expect(all.length, `${state}: icons measured`).toBeGreaterThanOrEqual(minimum);
  return all.filter((item) => Math.abs(item.dy) > 1).map((item) => ({ state, ...item }));
}

async function expectCrumbsMeasured(page: Page, minimum: number): Promise<void> {
  const count = async (): Promise<number> =>
    (await iconOffsets(page, ".topbar .crumbs")).filter((item) => item.icon.includes("crumb")).length;
  await expect.poll(count).toBeGreaterThanOrEqual(minimum);
}

/** One row, then each view type: row, card and column-header icons. */
async function databaseViews(page: Page): Promise<(IconOffset & { state: string })[]> {
  const found = [];
  await page.locator("button.t-new").click();
  await expect(page.locator(".t-row.t-body")).toHaveCount(1);
  await page.keyboard.type("First row");
  await page.keyboard.press("Enter");
  found.push(...(await offenders(page, "table")));
  await page.locator(".t-row.t-body .t-title").first().hover();
  await page.locator(".t-row.t-body .open-btn").first().click();
  await expect(page.getByRole("complementary", { name: "Row peek" })).toBeVisible();
  found.push(...(await offenders(page, "peek")));
  await page.keyboard.press("Escape");
  for (const type of ["Board", "List", "Calendar"]) {
    await page.getByRole("button", { name: "Add view", exact: true }).click();
    await page.getByRole("menuitem", { name: type, exact: true }).click();
    await expect(page.getByRole("tab", { name: type })).toHaveAttribute("aria-selected", "true");
    found.push(...(await offenders(page, `view-${type}`)));
  }
  await page.getByRole("button", { name: "Add view", exact: true }).click();
  found.push(...(await offenders(page, "add-view-menu")));
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Filter", exact: true }).click();
  found.push(...(await offenders(page, "filter-menu")));
  await page.keyboard.press("Escape");
  return found;
}

async function sidebarMenusAndTrash(page: Page): Promise<(IconOffset & { state: string })[]> {
  const found = [];
  const row = page.locator(".sidebar .sb-page", { hasText: "Event Planner" }).first();
  await row.hover();
  await row.getByRole("button", { name: /^Actions for/ }).click();
  found.push(...(await offenders(page, "row-menu")));
  await page.getByRole("menuitem", { name: "Move to…" }).click();
  await expect(page.getByRole("menu", { name: "Move to" })).toBeVisible();
  found.push(...(await offenders(page, "move-picker")));
  await page.keyboard.press("Escape");
  await row.hover();
  await row.getByRole("button", { name: /^Actions for/ }).click();
  await page.getByRole("menuitem", { name: "Move to Trash" }).click();
  await page.getByRole("link", { name: "Trash", exact: true }).click();
  await expect(page.getByText("Event Planner").first()).toBeVisible();
  found.push(...(await offenders(page, "trash")));
  await page.locator(".sidebar .inbox-btn").click();
  found.push(...(await offenders(page, "inbox")));
  await page.keyboard.press("Escape");
  return found;
}

async function mentionPage(page: Page): Promise<void> {
  const editor = page.locator('.bn-editor[contenteditable="true"]');
  await editor.click();
  await page.keyboard.type("See @Roadm");
  await page.getByRole("option", { name: /Roadmap/ }).first().click();
  await expect(editor.locator(".page-mention")).toBeVisible();
}

test.describe("CUJ-162 icons are centred on the text beside them", () => {
  test("desktop: breadcrumb, sidebar, tabs, menus, mention, search, home, settings", async ({ page, context }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1280, height: 800 });
    const { base, child, database } = await seed(page, context);
    const found = [];

    await page.goto(`${base}/p/${database}`);
    await expect(page.getByRole("tab", { name: "Table" })).toBeVisible();
    await expectCrumbsMeasured(page, 2);
    found.push(...(await offenders(page, "database", 5)));
    found.push(...(await databaseViews(page)));

    await page.goto(`${base}/p/${child}`);
    await expect(page.locator(".topbar .crumb.current")).toContainText("Task List");
    await mentionPage(page);
    await page.getByRole("button", { name: "Favorite", exact: true }).click();
    await expect(page.locator(".sidebar").getByText("Favorites")).toBeVisible();
    await expectCrumbsMeasured(page, 3);
    found.push(...(await offenders(page, "page", 6)));

    await page.getByRole("button", { name: "Page actions" }).click();
    found.push(...(await offenders(page, "page-menu", 6)));
    await page.keyboard.press("Escape");

    await page.locator('.bn-editor[contenteditable="true"]').click();
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await page.keyboard.type("/");
    await expect(page.getByRole("option").first()).toBeVisible();
    found.push(...(await offenders(page, "slash-menu", 6)));
    await page.keyboard.press("Escape");

    await page.keyboard.press("ControlOrMeta+k");
    await page.getByRole("dialog").getByRole("combobox").fill("Task");
    await expect(page.getByRole("dialog").getByRole("option").first()).toBeVisible();
    found.push(...(await offenders(page, "search", 4)));
    await page.getByRole("dialog").getByRole("combobox").fill("");
    found.push(...(await offenders(page, "search-recents", 4)));
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "Page actions" }).click();
    await page.getByRole("menuitem", { name: "Move to…" }).click();
    await expect(page.getByRole("dialog", { name: "Move page to" })).toBeVisible();
    found.push(...(await offenders(page, "move-dialog")));
    await page.keyboard.press("Escape");

    await page.locator(".account-switcher__trigger").click();
    found.push(...(await offenders(page, "workspace-menu", 4)));
    await page.keyboard.press("Escape");

    await page.goto(base);
    await expect(page.locator(".sidebar").getByText("Favorites")).toBeVisible();
    found.push(...(await offenders(page, "home", 4)));

    await page.goto(`${base}/settings`);
    await expect(page.getByRole("dialog")).toBeVisible();
    found.push(...(await offenders(page, "settings", 1)));
    for (const tab of ["General", "Members", "Teamspaces", "Connections", "API tokens", "Notifications"]) {
      await page.getByRole("dialog").getByRole("link", { name: tab, exact: true }).click();
      found.push(...(await offenders(page, `settings-${tab}`)));
    }
    await page.goto(`${base}/p/${child}`);
    found.push(...(await sidebarMenusAndTrash(page)));

    expect(found).toEqual([]);
  });

  test.describe("phone", () => {
    test.use(pixel7);

    test("390px: top bar, ancestors sheet, drawer, view switcher", async ({ page, context }) => {
      test.setTimeout(120_000);
      const { base, child, database } = await seed(page, context);
      await page.setViewportSize({ width: 390, height: 844 });
      const found = [];

      await page.goto(`${base}/p/${database}`);
      await expect(page.locator(".view-pill")).toBeVisible();
      await expectCrumbsMeasured(page, 1);
      found.push(...(await offenders(page, "database", 2)));

      await page.goto(`${base}/p/${child}`);
      await expect(page.locator(".topbar .crumb.current")).toContainText("Task List");
      await expectCrumbsMeasured(page, 1);
      found.push(...(await offenders(page, "page")));

      await page.locator(".topbar .crumb.current").tap();
      await expect(page.locator(".ancestors__row").first()).toBeVisible();
      found.push(...(await offenders(page, "ancestors-sheet", 2)));
      await page.keyboard.press("Escape");
      await expect(page.locator(".ancestors")).toHaveCount(0);

      await openDrawer(page);
      found.push(...(await offenders(page, "drawer", 5)));

      await page.goto(`${base}/p/${database}`);
      await page.locator(".view-pill").tap();
      found.push(...(await offenders(page, "view-sheet")));

      await page.goto(`${base}/p/${child}`);
      await page.getByRole("button", { name: "Page actions" }).tap();
      found.push(...(await offenders(page, "actions-sheet", 4)));

      await page.goto(`${base}/settings`);
      await expect(page.locator(".settings__row").first()).toBeVisible();
      // The sheet fades in from opacity 0, where no icon counts as visible.
      await expect(page.locator(".settings-sheet")).toHaveCSS("opacity", "1");
      found.push(...(await offenders(page, "settings-list", 3)));

      await page.goto(base);
      await expect(page.locator(".home-greeting")).toBeVisible();
      found.push(...(await offenders(page, "home")));

      expect(found).toEqual([]);
    });
  });
});
