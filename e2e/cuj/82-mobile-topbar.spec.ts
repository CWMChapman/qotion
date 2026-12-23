import { randomUUID } from "node:crypto";
import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, openDrawer, pixel7 } from "../helpers/mobile.ts";
import { seedMember } from "../helpers/seed.ts";

const origin = new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin;

async function createWorkspace(context: BrowserContext, user: SignedIn, name: string): Promise<{ slug: string }> {
  const res = await context.request.post("/api/v1/workspaces", {
    headers: {
      Origin: origin,
      "X-TN-Account": String(user.accountIndex),
      "X-TN-User": user.userId,
      "X-TN-Mutation-Id": randomUUID(),
    },
    data: { name },
  });
  expect(res.ok(), await res.text()).toBe(true);
  return ((await res.json()) as { workspace: { slug: string } }).workspace;
}

/** A parent page holding "Child page one", which is long enough to scroll. */
async function seedPages(page: Page, context: BrowserContext) {
  const user = await signIn(context, { email: uniqueEmail("cuj82"), name: "Top Bar" });
  const workspace = await createWorkspace(context, user, `Bar ${randomUUID().slice(0, 6)}`);
  const base = `/u/${user.accountIndex}/w/${workspace.slug}`;
  await page.goto(base);
  await expect(page.locator(".scroller")).toBeVisible();
  await openDrawer(page);
  await page.locator(".sidebar").getByRole("button", { name: "New page in General" }).tap();
  await page.waitForURL(/\/p\//);
  const parentUrl = page.url();
  await page.locator(".page-title").fill("Parent page");
  await expect(page.locator(".sidebar a", { hasText: "Parent page" })).toHaveCount(1);
  return { workspace, base, parentUrl };
}

const box = async (target: Locator) => (await target.boundingBox())!;

async function expectTargets(page: Page, names: string[]): Promise<void> {
  const boxes = [];
  for (const name of names) {
    const button = page.locator(".topbar").getByRole("button", { name });
    await expect(button).toBeVisible();
    boxes.push(await box(button));
  }
  boxes.sort((a, b) => a.x - b.x);
  for (const [i, b] of boxes.entries()) {
    expect(b.width).toBeGreaterThanOrEqual(44);
    expect(b.height).toBeGreaterThanOrEqual(44);
    const next = boxes[i + 1];
    if (next !== undefined) expect(next.x - (b.x + b.width)).toBeGreaterThanOrEqual(4);
  }
}

for (const [name, device] of [["Pixel 7", pixel7], ["iPhone 14", iphone14]] as const) {
  test.describe(`CUJ-82 mobile top bar, ${name}`, () => {
    test.use(device);

    test("44px targets, back, current page only and the scroll hairline", async ({ page, context }) => {
      test.setTimeout(60_000);
      const { base, parentUrl } = await seedPages(page, context);
      const back = page.locator(".topbar").getByRole("button", { name: "Back" });

      await page.goto(base);
      await expect(page.locator(".sb-open-btn")).toBeVisible();
      await expect(back).toHaveCount(0);

      // Home, then the parent from the drawer, then a sub-page.
      await openDrawer(page);
      await page.locator(".sidebar").getByRole("link", { name: "Parent page" }).first().tap();
      await page.waitForURL(parentUrl);
      const row = page.locator(".sidebar .sb-page", { hasText: "Parent page" }).first();
      await expect(page.locator(".app")).toHaveClass(/sb-closed/);
      await openDrawer(page);
      await row.getByRole("button", { name: "Add sub-page in Parent page" }).tap();
      await expect.poll(() => page.url()).not.toBe(parentUrl);
      await page.locator(".page-title").fill("Child page one");
      await expect(page.locator(".sidebar a", { hasText: "Child page one" })).toHaveCount(1);

      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 844 });
        const crumb = page.locator(".topbar .crumb:visible");
        await expect(crumb).toHaveCount(1);
        await expect(crumb).toContainText("Child page one");
        expect((await box(crumb)).width).toBeGreaterThanOrEqual(120);
        await expectTargets(page, ["Back", "Page actions"]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      }
      await expect(page.locator(".topbar .page-header__edited")).toBeHidden();

      const bar = page.locator(".topbar");
      await expect(bar).not.toHaveClass(/topbar--scrolled/);
      await page.locator(".scroller").evaluate((el) => {
        el.firstElementChild!.setAttribute("style", "min-height: 3000px");
        el.scrollTop = 200;
      });
      await expect(bar).toHaveClass(/topbar--scrolled/);

      // Back walks up: the parent, then Home.
      await back.tap();
      await expect.poll(() => page.url()).toBe(parentUrl);
      await back.tap();
      await expect.poll(() => new URL(page.url()).pathname).toBe(base);
    });

    test("no Back on a fresh load, one Back to Home", async ({ page, context }) => {
      const { base, parentUrl } = await seedPages(page, context);
      const back = page.locator(".topbar").getByRole("button", { name: "Back" });
      await page.goto(base);
      await expect(page.locator(".sb-open-btn")).toBeVisible();
      await expect(back).toHaveCount(0);

      // A corrupt stored value is discarded instead of crashing the bar.
      await page.evaluate(() => sessionStorage.setItem("tn:v1:nav-depth", '{"current":"x","byKey":null}'));
      await openDrawer(page);
      await page.locator(".sidebar").getByRole("link", { name: "Parent page" }).first().tap();
      await page.waitForURL(parentUrl);
      await expect(back).toBeVisible();
      expect((await box(back)).width).toBeGreaterThanOrEqual(44);
      await back.tap();
      await expect.poll(() => new URL(page.url()).pathname).toBe(base);
      await expect(back).toHaveCount(0);
    });
  });
}

