// Block "Move to" (46.8): Cmd+/, ⌘⇧P and the ⋮⋮ menu open a page picker; the blocks move, Undo brings them back.
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { blockTexts, body, MOD, newPage, team, type Team } from "../core/cuj08-helpers.ts";
import { headersOf } from "../helpers/commentFlows.ts";
import { blockHandle } from "../helpers/editor.ts";

test.use({ viewport: { width: 1280, height: 900 } });
test.setTimeout(120_000);

const picker = (page: Page) => page.getByRole("dialog", { name: "Move to", exact: true });
const notice = (page: Page) => page.getByRole("status").filter({ hasText: "Moved to" });
const actions = (page: Page) => page.getByRole("menu", { name: "Block actions" });
const urlOf = (t: Team, pageId: string): string => `/u/${t.a.accountIndex}/w/${t.slug}/p/${pageId}`;

/** A target page "Target B" holding one line, then a source page holding `lines`; ends on the source. */
async function pages(page: Page, t: Team, lines: readonly string[]): Promise<{ source: string; target: string }> {
  const target = await newPage(page, t, "Target B");
  await page.keyboard.type("already here");
  await expect(body(page)).toContainText("already here");
  const source = await newPage(page, t, "Source A");
  for (const [index, line] of lines.entries()) {
    if (index > 0) await page.keyboard.press("Enter");
    await page.keyboard.type(line);
  }
  await expect(body(page)).toContainText(lines.at(-1) ?? "");
  return { source, target };
}

const clickLine = (page: Page, text: string) => body(page).locator(".bn-inline-content", { hasText: text }).click();

async function pickTarget(page: Page): Promise<void> {
  await expect(picker(page)).toBeVisible();
  await picker(page).getByLabel("Search destination").fill("Target B");
  await expect(picker(page).getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(notice(page)).toContainText("Moved to Target B");
}

test("two blocks move from the Cmd+/ menu with their marks; Undo puts them back in place", async ({ page, context }) => {
  const t = await team(context, "c186a");
  const { source, target } = await pages(page, t, ["keep top", "plain move", "bold move", "keep bottom"]);
  await clickLine(page, "bold move");
  await page.keyboard.press("End");
  for (let i = 0; i < "bold move".length; i += 1) await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press(`${MOD}+b`);
  await expect(body(page).locator("strong")).toHaveText("bold move");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Shift+ArrowUp");
  // Into the line above, not just up to its end.
  for (let i = 0; i < 3; i += 1) await page.keyboard.press("Shift+ArrowLeft");

  await page.keyboard.press(`${MOD}+/`);
  await page.getByLabel("Search actions").fill("mv");
  await actions(page).getByRole("menuitem", { name: "Move to" }).click();
  await expect(picker(page).getByRole("option", { name: "Source A" })).toHaveCount(0);
  await expect(picker(page).getByRole("option", { name: "General" })).toHaveCount(0);
  await pickTarget(page);
  await expect.poll(() => blockTexts(page)).toEqual(["keep top", "keep bottom"]);
  // The caret is on the block before the moved ones.
  await page.keyboard.type("!");
  await expect.poll(() => blockTexts(page)).toEqual(["keep top!", "keep bottom"]);

  await notice(page).getByRole("button", { name: "Open" }).click();
  await expect(page).toHaveURL(new RegExp(target));
  await expect.poll(() => blockTexts(page)).toEqual(["already here", "plain move", "bold move"]);
  await expect(body(page).locator("strong")).toHaveText("bold move");

  await page.goto(urlOf(t, source));
  await clickLine(page, "keep bottom");
  await page.keyboard.press("End");
  await page.keyboard.press(`${MOD}+/`);
  await page.getByLabel("Search actions").fill("move to");
  await page.keyboard.press("Enter");
  await pickTarget(page);
  await expect.poll(() => blockTexts(page)).toEqual(["keep top!"]);
  await notice(page).getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => blockTexts(page)).toEqual(["keep top!", "keep bottom"]);
});

