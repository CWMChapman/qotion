// CUJ 18, automatic reconnection. Not repeated here: offline edit replay and sign-out wipe
// (e2e/cuj/08), body edits surviving offline reload and Yjs merge (cuj09, cuj11).
// Not covered: a long-hidden, unfrozen tab with throttled timers (headless Chromium does not throttle on demand).
// Needs a production web build: CUJ18_DIST=<vite outDir>, BASE_URL=http://localhost:4393. The spec runs its own
// proxy on :4393 (and a steady one on :4395 for the second user) in front of the app server (:4360); "server down" closes that listener and kills its sockets.
// Other ports: CUJ18_PORT / CUJ18_STEADY_PORT, with BASE_URL=http://localhost:$CUJ18_PORT.
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import type { Duplex } from "node:stream";
import { expect, test, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { iphone14, openDrawer, pixel7 } from "../helpers/mobile.ts";
import { seedMember } from "../helpers/seed.ts";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

const PORT = Number(process.env["CUJ18_PORT"] ?? 4393);
const STEADY_PORT = Number(process.env["CUJ18_STEADY_PORT"] ?? 4395);
const UPSTREAM = Number(process.env["CUJ18_UPSTREAM"] ?? 4360);
const APP = `http://localhost:${PORT}`;
const DIRECT = `http://localhost:${STEADY_PORT}`; // Bob: same build, a proxy that never goes down
const ORIGIN = `http://localhost:${UPSTREAM}`;
const DIST = process.env["CUJ18_DIST"] ?? "";

// ---------- proxy ----------
const TYPES: Record<string, string> = { html: "text/html", js: "text/javascript", css: "text/css", svg: "image/svg+xml", png: "image/png", json: "application/json", webmanifest: "application/manifest+json", woff2: "font/woff2" };
const live = new Set<net.Socket | Duplex>();
const pipes = new Set<{ path: string; client: Duplex; up: net.Socket; forward: () => void }>();
// setOffline neither closes open WebSockets nor reliably blocks new ones, so the proxy also refuses Alice's upgrades.
let aliceOffline = false;
let refused = 0;
const rewrite = (h: http.IncomingHttpHeaders) => ({ ...h, host: `localhost:${UPSTREAM}`, ...(h.origin ? { origin: ORIGIN } : {}) });
const isServer = (u: string) => /^\/(api|collab|ws|mcp|\.well-known|oauth2)(\/|\?|$)/.test(u);
let server: http.Server;
let steady: http.Server;

function make(tracked: boolean): http.Server {
  const s = http.createServer((req, res) => {
    const url = req.url ?? "/";
    if (isServer(url)) {
      const p = http.request({ host: "localhost", port: UPSTREAM, method: req.method, path: url, headers: rewrite(req.headers) }, (r) => {
        res.writeHead(r.statusCode ?? 502, r.headers);
        r.pipe(res);
      });
      p.on("error", () => res.destroy());
      req.pipe(p);
      return;
    }
    let f = path.join(DIST, path.normalize(url.split("?")[0] ?? "/"));
    if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(DIST, "index.html");
    res.writeHead(200, { "content-type": TYPES[path.extname(f).slice(1)] ?? "application/octet-stream", "cache-control": "no-cache" });
    fs.createReadStream(f).pipe(res);
  });
  s.on("connection", (sock) => {
    if (!tracked) return;
    live.add(sock);
    sock.on("close", () => live.delete(sock));
  });
  s.on("upgrade", (req, client: Duplex, head: Buffer) => {
    if (tracked && aliceOffline) { refused += 1; client.destroy(); return; }
    if (tracked) live.add(client);
    const p = http.request({ host: "localhost", port: UPSTREAM, path: req.url, headers: rewrite(req.headers) });
    p.on("upgrade", (r, up, uh) => {
      const lines = Object.entries(r.headers).map(([k, v]) => `${k}: ${String(v)}`).join("\r\n");
      client.write(`HTTP/1.1 101 Switching Protocols\r\n${lines}\r\n\r\n`);
      if (uh.length > 0) client.write(uh);
      if (head.length > 0) up.write(head);
      const forward = () => client.destroy();
      const pair = { path: (req.url ?? "").split("?")[0] ?? "", client, up, forward };
      if (tracked) pipes.add(pair);
      up.on("error", forward);
      client.on("error", () => up.destroy());
      up.on("close", forward);
      client.on("close", () => { up.destroy(); pipes.delete(pair); live.delete(client); });
      up.pipe(client);
      client.pipe(up);
    });
    p.on("response", () => client.destroy());
    p.on("error", () => client.destroy());
    p.end();
  });
  return s;
}
async function proxyUp(): Promise<void> {
  if (server?.listening) return;
  server = make(true);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(PORT, () => resolve());
  });
}
async function proxyDown(): Promise<void> {
  const closed = new Promise<void>((resolve) => server.close(() => resolve()));
  for (const s of live) s.destroy();
  for (const p of pipes) p.up.destroy();
  await closed;
}
function killSockets(prefix: string): number {
  let n = 0;
  for (const p of pipes) if (p.path.startsWith(prefix)) { p.client.destroy(); p.up.destroy(); n += 1; }
  return n;
}
/**
 * Half-open: existing sockets stay "open" in the browser but carry nothing, as after a laptop sleep.
 * deadPath: the server's eventual close does not reach the browser either (nothing can cross a dead route).
 */