test.describe("CUJ-82 mobile top bar, remote editor", () => {
  test.use(pixel7);

  test("no presence avatar or Edited text in the bar", async ({ page, context, browser }) => {
    test.setTimeout(60_000);
    const { workspace, parentUrl } = await seedPages(page, context);
    const email = uniqueEmail("cuj82b");
    await seedMember(context.request, { workspaceSlug: workspace.slug, email, name: "Remote Editor", role: "member" });
    const other = await browser.newContext();
    const b = await signIn(other, { email, name: "Remote Editor" });
    const pageB = await other.newPage();
    await pageB.goto(parentUrl.replace(/\/u\/\d+\//, `/u/${b.accountIndex}/`));
    await expect(page.locator(".topbar .presence-avatar")).toHaveCount(1);
    await expect(page.locator(".topbar .presence-avatar")).toBeHidden();
    await expect(page.locator(".topbar .page-header__edited")).toBeHidden();
    await other.close();
  });
});

test.describe("CUJ-82 desktop top bar is unchanged", () => {
  test.use({ viewport: { width: 1300, height: 850 } });

  test("45px bar, all three crumbs, no Back and no hairline", async ({ page, context }) => {
    const user = await signIn(context, { email: uniqueEmail("cuj82d"), name: "Desk" });
    await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
    await page.locator(".sidebar [aria-label='New page']:visible").first().click();
    await page.waitForURL(/\/p\//);
    const parentUrl = page.url();
    await page.locator(".page-title").fill("Parent page");
    const row = page.locator(".sidebar .sb-page", { hasText: "Parent page" }).first();
    await row.hover();
    await row.getByRole("button", { name: "Add sub-page in Parent page" }).click();
    await expect.poll(() => page.url()).not.toBe(parentUrl);
    const bar = page.locator(".topbar");
    await expect(bar.locator(".crumb:visible")).toHaveCount(3);
    expect((await box(bar)).height).toBe(45);
    await expect(bar.getByRole("button", { name: "Back" })).toHaveCount(0);
    await expect(bar.getByRole("button", { name: "Favorite" })).toBeVisible();
    await expect(bar.locator(".page-header__edited")).toBeVisible();
    await page.locator(".scroller").evaluate((el) => {
      el.firstElementChild!.setAttribute("style", "min-height: 3000px");
      el.scrollTop = 200;
    });
    await expect(bar).toHaveClass(/topbar--scrolled/);
    expect(await bar.evaluate((el) => getComputedStyle(el).boxShadow)).toBe("none");
  });
});
