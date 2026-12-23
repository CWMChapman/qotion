// 22.7: no "+ Property" in a List view's toolbar. 34.2: the phone view pill keeps a 44px hit area while searching.
// 36.17: no raw error code reaches the screen offline.
import { randomUUID } from "node:crypto";
import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, pixel7 } from "../helpers/mobile.ts";

async function seed(context: BrowserContext, view: { name: string; type: "list" | "calendar" }) {
  const user = await signIn(context, { email: uniqueEmail("cuj194"), name: "Pill Tester" });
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
  const made = await post<{ collection: { id: string }; properties: Array<{ def: { id: string; type: string } }> }>("collections", {
    parent: { type: "team", teamId: tree.teams[0]?.id },
    inline: false,
    title: "Pill base",
  });
  const id = made.collection.id;
  const title = made.properties.find((p) => p.def.type === "title")?.def.id ?? "";
  const due = await post<{ property: { def: { id: string } } }>(`collections/${id}/properties`, { name: "Due", type: "date" });
  const config = view.type === "calendar" ? { visible: [title], calendarBy: due.property.def.id } : { visible: [title] };
  await post(`collections/${id}/views`, { ...view, config });
  return `/u/${user.accountIndex}/w/${user.slug}/p/${id}`;
}

test.describe("desktop", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("a List view's toolbar has no + Property button", async ({ page, context }) => {
    await page.goto(await seed(context, { name: "Rows", type: "list" }));
    await page.getByRole("tab", { name: "Rows" }).click();
    await expect(page.getByRole("tab", { name: "Rows" })).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".view-bar").getByRole("button", { name: "Filter" })).toBeVisible();
    await expect(page.getByRole("button", { name: "+ Property" })).toHaveCount(0);
  });

  test("the page menu and Activity show words, not error codes, when offline", async ({ page, context }) => {
    const user = await signIn(context, { email: uniqueEmail("cuj194o"), name: "Offline Tester" });
    await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
    await page.getByRole("button", { name: "New page in General" }).click();
    await page.waitForURL(/\/p\//);
    await page.locator(".page-title").fill("Raw page");
    await page.keyboard.press("Enter");
    await page.waitForLoadState("networkidle");
    await context.setOffline(true);
    await expect(page.locator(".offline-indicator")).toBeVisible();

    await page.getByRole("button", { name: "Page actions" }).click();
    await expect(page.getByRole("menuitem", { name: "Default notifications" })).toBeVisible();
    await page.getByRole("menuitem", { name: "Watch page" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "You're offline" })).toBeVisible();
    await expect(page.locator("body")).not.toContainText(/OFFLINE_|NETWORK/);

    await page.getByRole("menuitem", { name: "Activity" }).click();
    await expect(page.getByRole("dialog").filter({ hasText: "You're offline" })).toBeVisible();
    await expect(page.locator("body")).not.toContainText(/OFFLINE_|NETWORK/);
  });
});

/** The points of the pill's 44px square (centred on its box) that a tap would not give to the pill. */
function misses(page: Page) {
  return page.locator(".view-pill").evaluate((pill) => {
    const box = pill.getBoundingClientRect();
    const out: string[] = [];
    // The icon-only pill is round, so the probes stay inside a 44px circle.
    for (const [dx, dy] of [[0, 0], [-21, 0], [21, 0], [0, -21], [0, 21], [-15, -15], [15, -15], [-15, 15], [15, 15]] as const) {
      const hit = document.elementFromPoint(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy);
      if (hit === null || !pill.contains(hit)) out.push(`${dx},${dy}: ${hit?.className.toString() ?? "none"}`);
    }
    return out;
  });
}

for (const [name, device] of [["Pixel 7", pixel7], ["iPhone 14", iphone14]] as const) {
  test.describe(name, () => {
    test.use(device);

    test("the view pill is tappable over 44px, also while searching the database", async ({ page, context }) => {
      await page.goto(await seed(context, { name: "Calendar", type: "calendar" }));
      await page.locator(".view-pill").tap();
      await page.getByRole("button", { name: "Calendar", exact: true }).last().tap();
      await expect(page.locator(".view-pill")).toContainText("Calendar");
      expect(await misses(page)).toEqual([]);

      await page.locator(".view-bar").getByRole("button", { name: "Search", exact: true }).tap();
      await expect(page.getByLabel("Search this view")).toBeFocused();
      await page.waitForLoadState("networkidle");
      expect(await misses(page)).toEqual([]);
    });
  });
}
