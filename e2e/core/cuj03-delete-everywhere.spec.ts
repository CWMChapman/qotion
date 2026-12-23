// CUJ-3: delete page / row / database removes it everywhere, live for a second member; restore;
// delete forever. Single-user trash flows are in e2e/cuj/20, 25, 40, 53, 77 and are not repeated here.
import { randomBytes, randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { Browser, BrowserContext, Locator, Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { seedMember } from "../helpers/seed.ts";
import { bearerTransport, callTool, newClient } from "../helpers/mcp.ts";

const check = expect.configure({ soft: true, timeout: 15_000 });
const origin = new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin;
const sidebar = (page: Page): Locator => page.getByRole("navigation", { name: "Sidebar" });
const sbRow = (page: Page, id: string): Locator => sidebar(page).locator(`.sb-row[data-page-id="${id}"]`);
const banner = (page: Page): Locator => page.getByRole("region", { name: "Trashed page notice" });
const palette = (page: Page): Locator => page.getByRole("dialog", { name: "Search" });
const BODY = ".ProseMirror[contenteditable=true]";

interface World {
  a: SignedIn;
  b: SignedIn;
  pageA: Page;
  pageB: Page;
  contextB: BrowserContext;
  wsId: string;
  slug: string;
  teamId: string;
  tag: string;
}
const headers = (u: SignedIn): Record<string, string> => ({
  Origin: origin,
  "X-TN-Account": String(u.accountIndex),
  "X-TN-User": u.userId,
  "X-TN-Mutation-Id": randomUUID(),
});
async function post<T>(w: World, path: string, data: object): Promise<T> {
  const res = await w.pageA.request.post(`/api/v1/workspaces/${w.wsId}${path}`, { headers: headers(w.a), data });
  expect(res.ok(), `${path} ${res.status()} ${await res.text()}`).toBe(true);
  return (await res.json()) as T;
}
async function world(pageA: Page, browser: Browser): Promise<World> {
  await pageA.setViewportSize({ width: 1300, height: 850 });
  const tag = randomBytes(3).toString("hex");
  const a = await signIn(pageA.context(), { email: uniqueEmail("core03a"), name: "Alice Delete" });
  const res = await pageA.request.post("/api/v1/workspaces", { headers: headers(a), data: { name: `Del ${tag}` } });
  expect(res.ok()).toBe(true);
  const { workspace } = (await res.json()) as { workspace: { id: string; slug: string } };
  const email = uniqueEmail("core03b");
  await seedMember(pageA.request, { workspaceSlug: workspace.slug, email, name: "Bob Watcher", role: "member" });
  const contextB = await browser.newContext({ viewport: { width: 1300, height: 850 } });
  const b = await signIn(contextB, { email, name: "Bob Watcher" });
  const pageB = await contextB.newPage();
  const tree = await pageA.request.get(`/api/v1/workspaces/${workspace.id}/pages/tree`, { headers: headers(a) });
  const teamId = ((await tree.json()) as { teams: Array<{ id: string }> }).teams[0]?.id ?? "";
  return { a, b, pageA, pageB, contextB, wsId: workspace.id, slug: workspace.slug, teamId, tag };
}

const home = (w: World, u: SignedIn): string => `/u/${u.accountIndex}/w/${w.slug}`;
const urlOf = (w: World, u: SignedIn, id: string): string => `${home(w, u)}/p/${id}`;

async function addPage(w: World, title: string, parentPageId: string | null = null): Promise<string> {
  const data = { teamId: w.teamId, parentPageId, afterId: null, title };
  return (await post<{ page: { id: string } }>(w, "/pages", data)).page.id;
}

/** B creates a read token in Settings; MCP then sees exactly what B may see. */
async function mcpFor(w: World) {
  const page = await w.contextB.newPage();
  await page.goto(`${home(w, w.b)}/settings/api-tokens`);
  await page.getByRole("button", { name: "New token" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill("core03");
  await dialog.getByRole("button", { name: "Create token" }).click();
  const token = (await dialog.locator(".token-dialog__secret").textContent()) ?? "";
  await page.close();
  const client = newClient();
  await client.connect(bearerTransport(token));
  const search = async (query: string): Promise<string> =>
    JSON.stringify((await callTool(client, "search", { query, workspace_id: w.wsId }))["results"]);
  const fetch = (id: string): Promise<string> =>
    callTool(client, "fetch", { id }).then((r) => JSON.stringify(r), (e: Error) => `ERROR ${e.message}`);
  return { client, search, fetch };
}

/**
 * Options naming `title`: first as the palette shows them when reopened and the query typed (it keeps the last
 * query), then after clearing it, which forces a fresh server answer. The two labels separate a stale
 * client list from a server that still returns the page.
 */
async function expectSearch(page: Page, title: string, { count, label }: { count: number; label: string }): Promise<void> {
  await page.keyboard.press("ControlOrMeta+k");
  const input = palette(page).getByRole("combobox", { name: "Search" });
  const hits = palette(page).getByRole("option", { name: new RegExp(title) });
  await input.fill(title);
  await page.waitForTimeout(2_500);
  await check(hits, `${label} (palette as reopened)`).toHaveCount(count, { timeout: 3_000 });
  await input.fill("");
  await page.waitForTimeout(500);
  await input.fill(title);
  await page.waitForTimeout(2_500);
  await check(hits, `${label} (fresh query)`).toHaveCount(count);
  await page.keyboard.press("Escape");
  await check(palette(page)).toHaveCount(0);
}

async function trashFromSidebar(page: Page, id: string): Promise<void> {
  await sbRow(page, id).hover();
  await sbRow(page, id).getByRole("button", { name: /^Actions for/ }).click();
  await page.getByRole("menuitem", { name: "Move to Trash" }).click();
}

async function openTrash(page: Page): Promise<void> {
  await sidebar(page).getByRole("link", { name: "Trash", exact: true }).click();
  await expect(page.getByRole("searchbox", { name: "Search trash" })).toBeVisible();
}

async function restore(page: Page, title: string): Promise<void> {
  await openTrash(page);
  await page.getByRole("button", { name: `Restore ${title}`, exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Restored" }).first()).toBeVisible();
}

async function deleteForever(page: Page, title: string): Promise<void> {
  await openTrash(page);
  await page.getByRole("button", { name: `Delete forever ${title}`, exact: true }).click();
  await page.getByRole("dialog", { name: "Delete forever?" }).getByRole("button", { name: "Delete forever" }).click();
  await check(page.getByRole("button", { name: `Delete forever ${title}`, exact: true })).toHaveCount(0);
}
async function expectGone(page: Page, url: string, { title, label }: { title: string; label: string }): Promise<void> {
  await page.goto(url);
  await check(page.getByText(/not found|doesn't exist|was deleted/i).first(), `${label}: not-found state`).toBeVisible();
  await check(page.getByRole("main").getByText(title), `${label}: no old title`).toHaveCount(0);
}
test.describe("core CUJ-3 delete everywhere", () => {
  test.setTimeout(240_000);
  test("page with child and comment: gone for a second member, restored, then deleted forever", async ({ page, browser }) => {
    const w = await world(page, browser);
    const parentT = `Doomed${w.tag}`;
    const childT = `Offspring${w.tag}`;
    const parent = await addPage(w, parentT);
    const child = await addPage(w, childT, parent);
    const host = await addPage(w, `Host${w.tag}`);
    await page.goto(urlOf(w, w.a, parent));
    await page.locator(".topbar").getByRole("button", { name: "Comments", exact: true }).click();
    const composer = page.getByRole("textbox", { name: "Comment on this page" });
    await composer.fill(`keep me ${w.tag}`);
    await composer.press("Enter");
    await expect(page.locator(".comments-panel .comments-body")).toContainText(`keep me ${w.tag}`);
    const B = w.pageB;
    await B.goto(urlOf(w, w.b, host));
    await sidebar(B).getByRole("button", { name: `Expand ${parentT}`, exact: true }).click();
    await expect(sbRow(B, child)).toBeVisible();
    const childTab = await w.contextB.newPage();
    await childTab.goto(urlOf(w, w.b, child));
    await expect(childTab.getByLabel("Page title")).toHaveValue(childT);
    const mcp = await mcpFor(w);
    await expect.poll(() => mcp.search(parentT), { timeout: 20_000 }).toContain(parentT);
    await expectSearch(B, parentT, { count: 1, label: "control: search finds it before delete" });
    await trashFromSidebar(page, parent);
    await check(sbRow(B, parent), "B sidebar parent removed live").toHaveCount(0);
    await check(sbRow(B, child), "B sidebar child removed live").toHaveCount(0);
    await check(banner(childTab), "B open child tab shows trash banner live").toBeVisible();
    await expectSearch(B, parentT, { count: 0, label: "search excludes trashed parent" });
    await expectSearch(B, childT, { count: 0, label: "search excludes trashed child" });
    await check.poll(() => mcp.search(parentT), { message: "MCP search excludes trashed" }).not.toContain(parentT);
    const fetched = await mcp.fetch(parent);
    check(fetched.startsWith("ERROR") || /trash|archived/i.test(fetched), `MCP fetch of trashed page: ${fetched}`).toBe(true);
    await restore(page, parentT);
    await check(sbRow(B, parent), "B sidebar parent back live").toBeVisible();
    await check(banner(childTab), "B child tab banner clears live").toHaveCount(0);
    await B.reload();
    await sidebar(B).getByRole("button", { name: `Expand ${parentT}`, exact: true }).click({ timeout: 5_000 }).catch(() => undefined);
    await check(sbRow(B, child), "child restored under parent").toBeVisible();
    await expectSearch(B, parentT, { count: 1, label: "search finds restored page" });
    await B.goto(urlOf(w, w.b, parent));
    const showComments = B.locator(".comments-panel .comments-body");
    await B.locator(".topbar").getByRole("button", { name: "Comments", exact: true }).click();
    await check(showComments, "comment restored").toContainText(`keep me ${w.tag}`);
    await B.goto(urlOf(w, w.b, host));
    await page.goto(home(w, w.a));
    await trashFromSidebar(page, parent);
    await check(sbRow(B, parent)).toHaveCount(0);
    await deleteForever(page, parentT);
    await check(childTab.getByText(/not found|doesn't exist|was deleted|permanently deleted/i).first(), "B open child tab says deleted, live").toBeVisible();
    await expectSearch(B, parentT, { count: 0, label: "search after delete forever" });
    await check.poll(() => mcp.fetch(parent), { message: "MCP fetch parent after delete forever" }).toContain("ERROR");
    await check.poll(() => mcp.fetch(child), { message: "MCP fetch child after delete forever" }).toContain("ERROR");
    await expectGone(B, urlOf(w, w.b, parent), { title: parentT, label: "parent URL" });
    await expectGone(B, urlOf(w, w.b, child), { title: childT, label: "child URL" });
    await mcp.client.close();
    await w.contextB.close();
  });
  // Page mentions and the "@" page picker (not part of the round-1 build on :4363).
  test("page mention and @ picker drop a trashed page live and bring it back", async ({ page, browser }) => {
    const w = await world(page, browser);
    const parentT = `Doomed${w.tag}`;
    const parent = await addPage(w, parentT);
    const host = await addPage(w, `Host${w.tag}`);
    const other = await addPage(w, `Other${w.tag}`);
    const menu = (p: Page) => p.getByRole("listbox", { name: "Mention a person, page or date" });
    await page.goto(urlOf(w, w.a, host));
    await page.locator(`${BODY} .bn-inline-content`).first().click();
    await page.keyboard.type("see @Doomed", { delay: 60 });
    await expect(menu(page).getByRole("option", { name: parentT }), "@ picker offers pages").toBeVisible();
    await page.keyboard.press("Enter");
    const B = w.pageB;
    await B.goto(urlOf(w, w.b, host));
    const chipB = B.locator(".ProseMirror .page-mention");
    await expect(chipB).toHaveText(parentT, { timeout: 15_000 });
    await trashFromSidebar(page, parent);
    await check(chipB, "the mention link of a trashed page goes live").toHaveCount(0);
    await B.goto(urlOf(w, w.b, other));
    await B.locator(`${BODY} .bn-inline-content`).first().click();
    await B.keyboard.type("hi @Doomed", { delay: 60 });
    await B.waitForTimeout(1_500);
    await check(menu(B).getByRole("option", { name: parentT }), "@ picker excludes trashed page").toHaveCount(0);
    await restore(page, parentT);
    await B.goto(urlOf(w, w.b, host));
    await check(chipB, "mention chip title back").toHaveText(parentT);
    await w.contextB.close();
  });
  test("a trashed sub-page leaves its parent's body, returns on restore and stays gone after delete forever", async ({ page, browser }) => {
    const w = await world(page, browser);
    const subT = `Subby${w.tag}`;
    const host = await addPage(w, `Host${w.tag}`);
    await page.goto(urlOf(w, w.a, host));
    await page.locator(`${BODY} .bn-inline-content`).first().click();
    await page.keyboard.type("/page", { delay: 60 });
    await expect(page.getByRole("option").first()).toBeVisible();
    await page.keyboard.press("Enter");
    await expect.poll(() => page.url()).not.toContain(host);
    const sub = page.url().split("/p/")[1] ?? "";
    const title = page.getByLabel("Page title");
    await title.fill(subT);
    await title.press("Enter");
    const B = w.pageB;
    await B.goto(urlOf(w, w.b, host));
    const link = B.locator(".ProseMirror .page-mention");
    await expect(link).toHaveText(subT, { timeout: 15_000 });
    const rowB = B.locator(".ProseMirror .bn-block-outer").filter({ has: B.locator('[data-inline-content-type="pageMention"]') });
    const trashSub = async (): Promise<void> => {
      await page.goto(urlOf(w, w.a, sub));
      await page.locator(".topbar").getByRole("button", { name: /more|actions/i }).last().click();
      await page.getByRole("menuitem", { name: "Move to Trash" }).click();
    };
    await trashSub();
    await check(link, "sub-page link goes live").toHaveCount(0);
    await check(rowB, "its row takes no space").toBeHidden();
    await B.reload();
    await check(B.locator(".ProseMirror")).toBeVisible();
    await check(link, "still gone after reload").toHaveCount(0);
    await restore(page, subT);
    await check(link, "link back after restore").toHaveText(subT);
    await trashSub();
    await check(link).toHaveCount(0);
    await deleteForever(page, subT);
    await B.reload();
    await check(B.locator(".ProseMirror")).toBeVisible();
    await check(link, "gone after delete forever").toHaveCount(0);
    await check(rowB).toBeHidden();
    await w.contextB.close();
  });
  for (const kind of ["row", "database"] as const) {
    test(`${kind}: gone for a second member live, restored, then deleted forever`, async ({ page, browser }) => {
      const w = await world(page, browser);
      const dbT = `Base${w.tag}`;
      const rowT = `Record${w.tag}`;
      const bundle = await post<{ collection: { id: string }; properties: Array<{ def: { id: string; type: string } }> }>(
        w,
        "/collections",
        { parent: { type: "team", teamId: w.teamId }, inline: false, title: dbT },
      );
      const db = bundle.collection.id;
      const titleProp = bundle.properties.find((p) => p.def.type === "title")?.def.id ?? "";
      const rowId = (
        await post<{ row: { id: string } }>(w, `/collections/${db}/rows`, {
          props: { [titleProp]: [{ type: "text", text: rowT }] },
        })
      ).row.id;
      const target = kind === "row" ? { id: rowId, title: rowT } : { id: db, title: dbT };
      await page.goto(urlOf(w, w.a, db));
      const B = w.pageB;
      await B.goto(urlOf(w, w.b, db));
      const rowsB = B.locator(".t-row.t-body").filter({ hasText: rowT });
      await expect(rowsB).toHaveCount(1, { timeout: 15_000 });
      const rowTab = await w.contextB.newPage();
      await rowTab.goto(urlOf(w, w.b, rowId));
      await expect(rowTab.getByLabel(/^(Page|Row) title$/)).toHaveValue(rowT, { timeout: 15_000 });
      const mcp = await mcpFor(w);
      await expect.poll(() => mcp.search(rowT), { timeout: 20_000 }).toContain(rowT);
      await expectSearch(B, rowT, { count: 1, label: "control: row searchable before delete" });
      const trashIt = async (): Promise<void> => {
        await page.goto(urlOf(w, w.a, db));
        if (kind === "database") return trashFromSidebar(page, db);
        const row = page.locator(".t-row.t-body").filter({ hasText: rowT });
        await row.hover();
        await row.getByRole("button", { name: "Row actions", exact: true }).click();
        await page.getByRole("menuitem", { name: "Move to Trash" }).click();
        await expect(row).toHaveCount(0);
      };
      await trashIt();
      if (kind === "row") await check(rowsB, "B table drops row live").toHaveCount(0);
      else {
        await check(sbRow(B, db), "B sidebar drops database live").toHaveCount(0);
        await check(banner(B), "B open database shows trash banner live").toBeVisible();
      }
      await check(banner(rowTab), "B open row page shows trash banner live").toBeVisible();
      await expectSearch(B, rowT, { count: 0, label: "search excludes trashed row" });
      if (kind === "database") await expectSearch(B, dbT, { count: 0, label: "search excludes trashed database" });
      await check.poll(() => mcp.search(rowT), { message: "MCP search excludes trashed row" }).not.toContain(rowT);
      const q = await callTool(mcp.client, "query_database", { database_id: db }).then(
        (r) => JSON.stringify(r),
        (e: Error) => `ERROR ${e.message}`,
      );
      check(q, "MCP query_database excludes trashed").not.toContain(rowT);
      await restore(page, target.title);
      await B.goto(urlOf(w, w.b, db));
      await check(rowsB, "row back after restore").toHaveCount(1);
      await check(sbRow(B, db), "database in sidebar after restore").toBeVisible();
      await check(banner(rowTab), "row tab banner clears live").toHaveCount(0);
      await expectSearch(B, rowT, { count: 1, label: "search finds restored row" });
      await trashIt();
      await deleteForever(page, target.title);
      await check(rowTab.getByText(/not found|doesn't exist|was deleted|permanently deleted/i).first(), "B open row tab says deleted, live").toBeVisible();
      await check.poll(() => mcp.fetch(rowId), { message: "MCP fetch row after delete forever" }).toContain("ERROR");
      await expectSearch(B, rowT, { count: 0, label: "search after delete forever" });
      await expectGone(B, urlOf(w, w.b, rowId), { title: rowT, label: "row URL" });
      if (kind === "database") await expectGone(B, urlOf(w, w.b, db), { title: dbT, label: "database URL" });
      else {
        await B.goto(urlOf(w, w.b, db));
        await check(B.getByRole("tab").first()).toBeVisible();
        await check(rowsB, "row stays gone in table").toHaveCount(0);
      }
      await mcp.client.close();
      await w.contextB.close();
    });
  }
});
