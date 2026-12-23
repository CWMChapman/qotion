import { randomUUID } from "node:crypto";
import { type BrowserContext, type Page, expect, test } from "@playwright/test";
import { type SignedIn, signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test.use({ viewport: { width: 1300, height: 850 } });

const headersFor = (user: SignedIn) => ({
  Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
  "X-TN-Account": String(user.accountIndex),
  "X-TN-User": user.userId,
  "Idempotency-Key": randomUUID(),
});

interface Seeded {
  user: SignedIn;
  dueId: string;
}

/** A full-page database with a "Status" status property, a "Due" date and one row. */
async function seed(page: Page, context: BrowserContext): Promise<Seeded> {
  const user = await signIn(context, { email: uniqueEmail("cuj52"), name: "Keys Tester" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  await page.getByRole("button", { name: "New page in General" }).click();
  const editor = page.locator('.bn-editor[contenteditable="true"]');
  await expect(editor).toBeVisible({ timeout: 15_000 });
  await editor.click();
  await page.keyboard.type("/database");
  const created = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/collections") && r.ok());
  await page.getByRole("option", { name: /Full-page database/i }).first().click();
  const bundle = (await (await created).json()) as { collection: { id: string } };
  const base = `/api/v1/workspaces/${user.workspaceId}/collections/${bundle.collection.id}`;
  await expect(page.getByRole("tab", { name: "Table" })).toBeVisible();
  for (const [name, type] of [["Status", "status"], ["Due", "date"]]) {
    const added = await context.request.post(`${base}/properties`, { headers: headersFor(user), data: { name, type } });
    expect(added.ok(), await added.text()).toBe(true);
  }
  const res = await context.request.post(`${base}/rows`, { headers: headersFor(user), data: { props: {} } });
  expect(res.ok(), await res.text()).toBe(true);
  const loaded = (await (await context.request.get(base, { headers: headersFor(user) })).json()) as { properties: Array<{ def: { id: string; type: string } }> };
  await page.reload();
  await expect(page.locator(".t-row.t-body")).toHaveCount(1, { timeout: 15_000 });
  return { user, dueId: loaded.properties.find((p) => p.def.type === "date")?.def.id ?? "" };
}

const tools = (page: Page) => page.locator(".view-tools");
const addView = async (page: Page, type: "Table" | "Board" | "Calendar") => {
  await page.getByRole("button", { name: "Add view" }).click();
  await page.getByRole("menuitem", { name: type, exact: true }).click();
  await expect(page.getByRole("tab", { name: type, selected: true })).toBeVisible();
};
const tabMenu = async (page: Page, item: string) => {
  await page.getByRole("button", { name: "View actions", exact: true }).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
};

test.describe("CUJ-52 database toolbar keys, focus and anchoring", () => {
  test("focus never falls to the body after subpage, delete view, rename and search", async ({ page, context }) => {
    test.setTimeout(60_000);
    await seed(page, context);

    await tools(page).getByRole("button", { name: "More" }).click();
    const settings = page.getByRole("dialog", { name: "View settings" });
    await expect(settings.locator(".view-settings-row").first()).toContainText("Table");
    await settings.getByRole("menuitem", { name: "Property visibility" }).click();
    const toggle = settings.locator(".pv-toggle:not(:disabled)").first();
    await expect(toggle).toBeFocused();
    await page.mouse.move(0, 0);
    await expect(toggle).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await page.keyboard.press("Escape");

    await addView(page, "Board");
    const actions = page.getByRole("button", { name: "View actions", exact: true });
    await tabMenu(page, "Delete view");
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(actions).toBeFocused();
    await tabMenu(page, "Delete view");
    await page.getByRole("button", { name: "Delete view", exact: true }).click();
    await expect(page.getByRole("tab")).toHaveCount(1);
    await expect(actions).toBeFocused();

    await tabMenu(page, "Rename");
    await page.keyboard.type("Renamed");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("tab", { name: "Renamed" })).toBeFocused();

    const icon = tools(page).getByRole("button", { name: "Search" });
    await icon.click();
    const input = page.getByRole("textbox", { name: "Search this view" });
    await expect(input).toBeFocused();
    // Inline in the toolbar: it stays clear of the table's header row.
    await expect.poll(async () => (await input.boundingBox())?.width ?? 0).toBeGreaterThan(100);
    const box = await input.boundingBox();
    const head = await page.locator(".t-head").boundingBox();
    expect((box?.y ?? 999) + (box?.height ?? 0)).toBeLessThanOrEqual(head?.y ?? 0);
    await page.keyboard.press("Escape");
    await expect(icon).toBeFocused();
  });

  test("filter icon, group settings, view search keys and New after the date property is deleted", async ({ page, context }) => {
    test.setTimeout(90_000);
    const { user, dueId } = await seed(page, context);

    await tools(page).getByRole("button", { name: "Filter" }).click();
    await expect(page.getByRole("textbox", { name: "Filter by…" })).toBeVisible();
    await page.keyboard.press("Escape");

    await tools(page).getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: /^Group/ }).click();
    await page.getByRole("button", { name: "Group by property" }).click();
    await page.getByRole("menuitem", { name: "Status" }).click();
    const hide = page.getByRole("switch", { name: "Hide empty groups" });
    await expect(hide).toHaveAttribute("aria-checked", "false");
    await hide.click();
    await expect(hide).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Escape");

    const calendarMade = page.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/views") && r.ok());
    await addView(page, "Calendar");
    const calendarId = ((await (await calendarMade).json()) as { view: { config: { id: string } } }).view.config.id;
    const deleted = await context.request.delete(`/api/v1/workspaces/${user.workspaceId}/properties/${dueId}`, { headers: headersFor(user), data: {} });
    expect(deleted.ok(), await deleted.text()).toBe(true);
    await page.reload();
    await expect(page.getByText("Pick a date property to show the calendar")).toBeVisible();
    // The peek opens before the server answers, so wait for the answer before looking for a banner.
    const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/rows$/.test(r.url()));
    await tools(page).getByRole("button", { name: "New", exact: true }).click();
    const response = await posted;
    expect(response.ok(), await response.text()).toBe(true);
    expect(Object.keys((response.request().postDataJSON() as { props?: Record<string, unknown> }).props ?? {})).not.toContain(dueId);
    await expect(page.locator(".peek")).toBeVisible();
    await expect(page.locator(".db-notice")).toHaveCount(0);
    await page.locator(".peek").getByRole("button", { name: /Close/ }).first().click();

    // Enough views to fold some into "N more…", which then has a search box.
    for (let i = 0; i < 8; i++) {
      await page.getByRole("button", { name: "Add view" }).click();
      const made = page.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/views") && r.ok());
      await page.getByRole("menuitem", { name: "Board", exact: true }).click();
      await made;
    }
    await page.setViewportSize({ width: 900, height: 850 });
    await page.getByRole("button", { name: /more…$/ }).click();
    await page.getByRole("textbox", { name: "Search views" }).fill("Calendar");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("tab", { name: "Calendar", selected: true })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`[?&]v=${calendarId}`));
  });
});
