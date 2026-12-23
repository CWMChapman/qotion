import { randomUUID } from "node:crypto";
import { type BrowserContext, type Locator, type Page, expect, test } from "@playwright/test";
import { type SignedIn, signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

// Requests served by the service worker would slip past `page.route`.
test.use({ viewport: { width: 1300, height: 850 }, serviceWorkers: "block" });

async function seed(context: BrowserContext, user: SignedIn): Promise<{ database: string; sibling: string }> {
  const headers = () => ({
    Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
    "X-TN-Account": String(user.accountIndex),
    "X-TN-User": user.userId,
    "X-TN-Mutation-Id": randomUUID(),
  });
  const base = `/api/v1/workspaces/${user.workspaceId}`;
  const post = async <T>(path: string, data: object): Promise<T> => {
    const res = await context.request.post(`${base}/${path}`, { headers: headers(), data });
    expect(res.ok(), await res.text()).toBe(true);
    return (await res.json()) as T;
  };
  const tree = (await (await context.request.get(`${base}/pages/tree`, { headers: headers() })).json()) as { teams: Array<{ id: string }> };
  const parent = { type: "team", teamId: tree.teams[0]?.id };
  const make = async (title: string): Promise<string> =>
    (await post<{ collection: { id: string } }>("collections", { parent, inline: false, title })).collection.id;
  const database = await make("Flicker base");
  const sibling = await make("Flicker sibling");
  for (let i = 0; i < 3; i += 1) await post(`collections/${database}/rows`, { props: {} });
  await post(`collections/${database}/views`, { name: "Next 7 Days", type: "table" });
  await post(`collections/${database}/views`, { name: "By Category", type: "table" });
  return { database, sibling };
}

/** Records every loading placeholder that is ever added to the document, however briefly. */
async function watchPlaceholders(page: Page): Promise<void> {
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { placeholders: string[] }).placeholders = seen;
    // The peek's own editor and comments may show their skeletons; nothing under or around the database may.
    const selector = ".db-state, .page-missing, .peek-notice, .skeleton:not(.editor-skeleton, .comments-skeleton)";
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (!(node instanceof Element)) continue;
          const hit = node.matches(selector) ? node : node.querySelector(selector);
          if (hit !== null) seen.push(`${hit.className}: ${hit.textContent ?? ""}`);
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
  });
}

const placeholders = (page: Page): Promise<string[]> => page.evaluate(() => (window as unknown as { placeholders: string[] }).placeholders);

async function boxes(page: Page): Promise<unknown> {
  return page.evaluate(() =>
    [".database .db-title", ".database .view-tabs"].map((s) => {
      const r = document.querySelector(s)?.getBoundingClientRect();
      return r === undefined ? null : [Math.round(r.x), Math.round(r.y), Math.round(r.height)];
    }),
  );
}

