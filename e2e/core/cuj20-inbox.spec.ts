// CUJ 20: the inbox itself: archive, the Archived filter, live removal, comment deep links and team notices.
// Not repeated: panel dismissal (cuj/39, cuj/78), badge and mail for mentions (cuj/10, cuj02).
import { randomBytes, randomUUID } from "node:crypto";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14 } from "../helpers/mobile.ts";
import { seedMember } from "../helpers/seed.ts";

const origin = new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin;

async function send<T>(context: BrowserContext, who: SignedIn, call: { method?: string; path: string; data?: object }): Promise<T> {
  const res = await context.request.fetch(call.path, {
    method: call.method ?? "POST",
    headers: {
      Origin: origin,
      "X-TN-Account": String(who.accountIndex),
      "X-TN-User": who.userId,
      "X-TN-Mutation-Id": randomUUID(),
    },
    data: call.data ?? {},
  });
  if (!res.ok()) throw new Error(`${call.path}: ${res.status()} ${await res.text()}`);
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

/** Ann owns a workspace with one page; Ben is a member who has mentioned her in `mentions` comments. */
async function seed(context: BrowserContext, browser: Browser, mentions: number) {
  const rand = randomBytes(3).toString("hex");
  const a = await signIn(context, { email: uniqueEmail("cuj20-a"), name: `Ann ${rand}` });
  const { workspace } = await send<{ workspace: { id: string; slug: string } }>(context, a, {
    path: "/api/v1/workspaces",
    data: { name: `Inbox20 ${rand}` },
  });
  const headers = { "X-TN-Account": String(a.accountIndex), "X-TN-User": a.userId };
  const detail = await context.request.get(`/api/v1/workspaces/${workspace.id}`, { headers });
  const teamId = ((await detail.json()) as { teams: { id: string }[] }).teams[0]?.id;
  const { page } = await send<{ page: { id: string } }>(context, a, {
    path: `/api/v1/workspaces/${workspace.id}/pages`,
    data: { teamId, parentPageId: null, afterId: null, title: "Road plan" },
  });

  const other = await browser.newContext();
  const email = uniqueEmail("cuj20-b");
  await seedMember(context.request, { workspaceSlug: workspace.slug, email, name: "Ben", role: "member" });
  const b = await signIn(other, { email, name: "Ben" });
  const unread = async (): Promise<number> => {
    const res = await context.request.get(`/api/v1/notifications?workspaceId=${workspace.id}`, { headers });
    return ((await res.json()) as { unreadCount: number }).unreadCount;
  };
  const commentIds: string[] = [];
  for (let n = 1; n <= mentions; n += 1) {
    const res = await send<{ comment?: { id: string }; thread: { id: string; comments?: { id: string }[] } }>(other, b, {
      path: "/api/v1/comments/threads",
      data: { pageId: page.id, body: { v: 1, spans: [{ type: "text", text: `note ${n} ` }, { type: "mention", userId: a.userId }] } },
    });
    commentIds.push(res.comment?.id ?? res.thread.comments?.[0]?.id ?? "");
    // One at a time, so the list order is known (newest first).
    await expect.poll(unread, { timeout: 20_000 }).toBe(n);
  }
  const home = `/u/${a.accountIndex}/w/${workspace.slug}`;
  return { a, b, other, workspace, pageId: page.id, home, commentIds, unread };
}

const sidebarOf = (page: Page) => page.getByRole("navigation", { name: "Sidebar" });
const badge = (page: Page, n: number) => sidebarOf(page).getByRole("button", { name: `Inbox, ${n} unread`, exact: true });
const panelOf = (page: Page) => page.getByRole("complementary", { name: "Inbox" });

test("archive a row, the read ones and all; Archived filter; a deleted comment leaves the open inbox", async ({
  page,
  context,
  browser,
}) => {
  test.setTimeout(90_000);
  const s = await seed(context, browser, 4);
  try {
    await page.goto(s.home);
    await badge(page, 4).click();
    const panel = panelOf(page);
    const rows = panel.locator(".inbox-panel__item");
    await expect(rows).toHaveCount(4);
    await expect(rows.first()).toContainText(/just now|\dm ago/);
    // The header's actions all fit in the drawer.
    expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.screenshot({ path: `${test.info().outputDir}/inbox.png`, clip: { x: 0, y: 0, width: 760, height: 460 } });

    // Ben deletes the newest comment: the row and the badge drop without a reload.
    await send(s.other, s.b, { method: "DELETE", path: `/api/v1/comments/${s.commentIds[3]}` });
    await expect(rows).toHaveCount(3);
    await expect(badge(page, 3)).toBeVisible();

    await panel.getByRole("listitem").first().hover();
    await panel.getByRole("button", { name: "Archive notification" }).first().click();
    await expect(rows).toHaveCount(2);
    await expect(badge(page, 2)).toBeVisible();
    await page.reload();
    await badge(page, 2).click();
    await expect(rows).toHaveCount(2);

    await panel.getByRole("button", { name: "Archived", exact: true }).click();
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("note 3");
    await panel.getByRole("button", { name: "Archived", exact: true }).click();
    await expect(rows).toHaveCount(2);

    // Opening a row links to the comment itself, and reads it.
    await rows.first().click();
    await expect(page).toHaveURL(new RegExp(`/p/${s.pageId}\\?thread=[^&]+&comment=${s.commentIds[1]}`));
    await expect(badge(page, 1)).toBeVisible();

    await badge(page, 1).click();
    await panel.getByRole("button", { name: "Archive read" }).click();
    await expect(rows).toHaveCount(1);
    await panel.getByRole("button", { name: "Archive all" }).click();
    await expect(panel.getByText("You're all caught up")).toBeVisible();
    await expect(sidebarOf(page).getByRole("button", { name: "Inbox", exact: true })).toBeVisible();
    await panel.getByRole("button", { name: "Archived", exact: true }).click();
    await expect(rows).toHaveCount(3);

    // Closed on Archived, it opens on the inbox again.
    await panel.getByRole("button", { name: "Close inbox" }).click();
    await sidebarOf(page).getByRole("button", { name: "Inbox", exact: true }).click();
    await expect(panel.getByRole("button", { name: "Archived", exact: true })).toHaveAttribute("aria-pressed", "false");
    await expect(panel.getByText("You're all caught up")).toBeVisible();
  } finally {
    await s.other.close();
  }
});

test("the badge and open inbox follow a page into Trash and back out; a deleted page stays gone", async ({
  page,
  context,
  browser,
}) => {
  test.setTimeout(90_000);
  const s = await seed(context, browser, 1);
  try {
    await page.goto(s.home);
    await expect(badge(page, 1)).toBeVisible();
    const noBadge = sidebarOf(page).getByRole("button", { name: "Inbox", exact: true });

    // Ben trashes the page from its menu: Ann's badge clears without a reload.
    const bens = await s.other.newPage();
    await bens.goto(`/u/${s.b.accountIndex}/w/${s.workspace.slug}/p/${s.pageId}`);
    await bens.getByRole("button", { name: "Page actions" }).click();
    await bens.getByRole("menuitem", { name: "Move to Trash" }).click();
    await expect(noBadge).toBeVisible();

    await send(s.other, s.b, { path: `/api/v1/workspaces/${s.workspace.id}/pages/${s.pageId}/restore` });
    await expect(badge(page, 1)).toBeVisible();
    await badge(page, 1).click();
    const rows = panelOf(page).locator(".inbox-panel__item");
    await expect(rows).toHaveCount(1);

    // With the inbox open the row leaves and returns with the page.
    await send(s.other, s.b, { path: `/api/v1/workspaces/${s.workspace.id}/pages/${s.pageId}/trash` });
    await expect(rows).toHaveCount(0);
    await expect(noBadge).toBeVisible();
    await send(s.other, s.b, { path: `/api/v1/workspaces/${s.workspace.id}/pages/${s.pageId}/restore` });
    await expect(rows).toHaveCount(1);
    await expect(badge(page, 1)).toBeVisible();

    await send(s.other, s.b, { path: `/api/v1/workspaces/${s.workspace.id}/pages/${s.pageId}/trash` });
    await expect(noBadge).toBeVisible();
    // Trash already emptied the inbox, so a permanent delete shows only on a fresh load: nothing comes back.
    await send(context, s.a, { method: "DELETE", path: `/api/v1/workspaces/${s.workspace.id}/pages/${s.pageId}` });
    await page.reload();
    await noBadge.click();
    await expect(panelOf(page).getByText("You're all caught up")).toBeVisible();
    await expect(rows).toHaveCount(0);
  } finally {
    await s.other.close();
  }
});

test("a join request arrives live and leads to Settings → Teamspaces", async ({ page, context, browser }) => {
  test.setTimeout(60_000);
  const s = await seed(context, browser, 0);
  try {
    const { team } = await send<{ team: { id: string } }>(context, s.a, {
      path: `/api/v1/workspaces/${s.workspace.id}/teams`,
      data: { name: "Design", visibility: "closed" },
    });
    await page.goto(s.home);
    await expect(sidebarOf(page)).toBeVisible();
    await send(s.other, s.b, { path: `/api/v1/workspaces/${s.workspace.id}/teams/${team.id}/join` });
    await badge(page, 1).click();
    const row = panelOf(page).locator(".inbox-panel__item");
    await expect(row).toContainText("Ben asked to join Design");
    await row.click();
    await expect(page).toHaveURL(new RegExp(`/settings/teams\\?team=${team.id}`));
    const request = page.getByRole("listitem").filter({ hasText: "Ben" }).filter({ has: page.getByRole("button", { name: "Approve" }) });
    await expect(request).toBeVisible();
    await expect(request).toBeInViewport();
  } finally {
    await s.other.close();
  }
});

test.describe("on a phone", () => {
  test.use(iphone14);

  test("the inbox sheet archives all and lists them under Archived", async ({ page, context, browser }) => {
    test.setTimeout(60_000);
    const s = await seed(context, browser, 1);
    try {
      await page.goto(`${s.home}/p/${s.pageId}`);
      await page.getByRole("button", { name: "Open sidebar" }).tap();
      await page.locator(".sidebar").getByRole("button", { name: /^Inbox/ }).tap();
      const sheet = page.getByRole("dialog", { name: "Inbox" });
      await expect(sheet.getByRole("listitem")).toHaveCount(1);
      const box = await sheet.getByRole("button", { name: "Archive notification" }).boundingBox();
      // Rounded: a 44px target can measure 43.999969 after subpixel layout.
      expect(Math.round(Math.min(box?.width ?? 0, box?.height ?? 0))).toBeGreaterThanOrEqual(44);

      await sheet.getByRole("button", { name: "Inbox actions" }).tap();
      await page.getByRole("menuitem", { name: "Archive all" }).tap();
      await expect(sheet.getByText("You're all caught up")).toBeVisible();
      await sheet.getByRole("button", { name: "Archived", exact: true }).tap();
      await expect(sheet.getByRole("listitem")).toHaveCount(1);
    } finally {
      await s.other.close();
    }
  });
});
