// CUJ 5: the Rollup property over a relation: add it from the UI, live recompute, filter, sort, undo, access, phone.
import { randomUUID } from "node:crypto";
import { type BrowserContext, type Page, devices, expect, test } from "@playwright/test";
import { type Db, cell, header, makeDb, pick, rowProp, rows, saved, title, titles } from "./cuj05-helpers.ts";

test.use({ actionTimeout: 20_000, timezoneId: "America/Los_Angeles" });
test.describe.configure({ timeout: 180_000 });

/** A second database with a Number property "Hours", optionally in a private team the member is not in. */
async function sourceDb(context: BrowserContext, db: Db, opts: { closed?: boolean } = {}) {
  const origin = new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin;
  const headers = () => ({ Origin: origin, "X-TN-Account": String(db.a.accountIndex), "X-TN-User": db.a.userId, "X-TN-Mutation-Id": randomUUID(), "Idempotency-Key": randomUUID() });
  const call = async <T>(path: string, data?: object): Promise<T> => {
    const res = data === undefined ? await context.request.get(path, { headers: headers() }) : await context.request.post(path, { headers: headers(), data });
    expect(res.ok(), `${path}: ${await res.text()}`).toBe(true);
    return (await res.json()) as T;
  };
  const slug = /\/w\/([^/]+)\//.exec(db.url)?.[1];
  const { workspaces } = await call<{ workspaces: Array<{ id: string; slug: string }> }>("/api/v1/workspaces");
  const base = `/api/v1/workspaces/${workspaces.find((w) => w.slug === slug)?.id}`;
  const teamId = opts.closed
    ? (await call<{ team: { id: string } }>(`${base}/teams`, { name: "Closed", visibility: "private" })).team.id
    : (await call<{ teams: Array<{ id: string }> }>(`${base}/pages/tree`)).teams[0]?.id;
  const made = await call<{ collection: { id: string }; properties: Array<{ def: { id: string; type: string } }> }>(`${base}/collections`, {
    parent: { type: "team", teamId },
    inline: false,
    title: "Projects",
  });
  const id = made.collection.id;
  const name = made.properties.find((p) => p.def.type === "title")?.def.id ?? "";
  const hours = (await call<{ property: { def: { id: string } } }>(`${base}/collections/${id}/properties`, { name: "Hours", type: "number", config: { format: "number" } })).property.def.id;
  const row = async (text: string, value: number) =>
    (await call<{ row: { id: string } }>(`${base}/collections/${id}/rows`, { props: { [name]: title(text), [hours]: value } })).row.id;
  return { id, hours, row, url: db.url.replace(db.collection, id) };
}

/** Two linked rows (2 and 3 hours) on r1, one (10) on r2, behind a relation called "Projects". */
async function seedLinked(context: BrowserContext, db: Db, opts: { closed?: boolean } = {}) {
  const source = await sourceDb(context, db, opts);
  const [alpha, beta, gamma] = [await source.row("alpha", 2), await source.row("beta", 3), await source.row("gamma", 10)];
  const relation = await db.add("Projects", "relation", { targetCollectionId: source.id, limit: "no_limit", pair: null });
  const name = db.ids["Name"] ?? "";
  const first = await db.row({ [name]: title("r1"), [relation]: [alpha, beta] });
  await db.row({ [name]: title("r2"), [relation]: [gamma] });
  return { source, relation, first };
}

