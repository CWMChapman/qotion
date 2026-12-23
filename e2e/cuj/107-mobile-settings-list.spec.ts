import { randomUUID } from "node:crypto";
import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, openDrawer, pixel7 } from "../helpers/mobile.ts";

/** A signed-in user and one database page to open Settings from. */
async function seed(context: BrowserContext) {
  const user = await signIn(context, { email: uniqueEmail("cuj107"), name: "List Tester" });
  const headers = {
    Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
    "X-TN-Account": String(user.accountIndex),
    "X-TN-User": user.userId,
  };
  const api = `/api/v1/workspaces/${user.workspaceId}`;
  const tree = (await (await context.request.get(`${api}/pages/tree`, { headers })).json()) as { teams: Array<{ id: string }> };
  const res = await context.request.post(`${api}/collections`, {
    headers: { ...headers, "X-TN-Mutation-Id": randomUUID() },
    data: { parent: { type: "team", teamId: tree.teams[0]?.id }, inline: false, title: "Settings origin" },
  });
  expect(res.ok(), await res.text()).toBe(true);
  const { collection } = (await res.json()) as { collection: { id: string } };
  const base = `/u/${user.accountIndex}/w/${user.slug}`;
  return { base, page: `${base}/p/${collection.id}` };
}

const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name, exact: true });
const rows = (page: Page) => page.locator(".settings__row");

for (const [name, device] of [["Pixel 7", pixel7], ["iPhone 14", iphone14]] as const) {
  test.describe(`CUJ-107 mobile settings opens on the list, ${name}`, () => {
    test.use(device);

    test("drawer to list, into a section, back, then close to the page", async ({ page, context }) => {
      const seeded = await seed(context);
      await page.goto(seeded.page);
      await openDrawer(page);
      await page.locator(".sidebar").getByRole("link", { name: "Settings", exact: true }).tap();

      await expect(page).toHaveURL(`${seeded.base}/settings`);
      await expect(heading(page, "Settings")).toBeVisible();
      await expect(rows(page).first()).toBeVisible();
      await expect(page.getByRole("group", { name: "Workspace" })).toBeVisible();

      await rows(page).filter({ hasText: "Appearance" }).tap();
      await expect(page).toHaveURL(`${seeded.base}/settings/appearance`);
      await expect(heading(page, "Appearance")).toBeVisible();

      await page.getByRole("button", { name: "Back to settings" }).tap();
      await expect(page).toHaveURL(`${seeded.base}/settings`);
      await expect(rows(page).first()).toBeVisible();

      await page.getByRole("button", { name: "Close settings" }).tap();
      await expect(page).toHaveURL(seeded.page);
      await expect(page.locator(".settings-sheet")).toHaveCount(0);
    });

    test("a deep link opens its section, with Back to the list", async ({ page, context }) => {
      const { base } = await seed(context);
      await page.goto(`${base}/settings/notifications`);
      await expect(heading(page, "Notifications")).toBeVisible();
      await expect(rows(page)).toHaveCount(0);

      await page.getByRole("button", { name: "Back to settings" }).tap();
      await expect(page).toHaveURL(`${base}/settings`);
      await expect(rows(page).first()).toBeVisible();
    });
  });
}

test("CUJ-107 desktop keeps the left nav and opens on Appearance", async ({ page, context }) => {
  const seeded = await seed(context);
  await page.goto(seeded.page);
  await page.locator(".sidebar").getByRole("link", { name: "Settings", exact: true }).click();

  await expect(page).toHaveURL(`${seeded.base}/settings/appearance`);
  const dialog = page.getByRole("dialog", { name: "Appearance" });
  await expect(dialog.getByRole("navigation", { name: "Settings sections" })).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
});
