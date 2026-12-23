import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, pixel7 } from "../helpers/mobile.ts";

const PARENT = "Gardening handbook";

async function openWorkspace(context: BrowserContext): Promise<string> {
  const user = await signIn(context, { email: uniqueEmail("cuj89"), name: "Mobile Searcher" });
  const headers = {
    Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
    "X-TN-Account": String(user.accountIndex),
    "X-TN-User": user.userId,
  };
  const api = `/api/v1/workspaces/${user.workspaceId}`;
  const ws = await context.request.get(api, { headers });
  const teamId = ((await ws.json()) as { teams: { id: string }[] }).teams[0]?.id;
  const create = async (title: string, parentPageId: string | null): Promise<string> => {
    const res = await context.request.post(`${api}/pages`, {
      headers,
      data: { teamId, parentPageId, afterId: null, title },
    });
    expect(res.ok()).toBe(true);
    return ((await res.json()) as { page: { id: string } }).page.id;
  };
  const parent = await create(PARENT, null);
  await create("Road plan", parent);
  await create("Road budget", parent);
  return `/u/${user.accountIndex}/w/${user.slug}`;
}

const palette = (page: Page) => page.getByRole("dialog", { name: "Search" });
const input = (page: Page) => palette(page).getByRole("combobox", { name: "Search" });
const box = async (target: Locator) => (await target.boundingBox())!;

/** Whether a tap `dy` px from the vertical centre of the element still lands on it. */
const hits = (target: Locator, dy: number) =>
  target.evaluate((el, offset) => {
    const rect = el.getBoundingClientRect();
    return document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2 + offset) === el;
  }, dy);

for (const [name, device] of [["Pixel 7", pixel7], ["iPhone 14", iphone14]] as const) {
  test.describe(`CUJ-89 mobile search, ${name}`, () => {
    test.use(device);

    test("the palette fills the screen, chips sit in one row and results read in lines", async ({ page, context }) => {
      test.setTimeout(60_000);
      await page.goto(await openWorkspace(context));
      await page.getByRole("button", { name: "Open sidebar" }).tap();
      await page.locator(".sidebar").getByRole("button", { name: /^Search/ }).tap();
      await expect(input(page)).toBeVisible();

      const view = await page.evaluate(() => ({ x: 0, y: 0, width: innerWidth, height: innerHeight }));
      await expect.poll(() => palette(page).boundingBox()).toEqual(view);
      await expect(palette(page).getByText("↵ Open")).toBeHidden();
      expect((await box(input(page))).height).toBeGreaterThanOrEqual(44);

      const chips = palette(page).getByRole("group", { name: "Search filters" }).getByRole("button");
      const tops = new Set<number>();
      for (const chip of await chips.all()) {
        await chip.scrollIntoViewIfNeeded();
        const { y, height } = await box(chip);
        tops.add(y);
        expect(height).toBeGreaterThanOrEqual(36);
        expect(await hits(chip, -21.5)).toBe(true);
        expect(await hits(chip, 21.5)).toBe(true);
      }
      expect(tops.size).toBe(1);

      await input(page).fill("road");
      const options = palette(page).getByRole("option");
      await expect(options).toHaveCount(2);
      for (const option of await options.all()) expect((await box(option)).height).toBeGreaterThanOrEqual(52);

      const first = options.first();
      const heading = await box(first.locator(".search-hit__title"));
      const parent = first.locator(".search-hit__parent");
      await expect(parent).toContainText(PARENT);
      await expect(first.locator(".search-hit__meta")).toBeHidden();
      expect((await box(parent)).y).toBeGreaterThanOrEqual(heading.y + heading.height);
      const cut = await first.locator(".search-hit__sub").evaluate((el) => el.scrollWidth > el.clientWidth);
      expect(cut).toBe(false);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
  });
}

test.describe("CUJ-89 search palette on desktop", () => {
  test.use({ viewport: { width: 1300, height: 850 } });

  test("the card stays centred, with its footer and one-line rows", async ({ page, context }) => {
    await page.goto(await openWorkspace(context));
    await expect(page.locator(".sidebar").getByRole("link", { name: PARENT })).toBeVisible();
    await page.keyboard.press("ControlOrMeta+k");
    await input(page).fill("road");
    await expect(palette(page).getByRole("option")).toHaveCount(2);

    const card = await box(palette(page));
    expect(card.width).toBeLessThanOrEqual(680);
    expect(card.x + card.width / 2).toBeCloseTo(650, 0);
    await expect(palette(page).getByText("↵ Open")).toBeVisible();
    const first = palette(page).getByRole("option").first();
    await expect(first.locator(".search-hit__top .search-hit__parent")).toContainText(PARENT);
    await expect(first.locator(".search-hit__meta")).toBeVisible();
  });
});
