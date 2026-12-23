// Where a cover can be set: a database page and the row peek, with the peek's icon; and a
// cover change made offline reaching the server on reconnect.
import { randomUUID } from "node:crypto";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, pixel7 } from "../helpers/mobile.ts";

const TITLE = "Peeked row";

async function seed(context: BrowserContext): Promise<{ url: string }> {
  const user = await signIn(context, { email: uniqueEmail("cuj195"), name: "Cover Entry" });
  const base = `/api/v1/workspaces/${user.workspaceId}`;
  const headers = () => ({
    Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
    "X-TN-Account": String(user.accountIndex),
    "X-TN-User": user.userId,
    "X-TN-Mutation-Id": randomUUID(),
  });
  const post = async <T>(path: string, data: object): Promise<T> => {
    const res = await context.request.post(`${base}/${path}`, { headers: headers(), data });
    expect(res.ok(), await res.text()).toBe(true);
    return (await res.json()) as T;
  };
  const tree = (await (await context.request.get(`${base}/pages/tree`, { headers: headers() })).json()) as { teams: Array<{ id: string }> };
  const made = await post<{ collection: { id: string }; properties: Array<{ def: { id: string; type: string } }> }>("collections", {
    parent: { type: "team", teamId: tree.teams[0]?.id },
    inline: false,
    title: "Cover base",
  });
  const title = made.properties.find((p) => p.def.type === "title")?.def.id ?? "";
  await post(`collections/${made.collection.id}/rows`, { props: { [title]: [{ text: TITLE }] } });
  return { url: `/u/${user.accountIndex}/w/${user.slug}/p/${made.collection.id}` };
}

/** Runs `action` and waits for the page write it causes. */
async function written(page: Page, action: () => Promise<unknown>): Promise<void> {
  const saved = page.waitForResponse((r) => r.request().method() === "PATCH" && /\/pages\/[^/]+$/.test(r.url()) && r.ok());
  await action();
  await saved;
}

const dbCover = (page: Page) => page.locator(".page.mode-full > .page-cover");
const peek = (page: Page) => page.locator(".peek");
const tableRow = (page: Page) => page.locator(".t-row.t-body").filter({ hasText: TITLE });
const openRow = async (page: Page): Promise<void> => {
  await tableRow(page).hover();
  await tableRow(page).locator(".open-btn").click();
  await expect(peek(page).getByLabel("Row title")).toHaveValue(TITLE);
};

test.describe("CUJ-195 cover entry points, desktop", () => {
  test.use({ viewport: { width: 1300, height: 850 } });

  test("a database page takes a cover and keeps its icon over it", async ({ page, context }) => {
    const { url } = await seed(context);
    await page.goto(url);
    await page.locator(".db-header").hover();
    await written(page, () => page.getByRole("button", { name: "Add cover" }).click());
    await expect(dbCover(page).locator("[data-cover]")).toBeVisible();
    await expect(page.getByRole("button", { name: "Add cover" })).toHaveCount(0);
    await page.reload();
    await expect(dbCover(page).locator("[data-cover]")).toBeVisible();
  });

  test("the peek adds a cover and an icon, both kept after a reload and shown in the table", async ({ page, context }) => {
    const { url } = await seed(context);
    await page.goto(url);
    await openRow(page);
    await peek(page).locator(".peek-head").hover();
    await written(page, () => peek(page).getByRole("button", { name: "Add cover" }).click());
    await expect(peek(page).locator(".page-cover [data-cover]")).toBeVisible();
    await peek(page).locator(".peek-head").hover();
    await peek(page).getByRole("button", { name: "Add icon" }).click();
    await written(page, () => page.getByRole("dialog", { name: "Choose page icon" }).locator(".emoji-picker__btn").first().click());
    const icon = await peek(page).locator(".peek-icon").innerText();
    await expect(peek(page).getByRole("button", { name: "Add comment" })).toBeAttached();
    await page.reload();
    await expect(peek(page).locator(".peek-icon")).toHaveText(icon);
    await expect(peek(page).locator(".page-cover [data-cover]")).toBeVisible();
    await expect(tableRow(page).locator(".row-icon--emoji")).toHaveText(icon);
  });

  test("a gallery pick and a removal made offline are sent on reconnect", async ({ page, context }) => {
    const { url } = await seed(context);
    await page.goto(url);
    await page.locator(".db-header").hover();
    await written(page, () => page.getByRole("button", { name: "Add cover" }).click());

    await context.setOffline(true);
    await dbCover(page).hover();
    await page.getByRole("button", { name: "Change cover" }).click();
    await page.locator(".cover-picker").getByRole("button", { name: "Meadow" }).click();
    await expect(dbCover(page).locator('[data-cover="meadow"]')).toBeVisible();
    await written(page, () => context.setOffline(false));
    await page.reload();
    await expect(dbCover(page).locator('[data-cover="meadow"]')).toBeVisible();

    await context.setOffline(true);
    await dbCover(page).hover();
    await page.getByRole("button", { name: "Change cover" }).click();
    await page.locator(".cover-picker").getByRole("button", { name: "Remove" }).click();
    await expect(dbCover(page)).toHaveCount(0);
    await written(page, () => context.setOffline(false));
    await page.reload();
    await expect(page.getByRole("textbox", { name: "Page title" })).toHaveValue("Cover base");
    await expect(dbCover(page)).toHaveCount(0);
  });
});

for (const [device, profile] of Object.entries({ "Pixel 7": pixel7, "iPhone 14": iphone14 })) {
  test.describe(`CUJ-195 cover entry points on ${device}`, () => {
    test.use(profile);

    test("database header and peek offer Add cover", async ({ page, context }) => {
      const { url } = await seed(context);
      await page.goto(url);
      await written(page, () => page.getByRole("button", { name: "Add cover" }).tap());
      await expect(dbCover(page).locator("[data-cover]")).toBeVisible();
      await page.getByRole("button", { name: TITLE }).first().tap();
      await expect(peek(page).getByLabel("Row title")).toHaveValue(TITLE);
      await written(page, () => peek(page).getByRole("button", { name: "Add cover" }).tap());
      await expect(peek(page).locator(".page-cover [data-cover]")).toBeVisible();
      await peek(page).getByRole("button", { name: "Add comment" }).tap();
      // The phone's composer sheet, still open once everything has mounted.
      await expect(page.locator(".page-discussion__sheet")).toHaveCount(1);
      await expect(page.locator(".page-discussion__sheet")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    });
  });
}
