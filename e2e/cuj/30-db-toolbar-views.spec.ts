import { randomUUID } from "node:crypto";
import { type BrowserContext, type Page, expect, test } from "@playwright/test";
import { type SignedIn, signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test.use({ viewport: { width: 1300, height: 850 } });

async function post(context: BrowserContext, user: SignedIn, call: { path: string; data: object }): Promise<void> {
  const { path, data } = call;
  const origin = new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin;
  const res = await context.request.post(`/api/v1/workspaces/${user.workspaceId}/${path}`, {
    headers: { Origin: origin, "X-TN-Account": String(user.accountIndex), "X-TN-User": user.userId, "Idempotency-Key": randomUUID() },
    data,
  });
  expect(res.ok(), await res.text()).toBe(true);
}

/** A full-page database with an "Venue" select (plus a date and a few texts) and three rows, two of them "Maple Hall". */
async function seed(page: Page, context: BrowserContext): Promise<void> {
  const user = await signIn(context, { email: uniqueEmail("cuj30"), name: "Views Tester" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  await page.getByRole("button", { name: "New page in General" }).click();
  const editor = page.locator('.bn-editor[contenteditable="true"]');
  await expect(editor).toBeVisible({ timeout: 15_000 });
  await editor.click();
  await page.keyboard.type("/database");
  const created = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/collections") && r.ok());
  await page.getByRole("option", { name: /Full-page database/i }).first().click();
  const bundle = (await (await created).json()) as { collection: { id: string } };
  const base = `collections/${bundle.collection.id}`;
  const station = randomUUID();
  const options = [{ id: station, name: "Maple Hall", color: "blue" }, { id: randomUUID(), name: "Other", color: "red" }];
  const appRes = await context.request.get(`/api/v1/workspaces/${user.workspaceId}/${base}`, {
    headers: { "X-TN-Account": String(user.accountIndex), "X-TN-User": user.userId },
  });
  expect(appRes.ok()).toBe(true);
  await post(context, user, { path: `${base}/properties`, data: { name: "Venue", type: "select", config: { options } } });
  for (const name of ["Due", "Host", "Area", "Notes"]) await post(context, user, { path: `${base}/properties`, data: { name, type: name === "Due" ? "date" : "text" } });
  const after = (await (
    await context.request.get(`/api/v1/workspaces/${user.workspaceId}/${base}`, { headers: { "X-TN-Account": String(user.accountIndex), "X-TN-User": user.userId } })
  ).json()) as { properties: Array<{ def: { id: string; name: string } }> };
  const appId = after.properties.find((p) => p.def.name === "Venue")?.def.id ?? "";
  await post(context, user, { path: `${base}/rows`, data: { props: { [appId]: station } } });
  await post(context, user, { path: `${base}/rows`, data: { props: {} } });
  await post(context, user, { path: `${base}/rows`, data: { props: {} } });
  await page.reload();
  await expect(page.locator(".t-row.t-body")).toHaveCount(3);
}

const headers = (page: Page) => page.locator(".t-head .t-hname");
const tools = (page: Page) => page.locator(".view-tools");
const addView = async (page: Page, type: "Table" | "Board") => {
  await page.getByRole("button", { name: "Add view" }).click();
  await page.getByRole("menuitem", { name: type, exact: true }).click();
};
const tabMenu = async (page: Page, item: string) => {
  await page.getByRole("button", { name: "View actions", exact: true }).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
};

const frames = (page: Page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
/** Adds tabs, then narrows the window until one overflows: several stay shown with little slack, so any width taken from the tabs changes what fits. */
async function overflowTabs(page: Page) {
  for (let i = 0; i < 3; i++) {
    const before = await page.getByRole("tab").count();
    await addView(page, "Table");
    await expect(page.getByRole("tab")).toHaveCount(before + 1);
  }
  const more = page.getByRole("button", { name: /\d+ more…/ });
  for (let width = 1300; width >= 800 && (await more.count()) === 0; width -= 20) {
    await page.setViewportSize({ width, height: 850 });
    await frames(page);
  }
  await expect(more).toBeVisible();
  return more;
}

test.describe("CUJ-30 database toolbar and views", () => {
  test("view settings, new views, rename, tab chrome and search", async ({ page, context }) => {
    test.setTimeout(60_000);
    await seed(page, context);
    await expect(page.getByRole("button", { name: "Automations" })).toHaveCount(0);

    await addView(page, "Table");
    await expect(page.getByRole("tab").last()).toHaveText("Table");
    await expect(page.getByRole("tab", { selected: true })).toHaveText("Table");
    await expect.poll(() => headers(page).count()).toBeGreaterThan(5);

    await tools(page).getByRole("button", { name: "More" }).click();
    await page.getByRole("menuitem", { name: "Property visibility" }).click();
    await expect(headers(page).filter({ hasText: /^Venue$/ })).toHaveCount(1);
    await page.getByRole("button", { name: "Hide Venue", exact: true }).click();
    await expect(headers(page).filter({ hasText: /^Venue$/ })).toHaveCount(0);
    await page.keyboard.press("Escape");

    await addView(page, "Board");
    await expect(page.getByRole("tab").last()).toHaveText("Board");
    await expect(page.getByRole("tab").first()).toHaveText("Table");

    await tabMenu(page, "Rename");
    await page.keyboard.type("Board X");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("tab", { name: "Board X", exact: true })).toBeVisible();

    const label = await page.getByRole("tab", { name: "Board X" }).locator("span").boundingBox();
    const plus = await page.getByRole("button", { name: "Add view" }).boundingBox();
    expect(Math.abs((label?.y ?? 0) + (label?.height ?? 0) / 2 - ((plus?.y ?? 0) + (plus?.height ?? 0) / 2))).toBeLessThanOrEqual(3);

    await overflowTabs(page);
    expect(await page.getByRole("tab").count()).toBeGreaterThan(2);
    await tools(page).getByRole("button", { name: "Search" }).click();
    const search = page.getByRole("textbox", { name: "Search this view" });
    await expect(search).toBeFocused();

    // A typed query must not leave the search box open once the focus has left.
    await search.fill("zzz");
    await expect(page.locator(".t-row.t-body")).toHaveCount(0);
    await page.getByRole("button", { name: "Add view" }).focus();
    await expect(search).toHaveCount(0);
    await expect(tools(page).getByRole("button", { name: "Search" })).toHaveClass(/accent/);
    await tools(page).getByRole("button", { name: "Search" }).click();
    await expect(search).toHaveValue("zzz");
    await page.keyboard.press("Escape");
    await expect(page.locator(".t-row.t-body")).toHaveCount(3);
    await page.setViewportSize({ width: 1300, height: 850 });

    await tabMenu(page, "Rename");
    await page.keyboard.type("L".repeat(70));
    await page.keyboard.press("Enter");
    const long = page.getByRole("tab", { name: "L".repeat(70) });
    await expect(long).toBeVisible();
    expect((await long.boundingBox())?.width).toBeLessThanOrEqual(210);
    await expect(page.getByRole("button", { name: "Add view" })).toBeInViewport();

    const actions = page.getByRole("button", { name: "View actions", exact: true });
    await actions.click();
    await expect(actions).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByRole("menuitem", { name: "Copy link to view" })).toBeVisible();
    await page.getByRole("menuitem", { name: "Edit view" }).click();
    await expect(page.getByRole("textbox", { name: "View name" })).toHaveValue("L".repeat(70));
  });

  test("filter picks a property and a value without native selects; sort popover sits under its chip", async ({ page, context }) => {
    await seed(page, context);
    await tools(page).getByRole("button", { name: "Filter" }).click();
    const bar = page.locator(".filter-bar");
    await expect(page.getByRole("textbox", { name: "Filter by…" })).toBeVisible();
    await page.getByRole("menuitem", { name: "Venue", exact: true }).click();
    await page.locator(".rules").getByRole("button", { name: "Option", exact: true }).click();
    await page.getByRole("menuitem", { name: "Maple Hall" }).click();
    await expect(page.locator(".t-row.t-body")).toHaveCount(1);
    await expect(page.locator(".rules select")).toHaveCount(0);
    await page.keyboard.press("Escape");

    const chip = bar.getByRole("button", { name: /^Sort/ });
    await chip.click();
    const chipBox = await chip.boundingBox();
    const popBox = await page.locator(".popover").boundingBox();
    expect(Math.abs((popBox?.x ?? 0) - (chipBox?.x ?? 0))).toBeLessThanOrEqual(20);
  });

  test("drag-to-reorder desktop view tabs and overflow menu rows persists across reload", async ({ page, context }) => {
    test.setTimeout(60_000);
    await seed(page, context);
    await addView(page, "Board");
    const tabs = page.getByRole("tab");
    // The database's own first view is named "Table".
    await expect(tabs).toHaveText(["Table", "Board"]);

    const firstBox = await tabs.nth(0).boundingBox();
    const boardBox = await tabs.nth(1).boundingBox();
    if (firstBox === null || boardBox === null) throw new Error("missing tab boxes");
    const moveRes = page.waitForResponse((r) => r.request().method() === "POST" && /\/views\/.*\/move$/.test(r.url()) && r.ok());
    await page.mouse.move(boardBox.x + boardBox.width / 2, boardBox.y + boardBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(firstBox.x + 4, firstBox.y + firstBox.height / 2, { steps: 8 });
    await page.mouse.up();
    await moveRes;
    await expect(tabs).toHaveText(["Board", "Table"]);

    // overflowTabs adds three more "Table" views after the last one: Board, Table, Table, Table, Table.
    const more = await overflowTabs(page);
    await more.click();
    const pop = page.locator(".popover.view-more");
    await expect(pop).toBeVisible();
    const items = pop.locator(".view-more-row [role=menuitem]");
    await expect(items).toHaveText(["Board", "Table", "Table", "Table", "Table"]);
    await expect(pop.locator(".reorder-handle")).toHaveCount(5);
    const overflowMove = page.waitForResponse((r) => r.request().method() === "POST" && /\/views\/.*\/move$/.test(r.url()) && r.ok());
    await items.nth(1).focus();
    await page.keyboard.press("Alt+ArrowUp");
    await overflowMove;
    await expect(items).toHaveText(["Table", "Board", "Table", "Table", "Table"]);

    await page.setViewportSize({ width: 1300, height: 850 });
    await page.reload();
    await expect(tabs.nth(0)).toHaveText("Table");
    await expect(tabs.nth(1)).toHaveText("Board");
  });
});
