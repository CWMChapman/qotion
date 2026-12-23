// CUJ 5: the Relation property between two databases: two-way links, the other side, filter, sort, undo, access.
import { randomUUID } from "node:crypto";
import { type BrowserContext, type Locator, type Page, devices, expect, test } from "@playwright/test";
import { type Db, cell, header, makeDb, pick, rowProp, rows, saved, title, titles } from "./cuj05-helpers.ts";

test.use({ actionTimeout: 20_000, timezoneId: "America/Los_Angeles" });
test.describe.configure({ timeout: 180_000 });

const editor = (page: Page) => page.locator(".relation-editor");

/** A second database in the same workspace, optionally in a private team the member is not in. */
async function otherDb(context: BrowserContext, db: Db, opts: { closed?: boolean } = {}) {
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
  const row = async (text: string) => (await call<{ row: { id: string } }>(`${base}/collections/${id}/rows`, { props: { [name]: title(text) } })).row.id;
  return { id, row, url: db.url.replace(db.collection, id) };
}

async function link(page: Page, value: Locator, name: string): Promise<void> {
  if (!(await editor(page).isVisible())) await value.locator(".editable").click();
  const stored = saved(page, "PATCH", /\/rows\//);
  await editor(page).locator("button.menu-item").filter({ hasText: name }).click();
  await stored;
}

const rowCell = async (page: Page, column: string, text: string): Promise<Locator> => {
  await expect.poll(() => titles(page), { timeout: 30_000 }).toContain(text);
  return cell(page, column, (await titles(page)).indexOf(text));
};

test.describe("desktop", () => {
  test.use({ viewport: { width: 1600, height: 900 } });

  test("link rows both ways, unlink, filter, sort, open, delete and undo", async ({ browser, page, context }) => {
    const db = await makeDb(browser, context);
    const projects = await otherDb(context, db);
    const alpha = await projects.row("alpha");
    await projects.row("beta");
    const name = db.ids["Name"] ?? "";
    const first = await db.row({ [name]: title("r1") });
    await db.row({ [name]: title("r2") });
    await page.goto(db.url);
    await expect(rows(page)).toHaveCount(2, { timeout: 30_000 });
    const other = await db.second();
    await expect(rows(other)).toHaveCount(2, { timeout: 30_000 });

    await page.getByRole("button", { name: "+ Property" }).click();
    await page.locator(".prop-editor__type-menu").getByRole("button", { name: "Relation", exact: true }).click();
    const added = saved(page, "POST", /\/properties/);
    await page.getByRole("list", { name: "Databases" }).getByRole("button", { name: "Projects" }).click();
    await added;
    await expect(header(page, "Projects")).toBeVisible();

    await header(page, "Projects").click();
    await page.getByRole("menuitem", { name: "Edit property" }).click();
    const paired = saved(page, "PUT", /\/properties\//);
    await page.getByRole("checkbox", { name: "Two-way relation" }).click();
    await paired;
    await page.keyboard.press("Escape");

    await link(page, await rowCell(page, "Projects", "r1"), "alpha");
    await link(page, await rowCell(page, "Projects", "r1"), "beta");
    await page.keyboard.press("Escape");
    await expect(await rowCell(page, "Projects", "r1")).toContainText("alpha");
    await expect(await rowCell(other, "Projects", "r1")).toContainText("beta", { timeout: 30_000 });

    // The other side shows the property named after this database, live.
    await other.goto(projects.url.replace(/^\/u\/\d+\//, /^\/u\/\d+\//.exec(new URL(other.url()).pathname)?.[0] ?? ""));
    await expect(await rowCell(other, "Core props", "alpha")).toContainText("r1", { timeout: 30_000 });

    await page.goto(db.rowUrl(first));
    const value = rowProp(page, "Projects");
    await expect(value).toContainText("alpha", { timeout: 30_000 });
    await value.locator(".editable").click({ position: { x: 2, y: 2 } });
    const removed = saved(page, "PATCH", /\/rows\//);
    await editor(page).getByRole("button", { name: "Remove alpha" }).click();
    await removed;
    await page.keyboard.press("Escape");
    await expect(await rowCell(other, "Core props", "alpha")).not.toContainText("r1", { timeout: 30_000 });

    // Filter "contains beta", then sort.
    await page.goto(db.url);
    await expect(rows(page)).toHaveCount(2, { timeout: 30_000 });
    await page.locator(".view-tools").getByRole("button", { name: "Filter" }).click();
    await expect(page.locator(".filter-bar")).toBeVisible();
    const add = page.locator(".popover").getByRole("menuitem", { name: "Projects", exact: true });
    if (!(await add.isVisible())) await page.locator(".filter-bar").getByRole("button", { name: "Filter", exact: true }).click();
    await add.click();
    await expect(page.locator(".rule-edit")).toContainText("contains");
    const filtered = saved(page, "PUT", /\/views\//);
    await pick(page, "Page", "beta");
    await filtered;
    await expect.poll(() => titles(page), { timeout: 20_000 }).toEqual(["r1"]);
    const cleared = saved(page, "PUT", /\/views\//);
    await page.getByRole("button", { name: "Remove rule" }).click();
    await cleared;
    await expect(rows(page)).toHaveCount(2);
    await page.keyboard.press("Escape");
    await header(page, "Projects").click();
    const sorted = saved(page, "PUT", /\/views\//);
    await page.getByRole("menuitem", { name: "Sort descending" }).click();
    await sorted;
    await expect.poll(() => titles(page)).toEqual(["r1", "r2"]);

    await (await rowCell(page, "Projects", "r1")).getByRole("link", { name: "beta" }).click();
    await expect(page).not.toHaveURL(new RegExp(`${db.collection}$`));
    await expect(page.getByText("beta").first()).toBeVisible();
    await page.goto(db.url);

    await header(page, "Projects").click();
    await page.getByRole("menuitem", { name: "Delete property" }).click();
    const gone = saved(page, "DELETE", /\/properties\//);
    await page.getByRole("dialog", { name: "Delete property?" }).getByRole("button", { name: "Delete" }).click();
    await gone;
    await expect(header(page, "Projects")).toHaveCount(0);
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(header(page, "Projects")).toBeVisible({ timeout: 10_000 });
    await expect(await rowCell(page, "Projects", "r1")).toContainText("beta", { timeout: 30_000 });
    expect(alpha).not.toBe("");
    await other.context().close();
  });

  test("a member without access to the linked database sees no titles and keeps the links", async ({ browser, page, context }) => {
    const db = await makeDb(browser, context);
    const secret = await otherDb(context, db, { closed: true });
    const target = await secret.row("classified");
    await db.add("Linked", "relation", { targetCollectionId: secret.id, limit: "no_limit", pair: null });
    await db.add("Note", "text");
    const first = await db.row({ [db.ids["Name"] ?? ""]: title("r1"), [db.ids["Linked"] ?? ""]: [target] });
    await page.goto(db.url);
    await expect(await cell(page, "Linked")).toContainText("classified", { timeout: 30_000 });
    const other = await db.second();
    await expect(await cell(other, "Linked")).toContainText("1 page you can't access", { timeout: 30_000 });
    await expect(other.getByText("classified")).toHaveCount(0);

    await (await cell(other, "Note")).locator(".editable").click();
    const noted = saved(other, "PATCH", /\/rows\//);
    await other.keyboard.type("hello");
    await other.keyboard.press("Enter");
    await noted;
    await (await cell(other, "Linked")).locator(".editable").click();
    await expect(editor(other)).toContainText("1 page you can't access");
    await other.keyboard.press("Escape");
    await page.goto(db.rowUrl(first));
    await expect(rowProp(page, "Linked")).toContainText("classified", { timeout: 30_000 });
    await other.context().close();
  });
});

test.describe("phone", () => {
  const { viewport, userAgent, hasTouch, isMobile, deviceScaleFactor } = devices["iPhone 14"];
  test.use({ userAgent, hasTouch, isMobile, deviceScaleFactor, viewport: { ...viewport, width: 390, height: 844 } });

  test("a page is linked from a bottom sheet on the row page", async ({ browser, page, context }) => {
    const db = await makeDb(browser, context);
    const projects = await otherDb(context, db);
    await projects.row("alpha");
    await db.add("Linked", "relation", { targetCollectionId: projects.id, limit: "no_limit", pair: null });
    const row = await db.row({ [db.ids["Name"] ?? ""]: title("r1") });
    await page.goto(db.rowUrl(row));
    await rowProp(page, "Linked").locator(".editable").tap();
    await expect(page.locator(".popover--sheet.relation-editor")).toBeVisible();
    const stored = saved(page, "PATCH", /\/rows\//);
    await editor(page).locator("button.menu-item").filter({ hasText: "alpha" }).tap();
    await stored;
    await page.screenshot({ path: `${test.info().outputDir}/relation-sheet.png` });
    await page.reload();
    await expect(rowProp(page, "Linked")).toContainText("alpha", { timeout: 30_000 });
  });
});
