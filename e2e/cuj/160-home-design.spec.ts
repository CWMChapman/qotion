import { expect, test, devices } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = devices["iPhone 14"];
const iphone14 = { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch };

const left = (locator: Locator) => locator.evaluate((el) => el.getBoundingClientRect().left);
const contentLeft = (locator: Locator) =>
  locator.evaluate((el) => el.getBoundingClientRect().left + parseFloat(getComputedStyle(el).paddingLeft));

/** Creates a titled page through the API and visits it, which records it in recents. */
async function visitNewPage(page: Page, user: SignedIn, title: string): Promise<string> {
  const headers = {
    Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
    "X-TN-Account": String(user.accountIndex),
    "X-TN-User": user.userId,
  };
  const request = page.context().request;
  const base = `/api/v1/workspaces/${user.workspaceId}/pages`;
  const tree = (await (await request.get(`${base}/tree`, { headers })).json()) as { teams: Array<{ id: string }> };
  const res = await request.post(base, {
    headers: { ...headers, "X-TN-Mutation-Id": crypto.randomUUID() },
    data: { teamId: tree.teams[0]?.id, parentPageId: null, afterId: null, title },
  });
  expect(res.ok(), await res.text()).toBe(true);
  const body = (await res.json()) as { page: { id: string } };
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}/p/${body.page.id}`);
  await expect(page.getByLabel("Page title")).toHaveValue(title);
  await expect
    .poll(() => page.evaluate((id) => Object.entries(localStorage).some(([k, v]) => k.startsWith("tn:v1:recents:") && String(v).includes(id)), body.page.id))
    .toBe(true);
  return body.page.id;
}

for (const [device, options] of [
  ["desktop", { viewport: { width: 1280, height: 850 } }],
  ["iPhone 14", iphone14],
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`CUJ-160 home, ${device}, ${scheme}`, () => {
      test.use({ ...options, colorScheme: scheme });

      test("a new user gets one left edge and a way to get started, then recent cards", async ({ page }) => {
        const user = await signIn(page.context(), { email: uniqueEmail("cuj160"), name: "Home Tester" });
        const home = `/u/${user.accountIndex}/w/${user.slug}`;
        await page.clock.install({ time: new Date(2026, 11, 10, 14, 0) });
        await page.goto(home);
        const greeting = page.locator("h1.home-greeting");
        await expect(greeting).toHaveText("Good afternoon");
        await expect(page.getByText("Get started")).toBeVisible();
        await expect(page.locator(".home-start__row")).toHaveCount(4);
        await expect(page.getByText("Recently visited")).toHaveCount(0);
        const edge = await left(greeting);
        expect(Math.abs(edge - (await contentLeft(page.locator(".home"))))).toBeLessThanOrEqual(1);
        expect(Math.abs(edge - (await left(page.locator(".home-section-label"))))).toBeLessThanOrEqual(1);
        await expect(greeting).not.toHaveCSS("text-align", "center");

        await page.clock.setSystemTime(new Date());
        const ids: string[] = [];
        for (const title of ["Alpha", "Bravo", "Charlie"]) ids.push(await visitNewPage(page, user, title));
        await page.goto(home);
        await page.reload();
        await expect(page.locator(".home-card-title")).toHaveText(["Charlie", "Bravo", "Alpha"]);
        for (const meta of await page.locator(".home-card__meta").all()) await expect(meta).toHaveText(/ago|Just now/);
        await expect(page.getByText("Get started")).toHaveCount(0);
        expect(Math.abs((await left(greeting)) - (await left(page.locator(".home-section-label"))))).toBeLessThanOrEqual(1);
        expect(Math.abs((await left(greeting)) - (await left(page.locator(".home-card").first())))).toBeLessThanOrEqual(1);
        await page.screenshot({ path: `test-results/design-160-161/home-${device}-${scheme}.png` });
        await page.getByRole("link", { name: /^Bravo, visited/ }).click();
        await expect(page.getByLabel("Page title")).toHaveValue("Bravo");

        const trashed = await page.context().request.post(
          `/api/v1/workspaces/${user.workspaceId}/pages/${ids[0]}/trash`,
          {
            headers: {
              Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
              "X-TN-Account": String(user.accountIndex),
              "X-TN-User": user.userId,
              "X-TN-Mutation-Id": crypto.randomUUID(),
            },
            data: {},
          },
        );
        expect(trashed.ok(), await trashed.text()).toBe(true);
        await page.goto(home);
        await page.reload();
        await expect(page.locator(".home-card-title")).toHaveText(["Bravo", "Charlie"]);
      });
    });
  }
}

test.describe("CUJ-160 home, overflowing row", () => {
  test.use({ viewport: { width: 1280, height: 850 } });

  test("holds eight cards, fades at the right edge and scrolls with the arrow", async ({ page }) => {
    const user = await signIn(page.context(), { email: uniqueEmail("cuj160many"), name: "Home Tester" });
    for (let i = 1; i <= 8; i++) await visitNewPage(page, user, `Page ${i}`);
    await visitNewPage(page, user, "A much longer title that wraps onto two lines");
    await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);

    const row = page.locator(".home-cards");
    await expect(page.locator(".home-card")).toHaveCount(8);
    expect(await row.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    await expect(row).toHaveClass(/home-cards--fade/);
    await page.screenshot({ path: "test-results/design-160-161/home-desktop-many.png" });
    // Meta lines share one baseline whatever the title's height, and the row bleeds to the page's right edge.
    const bottoms = await page.locator(".home-card__meta").evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().bottom)));
    expect(new Set(bottoms).size).toBe(1);
    const right = (el: Element) => el.getBoundingClientRect().right;
    expect(Math.abs((await row.evaluate(right)) - (await page.locator(".home").evaluate(right)))).toBeLessThanOrEqual(1);
    await row.hover();
    await page.getByRole("button", { name: "Scroll right" }).click();
    await expect.poll(() => row.evaluate((el) => el.scrollLeft)).toBeGreaterThan(100);
    await expect(page.getByRole("button", { name: "Scroll left" })).toBeVisible();
  });
});
