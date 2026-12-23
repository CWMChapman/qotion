import { randomBytes, randomUUID } from "node:crypto";
import { type Browser, type BrowserContext, expect, type Locator, type Page, test } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, openDrawer, pixel7 } from "../helpers/mobile.ts";
import { seedMember } from "../helpers/seed.ts";

const origin = new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin;

/** The home of a workspace in which a second member has mentioned the signed-in user once. */
async function seedMention(context: BrowserContext, browser: Browser): Promise<string> {
  const rand = randomBytes(3).toString("hex");
  const a = await signIn(context, { email: uniqueEmail("cuj91-a"), name: `Ann ${rand}` });
  const post = async <T>({ from, who }: { from: BrowserContext; who: typeof a }, path: string, data: object): Promise<T> => {
    const res = await from.request.post(path, {
      headers: { Origin: origin, "X-TN-Account": String(who.accountIndex), "X-TN-User": who.userId, "X-TN-Mutation-Id": randomUUID() },
      data,
    });
    expect(res.ok(), await res.text()).toBe(true);
    return (await res.json()) as T;
  };
  const { workspace } = await post<{ workspace: { id: string; slug: string } }>({ from: context, who: a }, "/api/v1/workspaces", { name: `Shell inbox ${rand}` });
  const headers = { "X-TN-Account": String(a.accountIndex), "X-TN-User": a.userId };
  const detail = await context.request.get(`/api/v1/workspaces/${workspace.id}`, { headers });
  const teamId = ((await detail.json()) as { teams: { id: string }[] }).teams[0]?.id;
  const { page } = await post<{ page: { id: string } }>({ from: context, who: a }, `/api/v1/workspaces/${workspace.id}/pages`, {
    teamId, parentPageId: null, afterId: null, title: "Road plan",
  });
  const other = await browser.newContext();
  try {
    const email = uniqueEmail("cuj91-b");
    await seedMember(context.request, { workspaceSlug: workspace.slug, email, name: "Ben", role: "member" });
    const b = await signIn(other, { email, name: "Ben" });
    await post({ from: other, who: b }, "/api/v1/comments/threads", { pageId: page.id, body: { v: 1, spans: [{ type: "mention", userId: a.userId }] } });
  } finally {
    await other.close();
  }
  await expect
    .poll(async () => {
      const res = await context.request.get(`/api/v1/notifications?workspaceId=${workspace.id}`, { headers });
      return ((await res.json()) as { unreadCount: number }).unreadCount;
    }, { timeout: 20_000 })
    .toBe(1);
  return `/u/${a.accountIndex}/w/${workspace.slug}`;
}

const menu = (page: Page) => page.locator(".sb-open-btn");
const drawer = (page: Page) => page.locator(".sidebar");
const scrollerPadding = (page: Page) => page.locator(".scroller").evaluate((el) => getComputedStyle(el).paddingBottom);

async function expectTarget(target: Locator): Promise<void> {
  const box = await target.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(44);
  expect(box?.height).toBeGreaterThanOrEqual(44);
}

for (const [name, device] of [["Pixel 7", pixel7], ["iPhone 14", iphone14]] as const) {
  test.describe(`CUJ-91 mobile shell, ${name}`, () => {
    test.use(device);

    test("top bar and drawer reach Home, Search, Inbox, New page and Settings", async ({ page, context }) => {
      await signIn(context, { email: uniqueEmail("cuj91"), name: "Shell Tester" });
      await page.goto("/");
      await expect(page.getByText("Get started")).toBeVisible();
      await expect(page.getByText("Recently visited")).toHaveCount(0);
      await expect(page.locator(".bottom-bar")).toHaveCount(0);
      expect(await scrollerPadding(page)).toBe("0px");
      const home = new URL(page.url()).pathname;

      await expectTarget(menu(page));
      await openDrawer(page);
      const entries = [
        drawer(page).getByRole("link", { name: "Home" }),
        drawer(page).getByRole("button", { name: "Search" }),
        drawer(page).getByRole("button", { name: "Inbox" }),
        drawer(page).getByRole("button", { name: "New page", exact: true }),
        drawer(page).getByRole("link", { name: "Settings" }),
      ];
      for (const entry of entries) await expectTarget(entry);

      await drawer(page).getByRole("button", { name: "Search" }).tap();
      await expect(page.locator(".search-modal__input input")).toBeVisible();
      await page.goto("/");

      const before = page.url();
      await openDrawer(page);
      await drawer(page).getByRole("button", { name: "New page", exact: true }).tap();
      await expect(page).not.toHaveURL(before);
      await expect(page.locator(".page-title")).toBeFocused();

      // Reached in-app: Back shows beside the menu button, not instead of it.
      await expect(page.getByRole("button", { name: "Back", exact: true })).toBeVisible();
      await expectTarget(menu(page));
      await openDrawer(page);
      await drawer(page).getByRole("link", { name: "Home" }).tap();
      await expect.poll(() => new URL(page.url()).pathname).toBe(home);
      await openDrawer(page);
      await drawer(page).getByRole("link", { name: "Settings" }).tap();
      await expect(page.locator(".settings-sheet")).toBeVisible();
    });

    test("the menu button shows the unread dot and the drawer's Inbox opens as a sheet", async ({ page, context, browser }) => {
      await page.goto(await seedMention(context, browser));
      const button = page.getByRole("button", { name: "Open sidebar, 1 unread" });
      await expect(button.locator(".sb-open-btn__dot")).toBeVisible();
      await openDrawer(page);
      await drawer(page).getByRole("button", { name: "Inbox, 1 unread" }).tap();
      const sheet = page.getByRole("dialog", { name: "Inbox" });
      await expect(sheet).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(sheet).toHaveCount(0);
    });

    test("the drawer is modal and Back closes it without navigating", async ({ page, context }) => {
      await signIn(context, { email: uniqueEmail("cuj91"), name: "Drawer Tester" });
      await page.goto("/");
      await expect(page.getByText("Get started")).toBeVisible();
      const url = page.url();
      await openDrawer(page);
      await expect(page.locator(".main")).toHaveAttribute("inert", "");
      await page.goBack();
      await expect(page.locator(".app")).toHaveClass(/sb-closed/);
      await expect(page.locator(".main")).not.toHaveAttribute("inert", "");
      expect(page.url()).toBe(url);
    });
  });
}

test.describe("CUJ-91 desktop shell", () => {
  test.use({ viewport: { width: 1300, height: 850 } });

  test("has no bottom bar and shows Home's get started", async ({ page, context }) => {
    await signIn(context, { email: uniqueEmail("cuj91"), name: "Desk Tester" });
    await page.goto("/");
    await expect(page.getByText("Get started")).toBeVisible();
    await expect(page.getByText("Recently visited")).toHaveCount(0);
    await expect(page.locator(".bottom-bar")).toHaveCount(0);
    expect(await scrollerPadding(page)).toBe("0px");
  });
});
