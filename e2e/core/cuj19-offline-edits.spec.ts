// CUJ 19, offline updates. Needs a production web build (service worker). Either point BASE_URL at a
// server that serves one, or set CUJ19_DIST=<built web dir> and BASE_URL=http://localhost:<free port>: the spec then
// serves it through its own proxy to CUJ19_UPSTREAM (default :4360), which it can kill to drop every socket.
// BASE_URL is required with CUJ19_DIST. The proxy listens on its port; CUJ19_PORT, if set, must match it.
// Not repeated here: body edit + offline reload + closed tab, offline title rename + reload, peer text merge
// (core/cuj11), checkbox-property replay and wipe after sync (cuj/08).
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo, Socket } from "node:net";
import path from "node:path";
import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { iphone14, pixel7 } from "../helpers/mobile.ts";
import { header, makeDb, rows, title, type Db } from "./cuj05-helpers.ts";
import { body, newPage, openB, team } from "./cuj08-helpers.ts";

test.setTimeout(150_000);
test.use({ viewport: { width: 1280, height: 900 } });

const DIST = process.env["CUJ19_DIST"];
const MIME: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".json": "application/json", ".webmanifest": "application/manifest+json", ".woff2": "font/woff2", ".ico": "image/x-icon" };

class Proxy {
  private server: http.Server | null = null;
  /** Fault injection: a status answers matching row PATCHes here instead of the upstream. */
  rowFault: { status: number; bodyIncludes: string; hits: number } | null = null;
  private readonly sockets = new Set<Socket>();
  private readonly upstream = new URL(process.env["CUJ19_UPSTREAM"] ?? "http://localhost:4360");

  private headers(h: http.IncomingHttpHeaders): http.IncomingHttpHeaders {
    return { ...h, host: this.upstream.host, ...(h.origin ? { origin: this.upstream.origin } : {}) };
  }

  private track(s: Socket): void {
    this.sockets.add(s);
    s.on("close", () => this.sockets.delete(s));
    s.on("error", () => s.destroy());
  }

  async up(): Promise<void> {
    if (DIST === undefined || this.server !== null) return;
    const base = process.env["BASE_URL"];
    if (base === undefined) throw new Error("CUJ19_DIST needs BASE_URL=http://localhost:<proxy port>");
    const port = Number(new URL(base).port);
    expect(process.env["CUJ19_PORT"] ?? String(port), "CUJ19_PORT must match the BASE_URL port").toBe(String(port));
    const to = { host: this.upstream.hostname, port: this.upstream.port };
    const server = http.createServer((req, res) => {
      const url = req.url ?? "/";
      const fault = this.rowFault;
      if (fault !== null && req.method === "PATCH" && url.includes("/rows/")) {
        const chunks: Buffer[] = [];
        req.on("data", (c: Buffer) => chunks.push(c));
        req.on("end", () => {
          const sent = Buffer.concat(chunks);
          if (sent.includes(fault.bodyIncludes)) {
            fault.hits += 1;
            res.writeHead(fault.status, { "content-type": "application/json" });
            res.end(JSON.stringify({ error: { code: "INJECTED_FAULT", message: "injected by cuj19" } }));
            return;
          }
          const p = http.request({ ...to, method: req.method, path: url, headers: this.headers(req.headers) }, (r) => {
            res.writeHead(r.statusCode ?? 502, r.headers);
            r.pipe(res);
          });
          p.on("error", () => res.destroy());
          p.end(sent);
        });
        return;
      }
      if (/^\/(api|collab|ws|mcp|healthz|\.well-known|oauth)(\/|\?|$)/.test(url)) {
        const p = http.request({ ...to, method: req.method, path: url, headers: this.headers(req.headers) }, (r) => {
          res.writeHead(r.statusCode ?? 502, r.headers);
          r.pipe(res);
        });
        p.on("error", () => res.destroy());
        req.pipe(p);
        return;
      }
      let file = path.join(DIST, path.normalize(url.split("?")[0] ?? "/"));
      if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, "index.html");
      res.writeHead(200, { "content-type": MIME[path.extname(file)] ?? "application/octet-stream", "cache-control": "no-cache" });
      fs.createReadStream(file).pipe(res);
    });
    server.on("connection", (s) => this.track(s));
    server.on("upgrade", (req, sock, head) => {
      const p = http.request({ ...to, path: req.url, headers: this.headers(req.headers) });
      p.on("upgrade", (r, up, upHead) => {
        this.track(up as Socket);
        const lines = Object.entries(r.headers).map(([k, v]) => `${k}: ${String(v)}`);
        sock.write(`HTTP/1.1 101 Switching Protocols\r\n${lines.join("\r\n")}\r\n\r\n`);
        if (upHead.length) sock.write(upHead);
        if (head.length) up.write(head);
        sock.on("close", () => up.destroy());
        up.on("close", () => sock.destroy());
        up.pipe(sock);
        sock.pipe(up);
      });
      p.on("error", () => sock.destroy());
      p.on("response", () => sock.destroy());
      p.end();
    });
    await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
    expect((server.address() as AddressInfo).port).toBe(port);
    this.server = server;
  }

  /** Server gone: every open socket is destroyed and new connections are refused. */
  async down(): Promise<void> {
    const server = this.server;
    if (server === null) return;
    this.server = null;
    const closed = new Promise<void>((done) => server.close(() => done()));
    for (const s of this.sockets) s.destroy();
    await closed;
  }
}

