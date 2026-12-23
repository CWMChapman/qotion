import { randomBytes, randomUUID } from "node:crypto";
import { expect, test, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, pixel7 } from "../helpers/mobile.ts";
import { seedMember } from "../helpers/seed.ts";

const origin = new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin;

async function post<T>(context: BrowserContext, who: SignedIn, call: { path: string; data: object }): Promise<T> {
  const res = await context.request.post(call.path, {
    headers: {
      Origin: origin,
      "X-TN-Account": String(who.accountIndex),
      "X-TN-User": who.userId,
      "X-TN-Mutation-Id": randomUUID(),
    },
    data: call.data,
  });
  if (!res.ok()) throw new Error(`${call.path}: ${res.status()} ${await res.text()}`);
  return (await res.json()) as T;
}

/** A workspace with one page on which a second member has mentioned the signed-in user. */
async function seed(context: BrowserContext, browser: Browser) {
  const rand = randomBytes(3).toString("hex");
  const a = await signIn(context, { email: uniqueEmail("cuj95-a"), name: `Ann ${rand}` });
  const { workspace } = await post<{ workspace: { id: string; slug: string } }>(context, a, {
    path: "/api/v1/workspaces",
    data: { name: `Mobile inbox ${rand}` },
  });
  const headers = { "X-TN-Account": String(a.accountIndex), "X-TN-User": a.userId };
  const detail = await context.request.get(`/api/v1/workspaces/${workspace.id}`, { headers });
  const teamId = ((await detail.json()) as { teams: { id: string }[] }).teams[0]?.id;
  const addPage = (title: string) =>
    post<{ page: { id: string } }>(context, a, {
      path: `/api/v1/workspaces/${workspace.id}/pages`,
      data: { teamId, parentPageId: null, afterId: null, title },
    });
  const { page } = await addPage("Road plan");
  const other = await browser.newContext();
  try {
    const email = uniqueEmail("cuj95-b");
    await seedMember(context.request, { workspaceSlug: workspace.slug, email, name: "Ben", role: "member" });
    const b = await signIn(other, { email, name: "Ben" });
    await post(other, b, {
      path: "/api/v1/comments/threads",
      data: { pageId: page.id, body: { v: 1, spans: [{ type: "mention", userId: a.userId }] } },
    });
  } finally {
    await other.close();
  }
  await expect
    .poll(
      async () => {
        const res = await context.request.get(`/api/v1/notifications?workspaceId=${workspace.id}`, { headers });
        return ((await res.json()) as { unreadCount: number }).unreadCount;
      },
      { timeout: 20_000 },
    )
    .toBe(1);
  const home = `/u/${a.accountIndex}/w/${workspace.slug}`;
  return { home, pageUrl: `${home}/p/${page.id}`, addPage };
}

const palette = (page: Page) => page.getByRole("dialog", { name: "Search" });
const input = (page: Page) => palette(page).getByRole("combobox", { name: "Search" });
const inbox = (page: Page) => page.getByRole("dialog", { name: "Inbox" });

async function openFromDrawer(page: Page, name: RegExp): Promise<void> {
  await page.getByRole("button", { name: "Open sidebar" }).tap();
  await page.locator(".sidebar").getByRole("button", { name }).tap();
}

async function expectTarget(target: Locator): Promise<void> {
  const box = (await target.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.width).toBeGreaterThanOrEqual(44);
}