function blackhole(deadPath: boolean): number {
  for (const p of pipes) {
    p.up.unpipe(p.client);
    p.client.unpipe(p.up);
    p.up.on("data", () => {});
    p.client.on("data", () => {});
    // unpipe() leaves the streams paused; keep reading, or the server's FIN is never seen.
    p.up.resume();
    p.client.resume();
    const at = Date.now();
    p.up.once("close", () => console.log(`[c18] server side of ${p.path} closed ${Date.now() - at} ms after blackhole`));
    if (deadPath) {
      p.up.off("close", p.forward);
      p.up.off("error", p.forward);
      p.up.on("error", () => {});
    }
  }
  return pipes.size;
}

test.beforeAll(async () => {
  expect(DIST, "set CUJ18_DIST to a prod web build").not.toBe("");
  await proxyUp();
  steady = make(false);
  await new Promise<void>((resolve) => steady.listen(STEADY_PORT, resolve));
});
test.afterAll(async () => {
  steady.closeAllConnections();
  steady.close();
  if (server.listening) await proxyDown();
});
test.beforeEach(async ({ context }) => {
  aliceOffline = false;
  refused = 0;
  await proxyUp();
  // Log every WebSocket the app constructs (also the attempts that never reach a server).
  await context.addInitScript(() => {
    const log: { path: string; t: number }[] = [];
    (window as unknown as { __ws: typeof log }).__ws = log;
    const Native = window.WebSocket;
    window.WebSocket = class extends Native {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        log.push({ path: new URL(String(url)).pathname, t: performance.now() });
      }
    };
  });
});
test.setTimeout(240_000);
test.use({ baseURL: APP, screenshot: "only-on-failure" });

// ---------- app helpers ----------
const body = (p: Page) => p.locator(".page-body .bn-editor");
const offlinePill = (p: Page) => p.getByRole("status").filter({ hasText: /Offline|Syncing/ });
const sidebar = (p: Page) => p.locator(".sidebar");
const title = (p: Page) => p.getByRole("textbox", { name: "Page title" });
const wsLog = (p: Page) => p.evaluate(() => (window as unknown as { __ws: { path: string; t: number }[] }).__ws);
const hdr = (who: SignedIn, origin: string) => ({ Origin: origin, "X-TN-Account": String(who.accountIndex), "X-TN-User": who.userId, "X-TN-Mutation-Id": randomUUID() });

interface World {
  a: SignedIn; emailA: string; b: SignedIn; bctx: BrowserContext; bp: Page;
  slug: string; ws: string; teamId: string;
  api<T>(method: "post" | "patch", url: string, data: unknown): Promise<T>;
}