const proxy = new Proxy();
test.beforeAll(() => proxy.up());
test.afterAll(() => proxy.down());
test.afterEach(() => {
  proxy.rowFault = null;
  return proxy.up();
});

const indicator = (page: Page) => page.locator(".offline-indicator");
const pageTitle = (page: Page) => page.getByRole("textbox", { name: "Page title" });

async function controlled(page: Page): Promise<void> {
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 30_000 });
}

/** Online reload so that the open screen is served by, and cached for, the service worker. */
async function cacheScreen(page: Page, ready: Locator): Promise<void> {
  await controlled(page);
  await page.reload();
  await expect(ready).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(2_500);
}

async function goOffline(page: Page, context: BrowserContext): Promise<void> {
  await context.setOffline(true);
  await expect(indicator(page)).toContainText("Offline", { timeout: 15_000 });
}

async function goOnline(page: Page, context: BrowserContext): Promise<void> {
  await context.setOffline(false);
  await expect(indicator(page).filter({ hasText: /Offline|Syncing/ })).toHaveCount(0, { timeout: 60_000 });
}

async function editCell(page: Page, [column, rowName]: [string, string], value: string): Promise<void> {
  const index = (await page.locator(".t-head .t-hname").allTextContents()).indexOf(column);
  expect(index, `column ${column}`).toBeGreaterThanOrEqual(0);
  const cell = rows(page).filter({ hasText: rowName }).locator(".t-cell").nth(index);
  await cell.click();
  const input = page.locator("input:focus, textarea:focus");
  await expect(input).toBeVisible();
  await input.fill(value);
  await input.press("Enter");
  await expect(cell).toContainText(value);
}

const cellOf = async (page: Page, column: string, rowName: string): Promise<Locator> => {
  await expect(header(page, column)).toBeVisible({ timeout: 30_000 });
  const index = (await page.locator(".t-head .t-hname").allTextContents()).indexOf(column);
  return rows(page).filter({ hasText: rowName }).locator(".t-cell").nth(index);
};

async function seedTable(db: Db): Promise<{ rowId: string }> {
  await db.add("Qty", "number");
  await db.add("Note", "text");
  const rowId = await db.row({ [db.ids["Name"] ?? ""]: title("Widget") });
  return { rowId };
}

