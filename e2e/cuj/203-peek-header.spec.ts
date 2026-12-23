// Notion's peek header, open modes, row arrows and "Back to peek".
import { randomUUID } from "node:crypto";
import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14 } from "../helpers/mobile.ts";

const SHOTS = process.env["PK_SHOTS"];
const TITLE = "Lantern walk planning meeting";

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS !== undefined) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

async function seed(context: BrowserContext, rows: number): Promise<{ user: SignedIn; url: string }> {
  const user = await signIn(context, { email: uniqueEmail("peekhead"), name: "Peek Header" });
  const headers = (): Record<string, string> => ({
    Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
    "X-TN-Account": String(user.accountIndex),
    "X-TN-User": user.userId,
    "X-TN-Mutation-Id": randomUUID(),
  });
  const tree = (await (await context.request.get(`/api/v1/workspaces/${user.workspaceId}/pages/tree`, { headers: headers() })).json()) as {
    teams: Array<{ id: string }>;
  };
  const created = await context.request.post(`/api/v1/workspaces/${user.workspaceId}/collections`, {
    headers: headers(),
    data: { parent: { type: "team", teamId: tree.teams[0]?.id }, inline: false, title: "Event Planner" },
  });
  const bundle = (await created.json()) as { collection: { id: string }; properties: Array<{ def: { id: string; type: string } }> };
  const titleId = bundle.properties.find((p) => p.def.type === "title")?.def.id ?? "";
  for (let i = 0; i < rows; i++) {
    const res = await context.request.post(`/api/v1/workspaces/${user.workspaceId}/collections/${bundle.collection.id}/rows`, {
      headers: headers(),
      data: { props: { [titleId]: [{ type: "text", text: i === rows - 2 ? TITLE : `Post ${i + 1}` }] } },
    });
    expect(res.ok()).toBe(true);
  }
  return { user, url: `/u/${user.accountIndex}/w/${user.slug}/p/${bundle.collection.id}` };
}

const peekOf = (page: Page): Locator => page.getByRole("complementary", { name: "Row peek" });

async function openRow(page: Page, title: string): Promise<void> {
  const row = page.locator(".t-row.t-body").filter({ hasText: title });
  await row.hover();
  await row.locator(".open-btn").click();
}

async function choose(page: Page, mode: string): Promise<void> {
  await peekOf(page).getByRole("button", { name: "Switch peek mode" }).click();
  await page.locator(".peek-mode-menu .menu-item").filter({ hasText: mode }).click();
}

const x = async (target: Locator): Promise<number> => (await target.boundingBox())!.x;
const scrollTop = (page: Page): Promise<number> => page.locator(".scroller").first().evaluate((el) => el.scrollTop);