async function world(context: BrowserContext, browser: Browser, prefix: string): Promise<World> {
  const emailA = uniqueEmail(`${prefix}a`);
  const a = await signIn(context, { email: emailA, name: "Alice Recon" });
  const res = await context.request.post("/api/v1/workspaces", { headers: hdr(a, APP), data: { name: `Recon ${randomUUID().slice(0, 6)}` } });
  expect(res.ok()).toBe(true);
  const { workspace } = (await res.json()) as { workspace: { id: string; slug: string } };
  const emailB = uniqueEmail(`${prefix}b`);
  await seedMember(context.request, { workspaceSlug: workspace.slug, email: emailB, name: "Bob Recon", role: "member" });
  const detail = await context.request.get(`/api/v1/workspaces/${workspace.id}`, { headers: hdr(a, APP) });
  expect(detail.ok(), `workspace detail ${detail.status()}`).toBe(true);
  const teams = ((await detail.json()) as { teams: { id: string; isDefault: boolean }[] }).teams;
  const teamId = (teams.find((t) => t.isDefault) ?? teams[0])!.id;
  // Bob goes through the steady proxy (STEADY_PORT), so he stays online while Alice's proxy is down.
  const bctx = await browser.newContext({ baseURL: DIRECT, viewport: { width: 1280, height: 900 }, userAgent: undefined, isMobile: false, hasTouch: false, deviceScaleFactor: 1 });
  const si = await bctx.request.post("/api/test/sign-in", { headers: { Origin: DIRECT }, data: { email: emailB, name: "Bob Recon" } });
  expect(si.ok()).toBe(true);
  const sb = (await si.json()) as { userId: string; accountIndex: number };
  const b: SignedIn = { ...sb, slug: workspace.slug, workspaceId: workspace.id };
  const bp = await bctx.newPage();
  return {
    a, emailA, b, bctx, bp, slug: workspace.slug, ws: `/api/v1/workspaces/${workspace.id}`, teamId,
    async api<T>(method: "post" | "patch", url: string, data: unknown): Promise<T> {
      const r = await bctx.request[method](url, { headers: hdr(b, DIRECT), data });
      if (!r.ok()) throw new Error(`bob ${method} ${url}: ${r.status()} ${await r.text()}`);
      return (await r.json()) as T;
    },
  };
}
const makePage = (w: World, name: string) =>
  w.api<{ page: { id: string } }>("post", `${w.ws}/pages`, { teamId: w.teamId, parentPageId: null, afterId: null, title: name }).then((r) => r.page.id);
const urlA = (w: World, id: string) => `/u/${w.a.accountIndex}/w/${w.slug}/p/${id}`;
const urlB = (w: World, id: string) => `/u/${w.b.accountIndex}/w/${w.slug}/p/${id}`;

const press = (l: Locator, touch: boolean) => (touch ? l.tap() : l.click());
async function typeLine(p: Page, text: string, touch = false): Promise<void> {
  await expect(body(p)).toHaveAttribute("contenteditable", "true");
  await press(body(p).locator(".bn-inline-content").last(), touch);
  await p.keyboard.press("End");
  await p.keyboard.press("Enter");
  await p.keyboard.type(text);
}
async function openSeeded(page: Page, w: World, { name, touch = false }: { name: string; touch?: boolean }): Promise<string> {
  const id = await makePage(w, name);
  await page.goto(urlA(w, id));
  await expect(body(page)).toHaveAttribute("contenteditable", "true");
  await press(body(page).locator(".bn-inline-content").first(), touch);
  await page.keyboard.type("base-line");
  await w.bp.goto(urlB(w, id));
  await expect(body(w.bp)).toContainText("base-line", { timeout: 30_000 });
  return id;
}

type Kind = "offline" | "server-down";
async function drop(kind: Kind, context: BrowserContext): Promise<void> {
  if (kind === "server-down") return proxyDown();
  await context.setOffline(true);
  aliceOffline = true;
  killSockets("/"); // a real network loss closes them; setOffline does not
}
async function restore(kind: Kind, context: BrowserContext): Promise<void> {
  if (kind === "server-down") await proxyUp();
  else {
    aliceOffline = false;
    await context.setOffline(false);
  }
}