test.describe("CUJ-19 desktop", () => {
  test("text and to-dos apply locally, show pending, keep their order across an offline reload, and sync", async ({ page, context, browser }) => {
    const t = await team(context, "c19t");
    const id = await newPage(page, t, "Todo page");
    await page.keyboard.type("start");
    await cacheScreen(page, body(page));
    await goOffline(page, context);
    await body(page).locator(".bn-block-content").filter({ hasText: "start" }).click();
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await page.keyboard.type("[] first-todo");
    await page.keyboard.press("Enter");
    await page.keyboard.type("second-todo");
    await body(page).locator('input[type="checkbox"]').first().click();
    await expect(indicator(page), "offline edits are marked pending").toContainText("pending", { timeout: 20_000 });
    await page.waitForTimeout(2_000);
    await page.reload();
    await expect(body(page)).toContainText("second-todo", { timeout: 30_000 });
    await expect(body(page).locator('input[type="checkbox"]').first()).toBeChecked();
    await expect(indicator(page), "pending survives a reload").toContainText("pending", { timeout: 20_000 });
    await goOnline(page, context);
    const b = await openB(browser, t, id);
    try {
      await expect(body(b.page).locator(".bn-block-content")).toContainText(["start", "first-todo", "second-todo"], { timeout: 30_000 });
      await expect(body(b.page).locator('input[type="checkbox"]').first()).toBeChecked();
      await expect(body(b.page).locator('input[type="checkbox"]').nth(1)).not.toBeChecked();
    } finally {
      await b.ctx.close();
    }
  });

  test("row property edits queue in order, survive an offline reload, and raise no false conflict", async ({ page, context, browser }) => {
    const db = await makeDb(browser, context);
    await seedTable(db);
    await page.goto(db.url);
    await cacheScreen(page, rows(page).first());
    await goOffline(page, context);
    await editCell(page, ["Qty", "Widget"], "1");
    await editCell(page, ["Note", "Widget"], "offline-note");
    await editCell(page, ["Qty", "Widget"], "2");
    await expect(indicator(page)).toContainText("3 pending");
    await page.reload();
    await expect.soft(await cellOf(page, "Qty", "Widget"), "queued value shows after an offline reload").toHaveText("2", { timeout: 20_000 });
    await expect.soft(await cellOf(page, "Note", "Widget")).toHaveText("offline-note");
    await expect.soft(indicator(page)).toContainText("3 pending");
    await goOnline(page, context);
    const other = await db.second();
    await expect(await cellOf(other, "Qty", "Widget")).toHaveText("2", { timeout: 30_000 });
    await expect(await cellOf(other, "Note", "Widget")).toHaveText("offline-note");
    await expect(indicator(page), "nobody else edited: no 'replaced a newer change' or failure notice").toHaveCount(0, { timeout: 10_000 });
    await other.context().close();
  });

  test("a property conflict with another user is resolved visibly; other properties are not clobbered", async ({ page, context, browser }) => {
    const db = await makeDb(browser, context);
    await seedTable(db);
    await page.goto(db.url);
    await cacheScreen(page, rows(page).first());
    const other = await db.second();
    await expect(rows(other).first()).toBeVisible({ timeout: 30_000 });
    await goOffline(page, context);
    await editCell(page, ["Qty", "Widget"], "11");
    const theirs = other.waitForResponse((r) => r.request().method() === "PATCH" && r.url().includes("/rows/") && r.ok());
    await editCell(other, ["Qty", "Widget"], "99");
    await theirs;
    const theirNote = other.waitForResponse((r) => r.request().method() === "PATCH" && r.url().includes("/rows/") && r.ok());
    await editCell(other, ["Note", "Widget"], "their-note");
    await theirNote;
    await context.setOffline(false);
    await expect(indicator(page), "the overwrite is told to the user").toContainText("Sync notice", { timeout: 60_000 });
    await indicator(page).getByRole("button").click();
    await expect(page.getByText("An offline edit replaced a newer change")).toBeVisible();
    await expect(await cellOf(page, "Qty", "Widget")).toHaveText("11");
    await expect(await cellOf(page, "Note", "Widget")).toHaveText("their-note", { timeout: 30_000 });
    await expect(await cellOf(other, "Qty", "Widget")).toHaveText("11", { timeout: 30_000 });
    await expect(await cellOf(other, "Note", "Widget")).toHaveText("their-note");
    await other.context().close();
  });

  test("an offline title rename never silently overwrites another user's rename", async ({ page, context, browser }) => {
    const t = await team(context, "c19r");
    const id = await newPage(page, t, "Original");
    await cacheScreen(page, body(page));
    const b = await openB(browser, t, id);
    try {
      await goOffline(page, context);
      await pageTitle(page).fill("Mine offline");
      await pageTitle(page).press("Enter");
      await page.waitForTimeout(1_500);
      const theirs = b.page.waitForResponse((r) => r.request().method() === "PATCH" && r.url().includes(id) && r.ok());
      await pageTitle(b.page).fill("Theirs online");
      await pageTitle(b.page).press("Enter");
      await theirs;
      await goOnline(page, context);
      await page.waitForTimeout(5_000);
      const final = await pageTitle(b.page).inputValue();
      const told = await page.getByText(/replaced|conflict|changed by|newer|renamed/i).count();
      expect(final === "Theirs online" || told > 0, `title ended as "${final}" and the renaming user saw no notice`).toBe(true);
    } finally {
      await b.ctx.close();
    }
  });

  test("a rejected offline row edit is shown to the user and stays shown after a reload", async ({ page, context, browser }) => {
    const db = await makeDb(browser, context);
    const { rowId } = await seedTable(db);
    await page.goto(db.url);
    await cacheScreen(page, rows(page).first());
    await goOffline(page, context);
    await editCell(page, ["Note", "Widget"], "doomed-edit");
    const other = await db.second();
    await expect(rows(other).first()).toBeVisible({ timeout: 30_000 });
    await other.goto(other.url().replace(db.collection, rowId));
    await other.getByRole("button", { name: "Page actions" }).first().click();
    const trashed = other.waitForResponse((r) => r.request().method() !== "GET" && r.url().includes(rowId) && r.ok());
    await other.getByRole("menuitem", { name: "Move to Trash" }).click();
    await trashed;
    await context.setOffline(false);
    const failed = page.getByRole("button", { name: "Couldn't sync (1)" });
    await expect(failed, "the parked edit is surfaced").toBeVisible({ timeout: 60_000 });
    await failed.click();
    await expect(page.locator(".offline-indicator__popover, .offline-indicator__list").first()).toBeVisible();
    const popover = page.locator(".offline-indicator__popover").first();
    await expect.soft(popover, "the failure names the row").toContainText("Widget", { timeout: 5_000 });
    await expect.soft(popover.getByRole("button", { name: /retry|try again|discard|dismiss/i }).first(), "the failure offers retry or discard").toBeVisible({ timeout: 5_000 });
    await page.reload();
    await expect(failed, "the failed edit is still listed after a reload").toBeVisible({ timeout: 15_000 });
    await other.context().close();
  });

  test("a replay that keeps failing with an unlisted error is retried, parked, shown, and unblocks the queue", async ({ page, context, browser }) => {
    expect(DIST, "set CUJ19_DIST so that the spec owns a proxy that can inject the error").toBeTruthy();
    const db = await makeDb(browser, context);
    await seedTable(db);
    await page.goto(db.url);
    await cacheScreen(page, rows(page).first());
    await goOffline(page, context);
    await editCell(page, ["Note", "Widget"], "poison-edit");
    await editCell(page, ["Qty", "Widget"], "7");
    const fault = { status: 422, bodyIncludes: "poison-edit", hits: 0 };
    proxy.rowFault = fault;
    await context.setOffline(false);
    const failed = page.getByRole("button", { name: "Couldn't sync (1)" });
    await expect(failed, "parked after the retries and surfaced").toBeVisible({ timeout: 90_000 });
    expect(fault.hits, "retried before parking").toBe(5);
    const other = await db.second();
    await expect(await cellOf(other, "Qty", "Widget"), "the edit behind the parked one still syncs").toHaveText("7", { timeout: 30_000 });
    await expect(await cellOf(other, "Note", "Widget")).not.toContainText("poison-edit");
    await other.context().close();
    await page.reload();
    await expect(failed, "the failed edit is still listed after a reload").toBeVisible({ timeout: 15_000 });
  });

  test("queued row edits survive closing the tab while offline", async ({ page, context, browser }) => {
    const db = await makeDb(browser, context);
    await seedTable(db);
    await page.goto(db.url);
    await cacheScreen(page, rows(page).first());
    await goOffline(page, context);
    await editCell(page, ["Note", "Widget"], "before-close");
    await expect(indicator(page)).toContainText("pending", { timeout: 20_000 });
    await page.close();
    const again = await context.newPage();
    await again.goto(db.url);
    await expect.soft(await cellOf(again, "Note", "Widget"), "queued value shows in the reopened tab").toHaveText("before-close", { timeout: 20_000 });
    await expect.soft(indicator(again), "the reopened tab still shows it as pending").toContainText("pending", { timeout: 10_000 });
    await context.setOffline(false);
    const other = await db.second();
    await expect(async () => {
      await other.reload();
      await expect(await cellOf(other, "Note", "Widget")).toHaveText("before-close", { timeout: 5_000 });
    }).toPass({ timeout: 60_000 });
    await other.context().close();
  });

  test("sign-out with edits still queued wipes the queue and the cache", async ({ page, context, browser }) => {
    expect(DIST, "set CUJ19_DIST so that the spec owns a proxy that can hold the queue").toBeTruthy();
    const db = await makeDb(browser, context);
    await seedTable(db);
    await page.goto(db.url);
    await cacheScreen(page, rows(page).first());
    await goOffline(page, context);
    await editCell(page, ["Note", "Widget"], "never-sent");
    const fault = { status: 503, bodyIncludes: "never-sent", hits: 0 };
    proxy.rowFault = fault;
    await context.setOffline(false);
    await expect.poll(() => fault.hits, { message: "the flusher tried and kept the edit", timeout: 30_000 }).toBeGreaterThan(0);
    const queued = () =>
      page.evaluate(async (uid) => {
        if (!(await indexedDB.databases()).some((d) => d.name === `tn:v1:${uid}`)) return 0;
        return new Promise<number>((done, fail) => {
          const open = indexedDB.open(`tn:v1:${uid}`);
          open.onerror = () => fail(open.error);
          open.onsuccess = () => {
            const req = open.result.transaction("outbox").objectStore("outbox").count();
            req.onsuccess = () => {
              open.result.close();
              done(req.result);
            };
          };
        });
      }, db.a.userId);
    expect(await queued(), "the outbox is not empty at sign-out").toBe(1);
    await page.getByRole("button", { name: /Props [0-9a-f]{6}/ }).first().click();
    await page.getByRole("button", { name: /^Log out \S+@/ }).first().click();
    // A confirmation that warns about unsynced edits is acceptable; accept it if there is one.
    const confirm = page.getByRole("dialog").getByRole("button", { name: /log out|discard/i });
    // The dialog opens only after the app has waited for the queue (isVisible does not wait).
    await confirm.first().click({ timeout: 10_000 }).catch(() => undefined);
    await expect(page).toHaveURL(/sign-in|\/$/, { timeout: 30_000 });
    const mine = () => page.evaluate(async (uid) => (await indexedDB.databases()).map((d) => d.name ?? "").filter((n) => n.includes(uid)), db.a.userId);
    await expect.poll(mine, { message: "queue and cache databases are deleted", timeout: 20_000 }).toEqual([]);
    const cached = await page.evaluate(async () => {
      const found: string[] = [];
      for (const name of await caches.keys()) for (const req of await (await caches.open(name)).keys()) if (new URL(req.url).pathname.startsWith("/api/")) found.push(req.url);
      return found;
    });
    expect(cached, "no API responses in Cache Storage").toEqual([]);
    const hits = fault.hits;
    proxy.rowFault = null;
    await page.waitForTimeout(35_000);
    expect(fault.hits).toBe(hits);
    const other = await db.second();
    await expect(await cellOf(other, "Note", "Widget"), "the discarded edit is never sent").not.toContainText("never-sent");
    await other.context().close();
  });

  test("offline text on a page someone else trashed is not silently lost", async ({ page, context, browser }) => {
    const t = await team(context, "c19d");
    const id = await newPage(page, t, "Doomed page");
    await page.keyboard.type("kept");
    await cacheScreen(page, body(page));
    const b = await openB(browser, t, id);
    try {
      await goOffline(page, context);
      await body(page).locator(".bn-block-content").filter({ hasText: "kept" }).click();
      await page.keyboard.press("End");
      await page.keyboard.type(" offline-words");
      await page.waitForTimeout(1_500);
      await b.page.getByRole("button", { name: "Page actions" }).click();
      const trashed = b.page.waitForResponse((r) => r.request().method() !== "GET" && r.url().includes(id) && r.ok());
      await b.page.getByRole("menuitem", { name: "Move to Trash" }).click();
      await trashed;
      await context.setOffline(false);
      await expect(page.getByRole("main").getByText(/in Trash|moved to Trash|deleted/i).first(), "the user is told the page is trashed").toBeVisible({ timeout: 60_000 });
      await page.getByRole("button", { name: /^Restore/ }).first().click();
      await expect(body(page)).toContainText("kept offline-words", { timeout: 30_000 });
      await b.page.reload();
      await expect(body(b.page), "after restore the offline words reach the other user").toContainText("kept offline-words", { timeout: 40_000 });
    } finally {
      await b.ctx.close();
    }
  });

  test("offline: comments, new pages and new rows are refused with an explanation and nothing is lost", async ({ page, context, browser }) => {
    const t = await team(context, "c19c");
    await newPage(page, t, "Comment page");
    await page.keyboard.type("words");
    await cacheScreen(page, body(page));
    await page.getByRole("button", { name: /^Comments/ }).first().click();
    const panel = page.getByRole("complementary", { name: "Comments" });
    await expect(panel.getByRole("textbox").first()).toBeVisible();
    await page.waitForTimeout(1_500);
    await goOffline(page, context);
    const box = panel.getByRole("textbox").first();
    await box.fill("offline comment draft");
    await box.press("Enter");
    await expect(panel).toContainText(/offline|connection/i, { timeout: 10_000 });
    await expect(box, "the draft stays in the box").toHaveValue("offline comment draft");
    const url = page.url();
    const create = page.getByRole("button", { name: "New page in General", exact: true });
    if (await create.isEnabled()) {
      await create.click();
      await expect(page.getByText(/offline|needs a connection|Could not reach/i).filter({ hasNotText: /^Offline( · \d+ pending)?$/ }).last(), "creating a page offline is explained").toBeVisible({ timeout: 10_000 });
    }
    expect(page.url()).toBe(url);

    const db = await makeDb(browser, context);
    await seedTable(db);
    await context.setOffline(false);
    await page.goto(db.url);
    await cacheScreen(page, rows(page).first());
    await goOffline(page, context);
    const add = page.getByRole("button", { name: "New", exact: true }).first();
    if (await add.isEnabled()) {
      await add.click();
      await expect(page.getByText(/offline|needs a connection|Could not reach/i).filter({ hasNotText: /^Offline( · \d+ pending)?$/ }).last(), "adding a row offline is explained").toBeVisible({ timeout: 10_000 });
    }
    await expect(rows(page)).toHaveCount(1);
  });

  test("server killed while the browser is online: edits are shown as unsynced, survive a reload and sync", async ({ page, context, browser }) => {
    expect(DIST, "set CUJ19_DIST so that the spec owns a proxy it can kill").toBeTruthy();
    const t = await team(context, "c19k");
    const id = await newPage(page, t, "Kill page");
    await page.keyboard.type("alive");
    await cacheScreen(page, body(page));
    await proxy.down();
    await body(page).locator(".bn-block-content").filter({ hasText: "alive" }).click();
    await page.keyboard.press("End");
    await page.keyboard.type(" while-down");
    await expect.soft(indicator(page), "server-down edits show as not synced").toContainText(/pending|Syncing|Offline/, { timeout: 20_000 });
    await page.waitForTimeout(2_000);
    await page.reload();
    await expect(body(page)).toContainText("alive while-down", { timeout: 30_000 });
    await expect.soft(indicator(page), "still marked unsynced after a reload").toContainText(/pending|Syncing|Offline/, { timeout: 20_000 });
    await proxy.up();
    const b = await openB(browser, t, id);
    try {
      await expect(body(b.page)).toContainText("alive while-down", { timeout: 60_000 });
      await expect(indicator(page)).toHaveCount(0, { timeout: 60_000 });
    } finally {
      await b.ctx.close();
    }

  });

  test("server killed while the browser is online: a row property edit is queued and replays on its own", async ({ page, context, browser }) => {
    expect(DIST, "set CUJ19_DIST so that the spec owns a proxy it can kill").toBeTruthy();
    const db = await makeDb(browser, context);
    await seedTable(db);
    await page.goto(db.url);
    await cacheScreen(page, rows(page).first());
    await proxy.down();
    await editCell(page, ["Note", "Widget"], "typed-while-down");
    await expect.soft(indicator(page)).toContainText(/pending|Syncing|Offline/, { timeout: 20_000 });
    await page.waitForTimeout(3_000);
    await proxy.up();
    const other = await db.second();
    await expect(async () => {
      await other.reload();
      await expect(await cellOf(other, "Note", "Widget")).toHaveText("typed-while-down", { timeout: 5_000 });
    }).toPass({ timeout: 60_000 });
    await other.context().close();
  });

  test("offline sign-out keeps the queued edits and explains itself; sign-out online wipes all local data", async ({ page, context }) => {
    const t = await team(context, "c19s");
    await newPage(page, t, "Secret page");
    await cacheScreen(page, body(page));
    await goOffline(page, context);
    await body(page).locator(".bn-inline-content").first().click();
    await page.keyboard.type("secret-offline-text");
    await expect(indicator(page)).toContainText("pending", { timeout: 20_000 });
    const mine = () => page.evaluate(async (uid) => (await indexedDB.databases()).map((d) => d.name ?? "").filter((n) => n.includes(uid)), t.a.userId);
    const switcher = page.getByRole("button", { name: /Core [0-9a-f]{6}/ }).first();
    const logOutButton = page.getByRole("button", { name: /^Log out \S+@/ }).first();
    await switcher.click();
    // Offline the menu either offers no sign-out and says so, or the attempt fails with a message.
    const refused = page.getByText(/Could not (load accounts|log out)|Logging out needs a connection/i);
    await expect(logOutButton.or(refused).first()).toBeVisible({ timeout: 15_000 });
    if ((await logOutButton.isVisible()) && (await logOutButton.isEnabled())) await logOutButton.click();
    else await expect(logOutButton).toBeDisabled();
    await expect(refused.first()).toBeVisible({ timeout: 15_000 });
    expect((await mine()).length, "queued data is kept when sign-out is refused").toBeGreaterThan(0);
    await expect.soft(page.getByText(/(log|sign)(g?ing)? ?out.*(offline|connection)|(offline|connection).*(log|sign)(g?ing)? ?out/i).first(), "the user is told that sign-out needs a connection").toBeVisible({ timeout: 5_000 });
    await page.keyboard.press("Escape");
    await goOnline(page, context);
    await switcher.click();
    await logOutButton.click();
    await expect(page).toHaveURL(/sign-in|\/$/, { timeout: 30_000 });
    await expect.poll(mine, { timeout: 20_000 }).toEqual([]);
    const leftovers = await page.evaluate((uid) => Object.entries(localStorage).filter(([k, v]) => k.includes(uid) || v.includes("secret-offline-text")).map(([k]) => k), t.a.userId);
    expect(leftovers).toEqual([]);
  });
});