test.describe("no flicker", () => {
  test.describe.configure({ timeout: 90_000 });

  test("view switches and the side peek keep the database mounted with its rows", async ({ page, context }) => {
    const user = await signIn(context, { email: uniqueEmail("flicker"), name: "Flicker Tester" });
    const { database } = await seed(context, user);
    await page.goto(`/u/${user.accountIndex}/w/${user.slug}/p/${database}`);
    const rows = page.locator(".database .t-row.t-body");
    await expect(rows).toHaveCount(3, { timeout: 20_000 });
    const node = await page.locator(".database").elementHandle();
    const before = await boxes(page);
    await watchPlaceholders(page);
    // Slow reads: whatever is refetched must not take the old rows off screen.
    await page.route(/\/api\/v1\/.*\/(rows|collections\/[^/]+)(\?.*)?$/, async (route) => {
      if (route.request().method() === "GET") await new Promise((resolve) => setTimeout(resolve, 1500));
      await route.continue();
    });
    const same = (): Promise<boolean> => page.evaluate((el) => el !== null && el.isConnected && document.querySelector(".database") === el, node);

    const tabs = page.getByRole("tab");
    await expect(tabs).toHaveCount(3);
    for (const index of [1, 2, 0, 1]) {
      await tabs.nth(index).click();
      await expect(tabs.nth(index)).toHaveAttribute("aria-selected", "true");
      expect(await rows.count()).toBe(3);
      expect(await same()).toBe(true);
    }

    const peek = page.getByRole("complementary", { name: "Row peek" });
    await rows.first().hover();
    await rows.first().locator(".open-btn").click();
    await expect(peek.getByLabel("Row title")).toBeVisible();
    expect(await rows.count()).toBe(3);
    expect(await same()).toBe(true);
    await peek.getByRole("button", { name: "Next row" }).click();
    expect(await same()).toBe(true);
    await peek.getByRole("button", { name: "Close peek" }).click();
    await expect(peek).toHaveCount(0);
    expect(await rows.count()).toBe(3);
    expect(await same()).toBe(true);
    expect(await boxes(page)).toEqual(before);
    await page.keyboard.press("ControlOrMeta+Backslash");
    expect(await same()).toBe(true);

    expect(await placeholders(page)).toEqual([]);
  });

  test("on a phone the editor skeleton sits where the text lands", async ({ page, context }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const user = await signIn(context, { email: uniqueEmail("flicker-phone"), name: "Flicker Tester" });
    await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
    await page.getByRole("button", { name: "New page", exact: true }).first().click();
    await expect(page).toHaveURL(/\/p\/[^/]+$/);
    const block = page.locator(".page-body .bn-inline-content").first();
    await expect(block).toBeVisible({ timeout: 15_000 });
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route(/CollabEditor[^/]*\.(tsx|js)/, async (route) => {
      await gate;
      await route.continue();
    });
    await page.reload();
    const bar = page.locator(".page-body .editor-skeleton .skeleton__line").first();
    await expect(bar).toBeVisible({ timeout: 20_000 });
    const barX = (await bar.boundingBox())?.x;
    release();
    await expect(block).toBeVisible({ timeout: 15_000 });
    expect((await block.boundingBox())?.x).toBe(barX);
  });

  test("loading states sit in the column of what replaces them, with no jump", async ({ page, context }) => {
    const user = await signIn(context, { email: uniqueEmail("flicker-load"), name: "Flicker Tester" });
    const { database } = await seed(context, user);
    const home = `/u/${user.accountIndex}/w/${user.slug}`;
    const left = async (locator: Locator): Promise<number> => Math.round((await locator.boundingBox())?.x ?? -1);
    const hold = async (pattern: RegExp): Promise<() => void> => {
      let release = (): void => undefined;
      const gate = new Promise<void>((resolve) => (release = resolve));
      await page.route(pattern, async (route) => {
        await gate;
        await route.continue();
      });
      return release;
    };

    await page.goto(home);
    await page.getByRole("button", { name: "New page in General" }).click();
    const block = page.locator(".page-body .bn-block-content").first();
    await expect(block).toBeVisible({ timeout: 15_000 });
    const releaseEditor = await hold(/CollabEditor[^/]*\.(tsx|js)/);
    await page.reload();
    const bar = page.locator(".page-body .editor-skeleton .skeleton__line").first();
    await expect(bar).toBeVisible({ timeout: 20_000 });
    const title = page.locator(".page-inner").getByRole("textbox").first();
    const titleBox = await title.boundingBox();
    expect(await left(bar)).toBe(await left(title));
    releaseEditor();
    await expect(block).toBeVisible({ timeout: 15_000 });
    expect(await left(block.locator(".bn-inline-content"))).toBe(await left(title));
    expect(await title.boundingBox()).toEqual(titleBox);

    const releaseRows = await hold(/\/api\/v1\/.*\/collections\/[^/]+(\/rows)?(\?.*)?$/);
    await page.goto(`${home}/p/${database}`);
    const loadingBar = page.locator(".database--loading .skeleton__line").first();
    await expect(loadingBar).toBeVisible({ timeout: 20_000 });
    const heading = page.locator(".database .db-title");
    const headingBox = await heading.boundingBox();
    expect(await left(loadingBar)).toBe(await left(heading));
    releaseRows();
    await expect(page.locator(".database .t-row.t-body")).toHaveCount(3, { timeout: 20_000 });
    expect(await heading.boundingBox()).toEqual(headingBox);
  });

  test("opening a not yet loaded database from the sidebar puts the loading shell where the database lands", async ({ page, context }) => {
    const user = await signIn(context, { email: uniqueEmail("flicker-nav"), name: "Flicker Tester" });
    const { database } = await seed(context, user);
    const listed = page.waitForResponse((res) => /\/api\/v1\/.*\/collections(\?.*)?$/.test(res.url()));
    await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
    await listed;
    const link = page.getByRole("navigation", { name: "Sidebar" }).getByRole("link", { name: "Flicker base" }).first();
    await expect(link).toBeVisible({ timeout: 20_000 });
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route(new RegExp(`/api/v1/.*/(pages|collections)/${database}(/rows)?(\\?.*)?$`), async (route) => {
      await gate;
      await route.continue();
    });
    await link.click();
    const bar = page.locator(".database--loading .db-skeleton .skeleton__line").first();
    await expect(bar).toBeVisible({ timeout: 20_000 });
    const edges = async (selector: string): Promise<number[]> => {
      const box = await page.locator(selector).first().boundingBox();
      return [Math.round(box?.x ?? -1), Math.round(box?.y ?? -1)];
    };
    const loadingTitle = await edges(".database--loading .db-title");
    const [barX] = await edges(".database--loading .db-skeleton .skeleton__line");
    release();
    await expect(page.locator(".database .t-row.t-body")).toHaveCount(3, { timeout: 20_000 });
    expect(loadingTitle).toEqual(await edges(".database .db-title"));
    expect(barX).toBe(loadingTitle[0]);
  });
});