// ---------- catch-up: sidebar, title, body, comments, inbox ----------
const PROFILES = [["desktop", { viewport: { width: 1280, height: 900 } }], ["Pixel 7", pixel7], ["iPhone 14", iphone14]] as const;

for (const [device, profile] of PROFILES) {
  test.describe(`CUJ-18 ${device}`, () => {
    test.use({ ...profile, baseURL: APP });
    const mobile = device !== "desktop";

    for (const kind of ["offline", "server-down"] as const) {
      test(`${kind}: indicator clears and another user's changes catch up without reload`, async ({ page, context, browser }) => {
        const w = await world(context, browser, "c18c");
        try {
          const id = await openSeeded(page, w, { name: "Catch page", touch: mobile });
          // Bob leaves one comment so Alice can open the panel before the drop.
          await body(w.bp).getByText("base-line").hover();
          await w.bp.locator('.bn-side-menu [data-test="dragHandle"]').click();
          await w.bp.getByRole("menuitem", { name: /^Comment/ }).click();
          const composer = w.bp.getByRole("dialog", { name: "New comment" });
          await composer.getByRole("textbox").click();
          await w.bp.keyboard.type("first-comment");
          await composer.getByRole("button", { name: "Comment", exact: true }).click();
          await expect(composer).toHaveCount(0);
          // Phones have no Comments button in the top bar; it is an item in the "Page actions" menu.
          if (mobile) {
            await page.getByRole("button", { name: "Page actions", exact: true }).tap();
            await page.getByText("Comments (1)", { exact: true }).tap({ timeout: 30_000 });
          } else {
            const open = page.getByRole("main").getByRole("button", { name: "Comments", exact: true });
            await open.click({ timeout: 30_000 });
          }
          const panel = page.getByRole("complementary", { name: "Comments" });
          await expect(panel).toContainText("first-comment");
          await page.evaluate(() => ((window as unknown as { __noReload: number }).__noReload = 1));

          await drop(kind, context);
          if (kind === "offline") await expect(offlinePill(page).filter({ hasText: "Offline" })).toBeVisible({ timeout: 10_000 });
          else {
            await page.waitForTimeout(6_000);
            test.info().annotations.push({ type: "server-down-indicator", description: JSON.stringify(await page.getByRole("status").allInnerTexts()) });
          }

          await typeLine(w.bp, "bob-while-away");
          await w.api("patch", `${w.ws}/pages/${id}`, { title: "Renamed while away" });
          await makePage(w, "Born while away");
          const reply = w.bp.getByRole("textbox", { name: "Reply" }).first();
          await reply.click();
          await w.bp.keyboard.type("reply-while-away @Alice");
          await w.bp.getByRole("option", { name: "Alice Recon", exact: true }).click();
          await w.bp.getByRole("button", { name: "Reply", exact: true }).first().click();
          await expect(w.bp.getByText("reply-while-away").first()).toBeVisible();
          await page.waitForTimeout(8_000);

          // Prove Alice really was cut off: none of Bob's changes may have arrived yet.
          await expect.soft(body(page), "body not yet received").not.toContainText("bob-while-away", { timeout: 1_000 });
          await expect.soft(sidebar(page).getByText("Born while away", { exact: true }), "sidebar not yet received").toHaveCount(0, { timeout: 1_000 });
          await expect.soft(title(page), "title not yet received").not.toHaveValue("Renamed while away", { timeout: 1_000 });
          await expect.soft(panel.getByText("reply-while-away"), "reply not yet received").toHaveCount(0, { timeout: 1_000 });
          if (kind === "offline") console.log(`[c18] ${device} offline: WebSocket upgrades that reached the proxy while setOffline(true): ${refused}`);

          const t0 = Date.now();
          await restore(kind, context);
          await expect(body(page)).toContainText("bob-while-away", { timeout: 60_000 });
          test.info().annotations.push({ type: "body-resync-ms", description: String(Date.now() - t0) });
          console.log(`[c18] ${device} ${kind} body resync ${Date.now() - t0} ms`);
          // Server-down shows no indicator at all (CUJ 17 finding), so "cleared" is only meaningful offline.
          if (kind === "offline") await expect.soft(offlinePill(page), "indicator cleared").toHaveCount(0, { timeout: 45_000 });
          await expect.soft(body(page).getByText("bob-while-away"), "no duplicate body").toHaveCount(1);
          await expect.soft(body(page).getByText("base-line")).toHaveCount(1);
          await expect.soft(title(page), "title caught up").toHaveValue("Renamed while away", { timeout: 45_000 });
          await expect.soft(sidebar(page).getByText("Born while away", { exact: true }), "sidebar new page").toHaveCount(1, { timeout: 45_000 });
          await expect.soft(sidebar(page).getByText("Renamed while away", { exact: true }), "sidebar rename").toHaveCount(1, { timeout: 45_000 });
          await expect.soft(panel.getByText("reply-while-away"), "comment reply caught up").toHaveCount(1, { timeout: 45_000 });
          expect.soft(await page.evaluate(() => (window as unknown as { __noReload?: number }).__noReload), "no reload").toBe(1);
        } finally {
          await w.bctx.close();
        }
      });
    }

    for (const kind of ["offline", "server-down"] as const) test(`${kind}: inbox badge and database view catch up`, async ({ page, context, browser }) => {
      const w = await world(context, browser, "c18d");
      try {
        const col = (await w.api<{ collection: { id: string } }>("post", `${w.ws}/collections`, { parent: { type: "team", teamId: w.teamId }, inline: false, title: "Recon DB" })).collection.id;
        const addRow = async (name: string) => {
          const r = await w.api<{ row: { id: string } }>("post", `${w.ws}/collections/${col}/rows`, { props: {} });
          await w.api("patch", `${w.ws}/pages/${r.row.id}`, { title: name });
        };
        await addRow("row-before");
        const noteId = await makePage(w, "Mention page");
        await page.goto(urlA(w, col));
        const main = page.getByRole("main");
        await expect(main.getByText("row-before", { exact: true })).toHaveCount(1, { timeout: 30_000 });
        await drop(kind, context);
        await addRow("row-while-away");
        await w.bp.goto(urlB(w, noteId));
        await expect(body(w.bp)).toHaveAttribute("contenteditable", "true");
        await body(w.bp).locator(".bn-inline-content").first().click();
        await w.bp.keyboard.type("hello @Alice");
        await w.bp.getByRole("option", { name: /Alice Recon/ }).first().click();
        await page.waitForTimeout(8_000);
        await expect.soft(main.getByText("row-while-away", { exact: true }), "row not yet received").toHaveCount(0, { timeout: 1_000 });
        await expect.soft(page.getByRole("button", { name: "Inbox, 1 unread" }), "badge not yet received").toHaveCount(0, { timeout: 1_000 });
        await restore(kind, context);
        await expect.soft(main.getByText("row-while-away", { exact: true }), "db row caught up once").toHaveCount(1, { timeout: 60_000 });
        await expect.soft(main.getByText("row-before", { exact: true })).toHaveCount(1);
        if (mobile) await openDrawer(page);
        await expect.soft(page.getByRole("button", { name: "Inbox, 1 unread" }), "inbox badge caught up").toBeVisible({ timeout: 60_000 });
      } finally {
        await w.bctx.close();
      }
    });

    test("session expired while offline: clean re-auth, queued edits kept", async ({ page, context, browser }) => {
      const w = await world(context, browser, "c18s");
      try {
        const id = await openSeeded(page, w, { name: "Expiry page", touch: mobile });
        await page.waitForTimeout(2_000);
        await drop("offline", context);
        await expect(offlinePill(page)).toBeVisible({ timeout: 10_000 });
        await typeLine(page, "queued-before-expiry", mobile);
        await press(title(page), mobile);
        await title(page).fill("Queued title");
        await title(page).press("Enter");
        await page.waitForTimeout(2_000);
        await context.clearCookies();
        const before = (await wsLog(page)).length;
        await restore("offline", context);
        const t0 = (await page.evaluate(() => performance.now()));
        const prompted = await expect
          .poll(async () => /\/sign-in/.test(page.url()) || (await page.getByText(/sign in again|session (has )?expired|signed out/i).count()) > 0, { timeout: 45_000 })
          .toBe(true)
          .then(() => true, () => false);
        expect.soft(prompted, `re-auth prompt appears (url ${page.url()}, statuses ${JSON.stringify(await page.getByRole("status").allInnerTexts())})`).toBe(true);
        if (!prompted) {
          const log = (await wsLog(page).catch(() => [])).slice(before).filter((e) => e.t >= t0);
          console.log(`[c18] ${device} ws attempts in 45s after expiry:`, log.filter((e) => e.path === "/ws").length, "collab:", log.filter((e) => e.path === "/collab").length);
        }
        // Sign in again as the same user, reopen the page: the queued edits must reach the server.
        const again = await signIn(context, { email: w.emailA, name: "Alice Recon" });
        await page.goto(`/u/${again.accountIndex}/w/${w.slug}/p/${id}`);
        await expect.soft(body(page), "queued body kept").toContainText("queued-before-expiry", { timeout: 45_000 });
        await w.bp.reload();
        await expect.soft(body(w.bp), "queued body synced to Bob").toContainText("queued-before-expiry", { timeout: 45_000 });
        await expect.soft(title(w.bp), "queued title synced to Bob").toHaveValue("Queued title", { timeout: 45_000 });
      } finally {
        await w.bctx.close();
      }
    });

    test("WebSocket-only drop: /ws and /collab reconnect and resubscribe", async ({ page, context, browser }) => {
      const w = await world(context, browser, "c18w");
      try {
        const id = await openSeeded(page, w, { name: "Socket page", touch: mobile });
        await page.waitForTimeout(3_000);
        expect(killSockets("/")).toBeGreaterThanOrEqual(2);
        await typeLine(w.bp, "after-socket-kill");
        await w.api("patch", `${w.ws}/pages/${id}`, { title: "After socket kill" });
        await expect(body(page)).toContainText("after-socket-kill", { timeout: 45_000 });
        await expect(title(page)).toHaveValue("After socket kill", { timeout: 45_000 });
        await makePage(w, "Live again page");
        await expect(sidebar(page).getByText("Live again page", { exact: true })).toHaveCount(1, { timeout: 30_000 });
      } finally {
        await w.bctx.close();
      }
    });

    test("sleep: frozen page, sockets closed meanwhile, wakes and catches up", async ({ page, context, browser }) => {
      const w = await world(context, browser, "c18f");
      try {
        const id = await openSeeded(page, w, { name: "Sleep page", touch: mobile });
        await page.waitForTimeout(3_000);
        const cdp = await context.newCDPSession(page);
        await cdp.send("Page.setWebLifecycleState", { state: "frozen" });
        await proxyDown();
        await typeLine(w.bp, "while-asleep");
        await w.api("patch", `${w.ws}/pages/${id}`, { title: "While asleep" });
        await new Promise((r) => setTimeout(r, 40_000));
        await proxyUp();
        await cdp.send("Page.setWebLifecycleState", { state: "active" });
        await wake(page);
        await expect(body(page)).toContainText("while-asleep", { timeout: 60_000 });
        await expect(title(page)).toHaveValue("While asleep", { timeout: 45_000 });
        await expect(offlinePill(page)).toHaveCount(0, { timeout: 45_000 });
      } finally {
        await w.bctx.close();
      }
    });
  });
}