for (const scheme of ["light", "dark"] as const) {
  test.describe(`peek header, desktop ${scheme}`, () => {
    test.use({ viewport: { width: 1440, height: 813 }, colorScheme: scheme });

    test("controls in Notion's order, tooltips, mode menu, row keys, center peek", async ({ page, context }) => {
      const { url } = await seed(context, 4);
      await page.goto(url);
      await openRow(page, TITLE);
      const peek = peekOf(page);
      const title = peek.getByLabel("Row title");
      await expect(title).toHaveValue(TITLE);
      await expect(peek.locator(".bn-editor")).toBeVisible({ timeout: 15_000 });
      // Positions are only comparable once the panel has finished sliding in.
      await peek.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));

      const names = ["Close peek", "Open in full page", "Switch peek mode", "Previous row", "Next row", "Copy link", "Favorite", "Row actions"];
      const xs = [];
      for (const name of names) xs.push(await x(peek.getByRole("button", { name, exact: true })));
      expect(xs).toEqual([...xs].sort((a, b) => a - b));
      const left = await x(peek);
      expect(xs[0]! - left).toBeLessThan(24);
      expect(xs[4]! - left).toBeLessThan(220);
      expect(left + 720 - xs[7]!).toBeLessThan(60);
      // The one divider sits between full page and the mode switcher, none before the arrows.
      await expect(peek.locator(".peek-bar__sep")).toHaveCount(1);
      const sepX = await x(peek.locator(".peek-bar__sep"));
      expect(sepX).toBeGreaterThan(xs[1]!);
      expect(sepX).toBeLessThan(xs[2]!);
      await shot(page, `desktop-${scheme}-peek-header`);

      const expand = peek.getByRole("button", { name: "Open in full page" });
      await expect(expand).toHaveAttribute("data-tip", /^Open in full page\n(⌘↵|Ctrl\+↵)$/);
      await expect(peek.getByRole("button", { name: "Close peek" })).toHaveAttribute("data-tip", "Close\nEsc");
      await expand.hover();
      await shot(page, `desktop-${scheme}-tooltip`);

      await page.keyboard.press("k");
      await expect(title).toHaveValue("Post 2");
      await page.keyboard.press("j");
      await expect(title).toHaveValue(TITLE);
      // With nothing focused the arrows step too.
      await title.evaluate(() => (document.activeElement as HTMLElement).blur());
      await page.keyboard.press("ArrowDown");
      await expect(title).toHaveValue("Post 4");
      await page.keyboard.press("k");
      await expect(title).toHaveValue(TITLE);
      await peek.getByRole("button", { name: "Switch peek mode" }).click();
      await expect(page.locator(".peek-mode-menu .menu-item")).toHaveText(["Side peek", "Center peek", "Full page", "New tab"]);
      await expect(page.getByRole("menuitemradio", { name: "Side peek" })).toHaveAttribute("aria-checked", "true");
      await shot(page, `desktop-${scheme}-mode-menu`);
      const popup = context.waitForEvent("page");
      await page.getByRole("menuitem", { name: "New tab" }).click();
      await (await popup).close();

      await choose(page, "Center peek");
      await expect(peek).toHaveClass(/peek--center/);
      const box = (await peek.boundingBox())!;
      expect(Math.abs(box.x - (1440 - box.x - box.width))).toBeLessThan(2);
      await shot(page, `desktop-${scheme}-center-peek`);
      // While editing, the same keys are text.
      await peek.locator(".bn-editor").click();
      await page.keyboard.type("jk");
      await expect(title).toHaveValue(TITLE);
      await expect(peek.locator(".bn-editor")).toContainText("jk");

      await peek.getByRole("button", { name: "Close peek" }).click();
      await openRow(page, "Post 1");
      await expect(peek).toHaveClass(/peek--center/);
      await page.mouse.click(box.x / 2, 400);
      await expect(peek).toHaveCount(0);
    });

    test("ArrowDown scrolls a long row instead of leaving it", async ({ page, context }) => {
      const { url } = await seed(context, 4);
      await page.goto(url);
      await openRow(page, TITLE);
      const peek = peekOf(page);
      const editor = peek.locator(".bn-editor");
      await editor.click({ timeout: 15_000 });
      for (let i = 0; i < 40; i++) await page.keyboard.press("Enter");
      await peek.getByRole("button", { name: "Close peek" }).click();
      await openRow(page, TITLE);
      await expect(editor).toBeVisible({ timeout: 15_000 });
      await expect.poll(() => peek.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(200);
      await expect(peek).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect.poll(() => peek.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
      await expect(peek.getByLabel("Row title")).toHaveValue(TITLE);
    });

    test("full page has Back to peek, which keeps the row and scroll; Full page mode is remembered", async ({ page, context }) => {
      const { url } = await seed(context, 30);
      await page.goto(url);
      await expect(page.locator(".t-row.t-body")).toHaveCount(30);
      await page.locator(".t-row.t-body").filter({ hasText: TITLE }).scrollIntoViewIfNeeded();
      await openRow(page, TITLE);
      const peek = peekOf(page);
      await expect(peek.getByLabel("Row title")).toHaveValue(TITLE);
      const scrolled = await scrollTop(page);
      expect(scrolled).toBeGreaterThan(100);
      const peekUrl = page.url();

      await page.keyboard.press("ControlOrMeta+Enter");
      const back = page.getByRole("button", { name: "Back to peek" });
      await expect(back).toBeVisible();
      await expect(peek).toHaveCount(0);
      expect(await x(back)).toBeLessThan(await x(page.locator(".crumbs")));
      expect((await x(back)) - (await x(page.locator(".topbar")))).toBeLessThan(20);
      await expect(page.locator(".crumbs")).toContainText("Event Planner");
      const editor = page.locator(".page-body .bn-editor");
      await editor.click({ timeout: 15_000 });
      await page.keyboard.press("Escape");
      await expect(back).toBeVisible();
      expect(page.url()).not.toBe(peekUrl);
      await shot(page, `desktop-${scheme}-full-page`);
      await expect(back).toHaveAttribute("data-tip", "Back to side peek");
      await expect(back).not.toHaveAttribute("title");
      await back.hover();
      await shot(page, `desktop-${scheme}-back-tooltip`);

      await back.click();
      await expect(peek.getByLabel("Row title")).toHaveValue(TITLE);
      expect(page.url()).toBe(peekUrl);
      await expect.poll(() => scrollTop(page)).toBe(scrolled);

      await choose(page, "Full page");
      await expect(back).toBeVisible();
      await page.locator(".crumbs a").filter({ hasText: "Event Planner" }).click();
      await page.locator(".t-row.t-body").filter({ hasText: TITLE }).scrollIntoViewIfNeeded();
      const before = await scrollTop(page);
      expect(before).toBeGreaterThan(100);
      await openRow(page, TITLE);
      await expect(back).toBeVisible();
      await expect(peek).toHaveCount(0);
      await back.click();
      await expect(peek.getByLabel("Row title")).toHaveValue(TITLE);
      await expect.poll(() => scrollTop(page)).toBe(before);
      // Going back does not change the view's choice.
      await peek.getByRole("button", { name: "Switch peek mode" }).click();
      await expect(page.getByRole("menuitemradio", { name: "Full page" })).toHaveAttribute("aria-checked", "true");
      await page.keyboard.press("Escape");
      await peek.getByRole("button", { name: "Close peek" }).click();
      await openRow(page, TITLE);
      await expect(back).toBeVisible();
    });
  });

  test.describe(`peek header, mobile ${scheme}`, () => {
    test.use({ ...iphone14, colorScheme: scheme });

    test("a row opens as a full page with a left back arrow and no peek controls", async ({ page, context }) => {
      const { url } = await seed(context, 3);
      await page.goto(url);
      await page.locator(".t-row.t-body").getByText(TITLE).tap();
      const peek = page.locator(".peek");
      await expect(peek.getByLabel("Row title")).toHaveValue(TITLE);
      await expect.poll(async () => (await peek.boundingBox())?.x).toBe(0);
      expect((await peek.boundingBox())!.width).toBe(390);
      expect(await x(peek.getByRole("button", { name: "Back", exact: true }))).toBeLessThan(12);
      await expect(peek.getByRole("button", { name: "Switch peek mode" })).toHaveCount(0);
      await expect(peek.locator(".bn-editor")).toBeVisible({ timeout: 15_000 });
      await shot(page, `mobile-${scheme}-row-page`);
      await peek.getByRole("button", { name: "Row actions" }).tap();
      await page.getByRole("menuitem", { name: "Open in full page" }).tap();
      await expect(page.locator(".collab-editor > .page-body")).toBeVisible();
      await expect(page.getByRole("button", { name: "Back", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Back to peek" })).toHaveCount(0);
      await expect(page.locator(".peek")).toHaveCount(0);
      await expect(page.locator(".sheet")).toHaveCount(0);
      await shot(page, `mobile-${scheme}-row-full`);
    });
  });
}