for (const [name, device] of [["Pixel 7", pixel7], ["iPhone 14", iphone14]] as const) {
  test.describe(`CUJ-19 ${name}`, () => {
    test.use(device);

    test("tap: offline text, to-do and row edits show pending, survive a reload and sync", async ({ page, context, browser }) => {
      const db = await makeDb(browser, context);
      await db.add("Done", "checkbox");
      const rowId = await db.row({ [db.ids["Name"] ?? ""]: title("Widget") });
      const slugBase = db.url.slice(0, db.url.lastIndexOf("/") + 1);
      await page.goto(slugBase + rowId);
      const editor = page.locator(".ProseMirror[contenteditable=true]").first();
      await expect(editor).toBeVisible({ timeout: 30_000 });
      await editor.locator(".bn-inline-content").first().tap();
      await page.keyboard.type("phone-online");
      await cacheScreen(page, editor);
      await goOffline(page, context);
      const pill = await indicator(page).boundingBox();
      const width = page.viewportSize()?.width ?? 0;
      expect.soft(pill !== null && pill.x >= 0 && pill.x + pill.width <= width, "indicator is inside the screen").toBe(true);
      await editor.locator(".bn-block-content").filter({ hasText: "phone-online" }).tap();
      await page.keyboard.press("End");
      await page.keyboard.press("Enter");
      await page.keyboard.type("[] phone-todo", { delay: 20 });
      await editor.locator('input[type="checkbox"]').first().tap();
      const done = page.getByRole("checkbox", { name: "Done" }).first();
      await done.tap();
      await expect(done).toHaveAttribute("aria-checked", "true");
      await expect(indicator(page)).toContainText("pending", { timeout: 20_000 });
      await page.waitForTimeout(2_000);
      await page.reload();
      await expect(editor).toContainText("phone-todo", { timeout: 30_000 });
      await expect(editor.locator('input[type="checkbox"]').first()).toBeChecked();
      await expect.soft(done, "queued property shows after an offline reload").toHaveAttribute("aria-checked", "true");
      await expect(indicator(page)).toContainText("pending");
      await goOnline(page, context);
      const other = await db.second();
      await other.goto(other.url().replace(db.collection, rowId));
      await expect(other.locator(".ProseMirror").first()).toContainText("phone-todo", { timeout: 40_000 });
      await expect(other.getByRole("checkbox", { name: "Done" }).first()).toHaveAttribute("aria-checked", "true");
      await other.context().close();
    });
  });
}