// ---------- timing ----------
// `wake` and the app: the product listens for none of these events on its sockets; fired only to give it the chance.
for (const kind of ["offline", "server-down"] as const) {
  test(`${kind}: backoff with jitter, no tight loop over 65 s; recovery`, async ({ page, context, browser }) => {
    const w = await world(context, browser, "c18b");
    try {
      await openSeeded(page, w, { name: "Backoff page" });
      await page.waitForTimeout(3_000);
      let requests = 0;
      page.on("request", (r) => { if (r.url().includes("/api/")) requests += 1; });
      const t0 = await page.evaluate(() => performance.now());
      await drop(kind, context);
      await page.waitForTimeout(65_000);
      const log = (await wsLog(page)).filter((e) => e.t >= t0);
      const report: Record<string, number[]> = {};
      for (const p of ["/ws", "/collab"]) {
        const times = [t0, ...log.filter((e) => e.path === p).map((e) => e.t)];
        report[p] = times.slice(1).map((t, i) => Math.round(t - times[i]!));
      }
      console.log(`[c18] ${kind} backoff gaps ms`, JSON.stringify(report), "api requests", requests);
      for (const [p, gaps] of Object.entries(report)) {
        expect.soft(gaps.length, `${p} retries`).toBeGreaterThan(2);
        expect.soft(gaps.length, `${p} no tight loop`).toBeLessThanOrEqual(15);
        expect.soft(Math.max(...gaps.slice(-2)), `${p} grows`).toBeGreaterThan(5_000);
      }
      // Jitter. /ws without jitter would wait at least 1, 2, 4, 8, 16, 30 s; a clearly shorter gap proves it.
      expect.soft(report["/ws"]!.some((g, i) => g < 0.9 * Math.min(30_000, 1_000 * 2 ** i)), "/ws jittered").toBe(true);
      // /collab (Hocuspocus): a plain doubling schedule would keep every ratio at 1 (capped) or 2.
      const c = report["/collab"]!;
      expect.soft(c.slice(1).some((g, i) => Math.abs(g / c[i]! - 1) > 0.15 && Math.abs(g / c[i]! - 2) > 0.3), "/collab jittered").toBe(true);
      expect.soft(requests, "api requests while down").toBeLessThan(40);
      const up = Date.now();
      await restore(kind, context);
      await typeLine(w.bp, "after-long-outage");
      await expect(body(page)).toContainText("after-long-outage", { timeout: 60_000 });
      console.log(`[c18] ${kind} recovery after 65 s ms`, Date.now() - up);
    } finally {
      await w.bctx.close();
    }
  });
}