for (const [name, device] of [["Pixel 7", pixel7], ["iPhone 14", iphone14]] as const) {
  test.describe(`CUJ-95 mobile search and inbox, ${name}`, () => {
    test.use(device);

    test("search has Cancel and a clear button, closes on Back and clears the keyboard", async ({
      page,
      context,
      browser,
    }) => {
      test.setTimeout(60_000);
      const { pageUrl, addPage } = await seed(context, browser);
      await page.goto(pageUrl);
      await openFromDrawer(page, /^Search/);
      await expect(input(page)).toBeFocused();
      await expect(input(page)).toHaveAttribute("enterkeyhint", "search");

      await input(page).fill("road");
      await expect(palette(page).getByRole("option")).toHaveCount(1);
      const clear = palette(page).getByRole("button", { name: "Clear search" });
      await expectTarget(clear);
      await clear.tap();
      await expect(input(page)).toHaveValue("");
      await expect(input(page)).toBeFocused();

      const cancel = palette(page).getByRole("button", { name: "Cancel" });
      await expectTarget(cancel);
      await cancel.tap();
      await expect(palette(page)).toBeHidden();
      await expect(page).toHaveURL(pageUrl);

      await openFromDrawer(page, /^Search/);
      await expect(input(page)).toBeVisible();
      await page.goBack();
      await expect(palette(page)).toBeHidden();
      await expect(page).toHaveURL(pageUrl);

      // Enough matches for the results list to overflow.
      for (let n = 1; n <= 12; n += 1) await addPage(`Road plan ${n}`);
      await openFromDrawer(page, /^Search/);
      await input(page).fill("road");
      await expect(palette(page).getByRole("option")).toHaveCount(13);
      const last = palette(page).getByRole("option").last();
      const results = palette(page).getByRole("listbox", { name: "Results" });
      expect(await results.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
      await page.evaluate(() => document.documentElement.style.setProperty("--kb-inset", "300px"));
      await expect(results).toHaveCSS("padding-bottom", "300px");
      await results.evaluate((el) => (el.scrollTop = el.scrollHeight));
      const bottom = await last.evaluate((el) => el.getBoundingClientRect().bottom - (innerHeight - 300));
      expect(bottom).toBeLessThanOrEqual(0);
    });

    test("the inbox is a full sheet with tabs, a menu and Back", async ({ page, context, browser }) => {
      test.setTimeout(60_000);
      const { pageUrl } = await seed(context, browser);
      await page.goto(pageUrl);
      await openFromDrawer(page, /^Inbox/);
      await expect(inbox(page).getByRole("listitem")).toHaveCount(1);

      await expectTarget(inbox(page).getByRole("button", { name: "Close inbox" }));
      await expectTarget(inbox(page).getByRole("button", { name: "Inbox actions" }));
      await expectTarget(inbox(page).getByRole("button", { name: "All", exact: true }));
      await expectTarget(inbox(page).getByRole("button", { name: "Unread", exact: true }));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

      const unreadDots = inbox(page).locator(".inbox-panel__item--unread");
      await expect(unreadDots).toHaveCount(1);
      await inbox(page).getByRole("button", { name: "Inbox actions" }).tap();
      await page.getByRole("menuitem", { name: "Mark all read" }).tap();
      await expect(unreadDots).toHaveCount(0);
      await expect(inbox(page).getByRole("listitem")).toHaveCount(1);

      await page.goBack();
      await expect(inbox(page)).toBeHidden();
      await expect(page).toHaveURL(pageUrl);

      // The drawer the Inbox was opened from is still there.
      await page.locator(".sidebar").getByRole("button", { name: /^Inbox/ }).tap();
      await inbox(page).getByRole("button", { name: "Close inbox" }).tap();
      await expect(inbox(page)).toBeHidden();
      await expect(page).toHaveURL(pageUrl);
    });
  });
}

test.describe("CUJ-95 search and inbox on desktop", () => {
  test.use({ viewport: { width: 1300, height: 850 } });

  test("search has no Cancel and the inbox stays a drawer", async ({ page, context, browser }) => {
    test.setTimeout(60_000);
    const { pageUrl } = await seed(context, browser);
    await page.goto(pageUrl);
    await expect(page.getByRole("navigation", { name: "Sidebar" }).getByRole("link", { name: "Road plan" })).toBeVisible();
    await page.keyboard.press("ControlOrMeta+k");
    await input(page).fill("road");
    await expect(palette(page).getByRole("button", { name: "Cancel" })).toHaveCount(0);
    await expect(palette(page).getByRole("button", { name: "Clear search" })).toHaveCount(0);
    await page.keyboard.press("Escape");

    await page.getByRole("navigation", { name: "Sidebar" }).getByRole("button", { name: /^Inbox/ }).click();
    const panel = page.getByRole("complementary", { name: "Inbox" });
    await expect(panel.getByRole("button", { name: "Mark all read" })).toBeVisible();
    await expect(inbox(page)).toHaveCount(0);
    expect((await panel.boundingBox())!.width).toBe(380);
  });
});