test("three selected blocks move in order with ⌘⇧P and Undo restores them; a bare caret moves the page", async ({ page, context }) => {
  const t = await team(context, "c186b");
  const { target } = await pages(page, t, ["head", "one", "two", "three", "tail"]);
  await clickLine(page, "tail");
  // The page menu's shortcut reads the user agent, as cuj/67 does.
  const pageMod = (await page.evaluate(() => navigator.userAgent.includes("Mac"))) ? "Meta" : "Control";
  await page.keyboard.press(`${pageMod}+Shift+P`);
  await expect(page.getByRole("dialog", { name: "Move page to" })).toBeVisible();
  await page.keyboard.press("Escape");

  // Offline the row is off, from the keyboard too: the menu stays and no picker opens.
  await context.setOffline(true);
  await page.keyboard.press(`${MOD}+/`);
  await page.getByLabel("Search actions").fill("move to");
  await expect(actions(page).getByRole("menuitem", { name: "Move to" })).toBeDisabled();
  await page.keyboard.press("Enter");
  await page.keyboard.press(`${MOD}+Shift+P`);
  await expect(actions(page)).toBeVisible();
  await expect(picker(page)).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "Needs a connection" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await context.setOffline(false);

  await clickLine(page, "three");
  await page.keyboard.press("End");
  await page.keyboard.press("Shift+ArrowUp");
  await page.keyboard.press("Shift+ArrowUp");
  await page.keyboard.press(`${MOD}+Shift+P`);
  await pickTarget(page);
  await expect.poll(() => blockTexts(page)).toEqual(["head", "tail"]);
  await notice(page).getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => blockTexts(page)).toEqual(["head", "one", "two", "three", "tail"]);
  await page.goto(urlOf(t, target));
  await expect.poll(() => blockTexts(page)).toEqual(["already here"]);
});

