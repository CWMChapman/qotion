import { randomUUID } from "node:crypto";
import { type BrowserContext, type Page, expect, test } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test.use({ viewport: { width: 1300, height: 950 }, timezoneId: "Asia/Kolkata" });

/**
 * A full-page database with a "Due" date and one row. The default value is what the importer writes for a Notion
 * date-time that names no zone: 12:30 PM in the browser's zone.
 */
async function seed(page: Page, context: BrowserContext, value: object = { start: "2026-12-01T07:00:00.000Z" }): Promise<void> {
  const user = await signIn(context, { email: uniqueEmail("cuj123"), name: "Date Tester" });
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
  const made = await post<{ collection: { id: string } }>("collections", { parent: { type: "team", teamId: tree.teams[0]?.id }, inline: false, title: "Dates base" });
  const collection = made.collection.id;
  const added = await post<{ property: { def: { id: string } } }>(`collections/${collection}/properties`, { name: "Due", type: "date", config: {} });
  await post(`collections/${collection}/rows`, { props: { [added.property.def.id]: value } });
  // A property added over REST starts hidden: show it in the table.
  const got = await context.request.get(`${base}/collections/${collection}`, { headers: headers() });
  const view = ((await got.json()) as { views: Array<{ version: number; config: { id: string; visible: string[] } }> }).views[0];
  if (view === undefined) throw new Error("the database has no view");
  const shown = await context.request.put(`${base}/views/${view.config.id}`, {
    headers: { ...headers(), "If-Match": String(view.version) },
    data: { config: { ...view.config, visible: [...new Set([...view.config.visible, added.property.def.id])] } },
  });
  expect(shown.ok(), await shown.text()).toBe(true);
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}/p/${collection}`);
  await expect(page.locator(".t-row.t-body")).toHaveCount(1, { timeout: 20_000 });
}

const cell = (page: Page) => page.locator(".t-row.t-body .t-cell").filter({ hasText: "2026" });
const picker = (page: Page) => page.locator(".date-picker");
const dayButton = (page: Page, n: number) => picker(page).locator(".dp-day:not(.out)").getByText(String(n), { exact: true });

/** Runs `act` and waits for the row write it causes, so a reload cannot outrun it. */
async function saved(page: Page, act: () => Promise<void>): Promise<void> {
  const response = page.waitForResponse((r) => r.request().method() === "PATCH" && r.url().includes("/rows/"));
  await act();
  expect((await response).ok()).toBe(true);
}

test("CUJ-123 a date-time shows in the viewer's zone and keeps its time when the day changes", async ({ page, context }) => {
  await seed(page, context);
  await expect(cell(page)).toContainText("December 1, 2026 12:30 PM");
  await cell(page).click();
  await saved(page, () => dayButton(page, 3).click());
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(cell(page)).toContainText("December 3, 2026 12:30 PM");
});

test("CUJ-123 time and end date can be added, edited and removed", async ({ page, context }) => {
  await seed(page, context, { start: "2026-12-01" });
  await cell(page).click();
  await saved(page, () => picker(page).getByRole("switch", { name: "Include time" }).click());
  await picker(page).getByRole("textbox", { name: "Start time" }).fill("3:15 PM");
  await saved(page, () => page.keyboard.press("Enter"));
  await page.reload();
  await expect(cell(page)).toContainText("December 1, 2026 3:15 PM");

  await cell(page).click();
  await saved(page, () => picker(page).getByRole("switch", { name: "End date" }).click());
  await saved(page, () => dayButton(page, 4).click());
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(cell(page)).toContainText("December 1, 2026 3:15 PM → December 4, 2026 3:15 PM");

  await cell(page).click();
  await saved(page, () => picker(page).getByRole("switch", { name: "End date" }).click());
  await saved(page, () => picker(page).getByRole("switch", { name: "Include time" }).click());
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(cell(page)).toHaveText("December 1, 2026");
});