async function addRollup(page: Page, name: string, [property, calculate]: [string, string]): Promise<void> {
  await page.getByRole("button", { name: "+ Property" }).click();
  await page.getByRole("textbox", { name: "New property name" }).fill(name);
  await page.locator(".prop-editor__type-menu").getByRole("button", { name: "Rollup", exact: true }).click();
  await pick(page, "Relation", "Projects");
  await pick(page, "Rollup property", property);
  const added = saved(page, "POST", /\/properties/);
  const shown = saved(page, "PUT", /\/views\//);
  await pick(page, "Calculate", calculate);
  await added;
  await shown;
  await expect(header(page, name)).toBeVisible();
}

const column = async (page: Page, name: string, row: string) => {
  await expect.poll(() => titles(page), { timeout: 30_000 }).toContain(row);
  return cell(page, name, (await titles(page)).indexOf(row));
};

test.describe("desktop", () => {
  test.use({ viewport: { width: 1600, height: 900 } });

  test("count and sum follow the linked rows live, filter, sort, stay read-only and survive delete and undo", async ({ browser, page, context }) => {
    const db = await makeDb(browser, context);
    const { source } = await seedLinked(context, db);
    await page.goto(db.url);
    await expect(rows(page)).toHaveCount(2, { timeout: 30_000 });
    await addRollup(page, "Count", ["Name", "Count all"]);
    await addRollup(page, "Total", ["Hours", "Sum"]);
    await expect(await column(page, "Count", "r1")).toHaveText("2", { timeout: 30_000 });
    await expect(await column(page, "Total", "r1")).toHaveText("5", { timeout: 30_000 });
    await expect(await column(page, "Total", "r2")).toHaveText("10");

    // Not editable: no editor opens.
    await (await column(page, "Total", "r1")).click();
    await expect((await column(page, "Total", "r1")).locator("input, textarea")).toHaveCount(0);

    // The second member edits a linked row; the sum follows without a reload.
    const other = await db.second();
    await expect(await column(other, "Total", "r1")).toHaveText("5", { timeout: 30_000 });
    const beside = await other.context().newPage();
    await beside.goto(source.url.replace(/^\/u\/\d+\//, /^\/u\/\d+\//.exec(new URL(other.url()).pathname)?.[0] ?? ""));
    await (await column(beside, "Hours", "alpha")).locator(".editable").click();
    const stored = saved(beside, "PATCH", /\/rows\//);
    await beside.keyboard.press("ControlOrMeta+a");
    await beside.keyboard.type("20");
    await beside.keyboard.press("Enter");
    await stored;
    await expect(await column(page, "Total", "r1")).toHaveText("23", { timeout: 30_000 });
    await expect(await column(other, "Total", "r1")).toHaveText("23", { timeout: 30_000 });
    await beside.close();

    // Unlink drops the count.
    await (await column(page, "Projects", "r1")).locator(".editable").click({ position: { x: 2, y: 2 } });
    const removed = saved(page, "PATCH", /\/rows\//);
    await page.locator(".relation-editor").getByRole("button", { name: "Remove alpha" }).click();
    await removed;
    await page.keyboard.press("Escape");
    await expect(await column(page, "Count", "r1")).toHaveText("1", { timeout: 30_000 });
    await expect(await column(page, "Total", "r1")).toHaveText("3");

    // Filter Total > 5, then sort by it.
    await page.locator(".view-tools").getByRole("button", { name: "Filter" }).click();
    await expect(page.locator(".filter-bar")).toBeVisible();
    const add = page.locator(".popover").getByRole("menuitem", { name: "Total", exact: true });
    if (!(await add.isVisible())) await page.locator(".filter-bar").getByRole("button", { name: "Filter", exact: true }).click();
    await add.click();
    await pick(page, "Condition", ">");
    const filtered = saved(page, "PUT", /\/views\//);
    await page.locator(".rule-edit input").fill("5");
    await page.keyboard.press("Enter");
    await filtered;
    await expect.poll(() => titles(page), { timeout: 20_000 }).toEqual(["r2"]);
    const cleared = saved(page, "PUT", /\/views\//);
    await page.getByRole("button", { name: "Remove rule" }).click();
    await cleared;
    await expect(rows(page)).toHaveCount(2);
    await page.keyboard.press("Escape");
    await header(page, "Total").click();
    const sorted = saved(page, "PUT", /\/views\//);
    await page.getByRole("menuitem", { name: "Sort descending" }).click();
    await sorted;
    await expect.poll(() => titles(page)).toEqual(["r2", "r1"]);
    await page.screenshot({ path: `${test.info().outputDir}/rollup-table.png` });

    await header(page, "Total").click();
    await page.getByRole("menuitem", { name: "Delete property" }).click();
    const gone = saved(page, "DELETE", /\/properties\//);
    await page.getByRole("dialog", { name: "Delete property?" }).getByRole("button", { name: "Delete" }).click();
    await gone;
    await expect(header(page, "Total")).toHaveCount(0);
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(header(page, "Total")).toBeVisible({ timeout: 10_000 });
    // The restored sort moves r1 once the values arrive, so the cell is looked up again on each try.
    await expect(async () => expect(await (await column(page, "Total", "r1")).innerText()).toBe("3")).toPass({ timeout: 30_000 });
    await other.context().close();
  });

  test("a member without access to the linked database sees an empty rollup", async ({ browser, page, context }) => {
    const db = await makeDb(browser, context);
    const { source, relation } = await seedLinked(context, db, { closed: true });
    await db.add("Total", "rollup", { rollupVersion: 1, relationPropertyId: relation, targetPropertyId: source.hours, function: "sum" });
    await page.goto(db.url);
    await expect(await column(page, "Total", "r1")).toHaveText("5", { timeout: 30_000 });
    const other = await db.second();
    await expect(await column(other, "Projects", "r1")).toContainText("you can't access", { timeout: 30_000 });
    await expect(await column(other, "Total", "r1")).toHaveText("");
    await other.context().close();
  });
});

test.describe("phone", () => {
  const { viewport, userAgent, hasTouch, isMobile, deviceScaleFactor } = devices["iPhone 14"];
  test.use({ userAgent, hasTouch, isMobile, deviceScaleFactor, viewport: { ...viewport, width: 390, height: 844 } });

  test("a rollup reads on the row page and does not open an editor", async ({ browser, page, context }) => {
    const db = await makeDb(browser, context);
    const { source, relation, first } = await seedLinked(context, db);
    await db.add("Total", "rollup", { rollupVersion: 1, relationPropertyId: relation, targetPropertyId: source.hours, function: "sum" });
    await page.goto(db.rowUrl(first));
    const total = rowProp(page, "Total").locator(".row-prop-value");
    await expect(total).toBeVisible({ timeout: 30_000 });
    await expect(total).toHaveText("5");
    await total.tap();
    await expect(rowProp(page, "Total").locator("input, textarea")).toHaveCount(0);
    await expect(page.locator(".popover--sheet")).toHaveCount(0);
    await page.screenshot({ path: `${test.info().outputDir}/rollup-row.png` });
  });
});
