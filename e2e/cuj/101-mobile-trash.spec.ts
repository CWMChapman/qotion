// CUJ-101 Trash on mobile: long titles stay inside the screen, whole-row targets and 44px icon actions.
import { randomUUID } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, pixel7 } from "../helpers/mobile.ts";

const LONG = "Quarterlyplanningandretrospective".repeat(7).slice(0, 200);

async function openTrashWith(page: Page, title: string): Promise<void> {
  const user = await signIn(page.context(), { email: uniqueEmail("cuj101"), name: "Mobile Trasher" });
  const origin = new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin;
  const api = `/api/v1/workspaces/${user.workspaceId}`;
  const headers = () => ({
    Origin: origin,
    "X-TN-Account": String(user.accountIndex),
    "X-TN-User": user.userId,
    "X-TN-Mutation-Id": randomUUID(),
  });
  const ws = await page.request.get(api, { headers: headers() });
  const teamId = ((await ws.json()) as { teams: { id: string }[] }).teams[0]?.id;
  const created = await page.request.post(`${api}/pages`, {
    headers: headers(),
    data: { teamId, parentPageId: null, afterId: null, title },
  });
  expect(created.ok()).toBe(true);
  const id = ((await created.json()) as { page: { id: string } }).page.id;
  const trashed = await page.request.post(`${api}/pages/${id}/trash`, { headers: headers(), data: {} });
  expect(trashed.ok()).toBe(true);
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}/trash`);
}

const rows = (page: Page) => page.locator(".trash-panel__row");
const box = async (target: Locator) => (await target.boundingBox())!;

for (const [name, device] of [["Pixel 7", pixel7], ["iPhone 14", iphone14]] as const) {
  test.describe(`CUJ-101 mobile trash, ${name}`, () => {
    test.use(device);

    test("a long title fits, the actions are 44px and restore removes the row", async ({ page }) => {
      await openTrashWith(page, LONG);
      await expect(rows(page)).toHaveCount(1);

      const width = await page.evaluate(() => innerWidth);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      const panel = page.locator(".trash-panel");
      expect(await panel.evaluate((el) => el.parentElement!.scrollWidth - el.parentElement!.clientWidth)).toBe(0);
      const title = await box(page.locator(".trash-panel__title"));
      expect(title.x).toBeGreaterThanOrEqual(0);
      expect(title.x + title.width).toBeLessThanOrEqual(width);

      const row = await box(rows(page));
      expect(row.height).toBeGreaterThanOrEqual(56);
      expect(row.y).toBeLessThanOrEqual(200);
      expect((await box(page.locator(".trash-panel__search"))).height).toBeGreaterThanOrEqual(44);

      const restore = page.getByRole("button", { name: /^Restore / });
      for (const button of [restore, page.getByRole("button", { name: /^Delete forever / })]) {
        const size = await box(button);
        expect(size.width).toBeGreaterThanOrEqual(44);
        expect(size.height).toBeGreaterThanOrEqual(44);
        expect(size.x + size.width).toBeLessThanOrEqual(width);
      }
      await restore.tap();
      await expect(rows(page)).toHaveCount(0);
    });
  });
}

test.describe("CUJ-101 trash on desktop", () => {
  test.use({ viewport: { width: 1300, height: 850 } });

  test("keeps text buttons and the large heading", async ({ page }) => {
    await openTrashWith(page, "Desktop page");
    await expect(page.getByRole("button", { name: "Restore Desktop page" })).toHaveText("Restore");
    await expect(page.getByRole("button", { name: "Delete forever Desktop page" })).toHaveText("Delete forever");
    await expect(page.locator(".trash-panel__heading")).toHaveCSS("font-size", "28px");
    await expect(page.locator(".trash-panel")).toHaveCSS("padding-top", "72px");
  });
});