async function wake(page: Page): Promise<void> {
  await page.evaluate(() => {
    const set = (v: string) => Object.defineProperty(document, "visibilityState", { configurable: true, get: () => v });
    set("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    set("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("online"));
  });
}

// Two variants: the proxy passes the server's eventual close on to the browser (measures that fallback), or not
// (a truly dead path, where only a client-side liveness check can help).
for (const deadPath of [false, true]) {
  const name = deadPath ? "dead path" : "server close still arrives";
  test(`sleep: half-open sockets, ${name}: replaced and caught up`, async ({ page, context, browser }) => {
    test.setTimeout(420_000);
    const w = await world(context, browser, "c18h");
    try {
      await openSeeded(page, w, { name: "Half open page" });
      await page.waitForTimeout(3_000);
      const tb = await page.evaluate(() => performance.now());
      const start = Date.now();
      expect(blackhole(deadPath)).toBeGreaterThanOrEqual(2);
      await typeLine(w.bp, "behind-dead-socket");
      await makePage(w, "Behind dead socket page");
      await wake(page);
      const seen = async (what: string, locator: Locator) => {
        const ok = await locator.waitFor({ state: "attached", timeout: Math.max(1, 200_000 - (Date.now() - start)) }).then(() => true, () => false);
        console.log(`[c18] half-open (${name}) ${what}: ${ok ? "caught up" : "STILL STALE"} at ${Date.now() - start} ms`);
        return ok;
      };
      const [doc, side] = await Promise.all([
        seen("/collab body", body(page).getByText("behind-dead-socket")),
        seen("/ws sidebar", sidebar(page).getByText("Behind dead socket page", { exact: true })),
      ]);
      const attempts = (await wsLog(page)).filter((e) => e.t > tb).map((e) => `${e.path}@${Math.round(e.t - tb)}`);
      console.log(`[c18] half-open (${name}) new sockets`, JSON.stringify(attempts));
      expect.soft(doc, "/collab dead socket replaced within 200 s").toBe(true);
      expect.soft(side, "/ws dead socket replaced within 200 s").toBe(true);
    } finally {
      await w.bctx.close();
    }
  });
}