test("the ⋮⋮ menu moves a block and its comment thread follows; databases are neither targets nor movable", async ({ page, context }) => {
  const t = await team(context, "c186c");
  const { source, target } = await pages(page, t, ["stays", "commented line"]);
  const api = context.request;
  const headers = () => ({ ...headersOf(t.a), "X-TN-Mutation-Id": randomUUID() });
  const tree = (await (await api.get(`/api/v1/workspaces/${t.workspaceId}/pages/tree`, { headers: headers() })).json()) as { teams: Array<{ id: string }> };
  const made = await api.post(`/api/v1/workspaces/${t.workspaceId}/collections`, {
    headers: headers(),
    data: { parent: { type: "team", teamId: tree.teams[0]?.id }, inline: false, title: "A database" },
  });
  expect(made.ok()).toBe(true);
  const blockId = await body(page).locator('[data-node-type="blockContainer"][data-id]', { hasText: "commented line" }).getAttribute("data-id");
  const thread = await api.post("/api/v1/comments/threads", {
    headers: headers(),
    data: { pageId: source, blockId, body: { v: 1, spans: [{ type: "text", text: "about this" }] } },
  });
  expect(thread.ok()).toBe(true);
  await page.reload();

  // ⌘⇧P with the ⋮⋮ menu open is about its block, and closes the menu.
  await body(page).locator(".bn-inline-content", { hasText: "commented line" }).hover();
  await blockHandle(page).click();
  await expect(page.getByRole("menuitem", { name: "Move to" })).toBeVisible();
  await page.keyboard.press(`${MOD}+Shift+P`);
  await expect(picker(page)).toBeVisible();
  await expect(page.locator(".bn-drag-handle-menu")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(picker(page)).toHaveCount(0);

  await body(page).locator(".bn-inline-content", { hasText: "commented line" }).hover();
  await blockHandle(page).click();
  await page.getByRole("menuitem", { name: "Move to" }).click();
  await expect(picker(page).getByRole("option", { name: "Target B" })).toBeVisible();
  await expect(picker(page).getByRole("option", { name: "A database" })).toHaveCount(0);
  await pickTarget(page);
  await expect.poll(() => blockTexts(page)).toEqual(["stays"]);
  const threadsOn = async (pageId: string): Promise<number> => {
    const res = await api.get(`/api/v1/comments?pageId=${pageId}`, { headers: headersOf(t.a) });
    return ((await res.json()) as { threads: unknown[] }).threads.length;
  };
  await expect.poll(() => threadsOn(target), { timeout: 30_000 }).toBe(1);
  expect(await threadsOn(source)).toBe(0);

  await clickLine(page, "stays");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/database");
  await page.locator(".bn-suggestion-menu").getByRole("option").filter({ hasText: /inline/i }).first().click();
  const database = body(page).locator('[data-content-type="databaseView"]');
  await expect(database).toBeVisible();
  await body(page).locator(".bn-block-content", { hasText: "stays" }).hover();
  await blockHandle(page).click();
  await expect(page.getByRole("menuitem", { name: "Move to" })).toBeEnabled();
  await page.keyboard.press("Escape");
  await database.hover({ position: { x: 5, y: 5 } });
  await blockHandle(page).click();
  await expect(page.getByRole("menuitem", { name: "Move to" })).toBeDisabled();
  await expect(page.getByRole("menuitem", { name: "Move to" })).toContainText("Databases can't be moved this way yet");
});

test("a block moves from the peek: the picker sits above it and Escape closes only the picker", async ({ page, context }) => {
  const t = await team(context, "c186d");
  const { source } = await pages(page, t, ["host"]);
  const headers = () => ({ ...headersOf(t.a), "X-TN-Mutation-Id": randomUUID() });
  const tree = (await (await context.request.get(`/api/v1/workspaces/${t.workspaceId}/pages/tree`, { headers: headers() })).json()) as { teams: Array<{ id: string }> };
  const made = await context.request.post(`/api/v1/workspaces/${t.workspaceId}/collections`, {
    headers: headers(),
    data: { parent: { type: "team", teamId: tree.teams[0]?.id }, inline: false, title: "Rows" },
  });
  const { collection } = (await made.json()) as { collection: { id: string } };
  const row = await context.request.post(`/api/v1/workspaces/${t.workspaceId}/collections/${collection.id}/rows`, { headers: headers(), data: { props: {} } });
  const rowId = ((await row.json()) as { row: { id: string } }).row.id;
  expect(source).not.toBe(rowId);
  await page.goto(`${urlOf(t, collection.id)}?peek=${rowId}`);
  const peek = page.getByRole("complementary", { name: "Row peek" });
  const editor = peek.locator('.bn-editor[contenteditable="true"]');
  await expect(editor).toBeVisible({ timeout: 20_000 });
  await editor.locator(".bn-inline-content").first().click();
  await page.keyboard.type("from the peek");
  await page.keyboard.press(`${MOD}+/`);
  await actions(page).getByRole("menuitem", { name: "Move to" }).click();
  await expect(picker(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(picker(page)).toHaveCount(0);
  await expect(peek).toBeVisible();

  await editor.locator(".bn-inline-content", { hasText: "from the peek" }).click();
  await page.keyboard.press(`${MOD}+/`);
  await actions(page).getByRole("menuitem", { name: "Move to" }).click();
  // Held, so a second try and a change of focus happen while the move is running.
  const held: { resolve?: () => void } = {};
  const released = new Promise<void>((resolve) => (held.resolve = resolve));
  await page.route("**/blocks/move", async (route) => {
    await released;
    await route.continue();
  });
  await picker(page).getByRole("option", { name: "Target B" }).click();
  await editor.locator(".bn-inline-content", { hasText: "from the peek" }).click();
  await page.keyboard.press(`${MOD}+/`);
  await actions(page).getByRole("menuitem", { name: "Move to" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Still moving" })).toBeVisible();
  await expect(picker(page)).toHaveCount(0);
  const title = peek.getByLabel("Row title");
  await title.click();
  held.resolve?.();
  await expect(notice(page)).toContainText("Moved to Target B");
  await expect(editor).not.toContainText("from the peek");
  await expect(title).toBeFocused();
  await expect(peek).toBeVisible();

  // The notice and its Undo outlive the peek.
  await peek.getByRole("button", { name: /close/i }).first().click();
  await expect(peek).toHaveCount(0);
  await notice(page).getByRole("button", { name: "Undo" }).click();
  await page.goto(`${urlOf(t, collection.id)}?peek=${rowId}`);
  await expect(editor).toContainText("from the peek", { timeout: 20_000 });
});

// v1 has no read-only role, so the server's answer is rewritten to one.
test("a viewer has no Move to", async ({ page, context }) => {
  const t = await team(context, "c186e");
  const { source } = await pages(page, t, ["read me"]);
  await page.goto("about:blank");
  await page.route(`**/api/v1/workspaces/*/pages/${source}`, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...((await response.json()) as object), canEdit: false } });
  });
  await page.goto(urlOf(t, source));
  await expect(page.getByLabel("Page title")).not.toBeEditable();
  await clickLine(page, "read me");
  await page.keyboard.press(`${MOD}+/`);
  await expect(page.getByRole("menuitem", { name: "Move to" })).toHaveCount(0);
});

test("a moved image survives deleting its page forever; row pages are targets; multi-block menu", async ({ page, context }) => {
  const t = await team(context, "c186f");
  const { source, target } = await pages(page, t, ["lead"]);
  const headers = () => ({ ...headersOf(t.a), "X-TN-Mutation-Id": randomUUID() });
  const api = context.request;
  const tree = (await (await api.get(`/api/v1/workspaces/${t.workspaceId}/pages/tree`, { headers: headers() })).json()) as { teams: Array<{ id: string }> };
  const made = await api.post(`/api/v1/workspaces/${t.workspaceId}/collections`, {
    headers: headers(),
    data: { parent: { type: "team", teamId: tree.teams[0]?.id }, inline: false, title: "Rows" },
  });
  const { collection } = (await made.json()) as { collection: { id: string } };
  const row = await api.post(`/api/v1/workspaces/${t.workspaceId}/collections/${collection.id}/rows`, {
    headers: headers(),
    data: { props: {} },
  });
  const rowId = ((await row.json()) as { row: { id: string } }).row.id;
  const named = await api.patch(`/api/v1/workspaces/${t.workspaceId}/pages/${rowId}`, { headers: headers(), data: { title: "Findable row" } });
  expect(named.ok()).toBe(true);

  await clickLine(page, "lead");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/image");
  await page.getByRole("option", { name: /Image/i }).first().click();
  const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  await page.locator('input[type="file"]').first().setInputFiles({ name: "pixel.png", mimeType: "image/png", buffer: PNG });
  const image = body(page).locator('img[src*="/api/v1/files/"]');
  await expect(image).toBeVisible({ timeout: 20_000 });

  // Escape after the ⋮⋮ menu's "Move to" gives the editor its focus back.
  await body(page).locator(".bn-inline-content", { hasText: "lead" }).hover();
  await blockHandle(page).click();
  await page.getByRole("menuitem", { name: "Move to" }).click();
  await expect(picker(page)).toBeVisible();
  const rowSearch = page.waitForRequest((r) => r.url().includes("/search?") && r.url().includes("Findable"));
  await picker(page).getByLabel("Search destination").fill("Findable");
  await expect(picker(page).getByRole("option", { name: "Findable row" })).toBeVisible();
  // Rows only: ordinary pages that match must not use up the hits.
  expect((await rowSearch).url()).toContain("kind=row");
  await page.keyboard.press("Escape");
  await expect(body(page)).toBeFocused();

  await image.hover();
  await blockHandle(page).click();
  await page.getByRole("menuitem", { name: "Move to" }).click();
  await pickTarget(page);
  await expect(image).toHaveCount(0);

  await clickLine(page, "lead");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("second");
  await page.keyboard.press("Shift+ArrowUp");
  // Into the line above, not just up to its end.
  for (let i = 0; i < 3; i += 1) await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press(`${MOD}+/`);
  await expect(actions(page).getByRole("menuitem", { name: "Copy links to all" })).toBeVisible();
  await expect(actions(page).getByRole("menuitem", { name: "Comment" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  const trashed = await api.post(`/api/v1/workspaces/${t.workspaceId}/pages/${source}/trash`, { headers: headers(), data: {} });
  expect(trashed.status()).toBe(200);
  expect((await api.delete(`/api/v1/workspaces/${t.workspaceId}/pages/${source}`, { headers: headers(), data: {} })).ok()).toBe(true);
  await page.goto(urlOf(t, target));
  await expect.poll(() => image.evaluate((el) => (el instanceof HTMLImageElement ? el.naturalWidth : 0)), { timeout: 20_000 }).toBeGreaterThan(0);
});
