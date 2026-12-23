// CUJ 17, connection drops and the fully disconnected UI. Not repeated here: offline read after
// reload, replay, cache wipe (e2e/cuj/08), settings tabs' friendly state (e2e/cuj/41), queued edits (cuj11).
//
// Needs a production web build (the service worker has no precache under the Vite dev server):
//   (cd apps/web && npx vite build --outDir <dir>) ; CUJ17_DIST=<dir> BASE_URL=http://localhost:4360
// The spec runs its own proxy on :4392 (CUJ17_PORT) that serves <dir> and forwards API and sockets to BASE_URL, so it can
// really kill connections: server refused, 502, WebSocket-only drops, and a slow network (delayed HTTP and frames).
// Toasts and console errors are recorded for the whole disconnected period, not sampled at the end.
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { Transform } from "node:stream";
import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, openDrawer, pixel7 } from "../helpers/mobile.ts";
import { seedMember } from "../helpers/seed.ts";

const PORT = Number(process.env["CUJ17_PORT"] ?? 4392);
const APP = `http://localhost:${PORT}`;
const UPSTREAM = new URL(process.env["BASE_URL"] ?? "http://localhost:4360");

type Mode = "up" | "502" | "refused" | "ws-down";

const MIME: Record<string, string> = {
  html: "text/html", js: "text/javascript", css: "text/css", svg: "image/svg+xml", png: "image/png",
  json: "application/json", webmanifest: "application/manifest+json", woff2: "font/woff2", ico: "image/x-icon",
};

class Proxy {
  mode: Mode = "up";
  /** Latency added to every request, upgrade and WebSocket chunk. */
  delayMs = 0;
  private server: http.Server | null = null;
  private readonly sockets = new Set<net.Socket>();
  private readonly upgraded = new Set<net.Socket>();

  async set(mode: Mode): Promise<void> {
    this.mode = mode;
    if (this.server === null) await this.listen();
    if (mode === "ws-down") for (const s of this.upgraded) s.destroy();
    // "refused" keeps the port (closing it would let another process answer on it) and resets every connection.
    if (mode === "502" || mode === "refused") this.dropSockets();
  }

  dropSockets(): void {
    for (const s of this.sockets) s.destroy();
  }

  async close(): Promise<void> {
    const server = this.server;
    this.server = null;
    if (server === null) return;
    const closed = new Promise<void>((resolve) => server.close(() => resolve()));
    this.dropSockets();
    await closed;
  }

  private headers(h: http.IncomingHttpHeaders): http.IncomingHttpHeaders {
    return { ...h, host: UPSTREAM.host, ...(h.origin ? { origin: UPSTREAM.origin } : {}) };
  }

  private async listen(): Promise<void> {
    const dist = process.env["CUJ17_DIST"];
    if (!dist || !fs.existsSync(path.join(dist, "index.html"))) throw new Error("CUJ17_DIST must point at a web build");
    const upstream = { host: UPSTREAM.hostname, port: UPSTREAM.port };
    const later = (fn: () => void): void => void (this.delayMs > 0 ? setTimeout(fn, this.delayMs) : fn());
    const lag = (): Transform => {
      const t: Transform = new Transform({
        transform: (chunk, _enc, done) => {
          later(() => t.push(chunk));
          done();
        },
      });
      return t;
    };
    const handle = (req: http.IncomingMessage, res: http.ServerResponse): void => {
      const url = req.url ?? "/";
      if (this.mode === "502") {
        res.writeHead(502, { "content-type": "text/html" });
        res.end("<h1>502 Bad Gateway</h1>");
        return;
      }
      if (/^\/(api|collab|ws|mcp|healthz|\.well-known|oauth2?)(\/|\?|$)/.test(url)) {
        const p = http.request({ ...upstream, method: req.method, path: url, headers: this.headers(req.headers) }, (r) => {
          res.writeHead(r.statusCode ?? 502, r.headers);
          r.pipe(res);
        });
        p.on("error", () => res.destroy());
        req.pipe(p);
        return;
      }
      let file = path.join(dist, path.normalize(url.split("?")[0] ?? "/"));
      if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dist, "index.html");
      res.writeHead(200, { "content-type": MIME[path.extname(file).slice(1)] ?? "application/octet-stream", "cache-control": "no-cache" });
      fs.createReadStream(file).pipe(res);
    };
    const server = http.createServer((req, res) => later(() => handle(req, res)));
    server.on("connection", (s) => {
      if (this.mode === "refused") return void s.resetAndDestroy();
      this.sockets.add(s);
      s.on("close", () => this.sockets.delete(s));
    });
    const upgrade = (req: http.IncomingMessage, sock: net.Socket, head: Buffer): void => {
      sock.on("error", () => sock.destroy());
      if (this.mode !== "up") {
        sock.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n");
        return;
      }
      this.upgraded.add(sock);
      const p = http.request({ ...upstream, path: req.url, headers: this.headers(req.headers) });
      p.on("upgrade", (r, up, uh) => {
        const lines = Object.entries(r.headers).map(([k, v]) => `${k}: ${String(v)}`);
        sock.write(`HTTP/1.1 101 Switching Protocols\r\n${lines.join("\r\n")}\r\n\r\n`);
        if (uh.length) sock.write(uh);
        if (head.length) up.write(head);
        up.on("error", () => sock.destroy());
        sock.on("close", () => {
          this.upgraded.delete(sock);
          up.destroy();
        });
        up.on("close", () => sock.destroy());
        up.pipe(lag()).pipe(sock);
        sock.pipe(lag()).pipe(up);
      });
      p.on("error", () => sock.destroy());
      p.on("response", () => sock.destroy());
      p.end();
    };
    server.on("upgrade", (req, sock: net.Socket, head: Buffer) => later(() => upgrade(req, sock, head)));
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(PORT, resolve);
    });
    this.server = server;
  }
}

const proxy = new Proxy();

test.use({ baseURL: APP });
test.describe.configure({ timeout: 240_000 });
test.beforeEach(async () => {
  proxy.delayMs = 0;
  await proxy.set("up");
});
test.afterAll(async () => proxy.close());

interface Seed {
  a: SignedIn;
  base: string;
  s: string;
}

/** Every toast ever shown and every console error, across reloads; `reset` starts the disconnected period. */
interface Monitor {
  toasts: string[];
  errors: string[];
  since: number;
  reset(): void;
}

const monitors = new WeakMap<Page, Monitor>();
const monitor = (page: Page): Monitor => monitors.get(page)!;

async function watch(page: Page): Promise<void> {
  const m: Monitor = {
    toasts: [],
    errors: [],
    since: Date.now(),
    reset: () => {
      m.toasts.splice(0);
      m.errors.splice(0);
      m.since = Date.now();
    },
  };
  monitors.set(page, m);
  page.on("console", (msg) => void (msg.type() === "error" && m.errors.push(msg.text().slice(0, 200))));
  page.on("pageerror", (err) => void m.errors.push(`pageerror: ${err.message.slice(0, 200)}`));
  await page.exposeFunction("__tnToast", (text: string) => void m.toasts.push(text));
  await page.addInitScript(() => {
    const seen = new WeakSet<Element>();
    const report = (el: Element) => {
      if (seen.has(el)) return;
      seen.add(el);
      void (window as unknown as { __tnToast: (t: string) => void }).__tnToast((el.textContent ?? "").trim());
    };
    new MutationObserver((records) => {
      for (const r of records)
        for (const node of r.addedNodes) {
          if (!(node instanceof Element)) continue;
          if (node.matches(".toast")) report(node);
          node.querySelectorAll(".toast").forEach(report);
        }
    }).observe(document, { childList: true, subtree: true });
  });
}

/** Proves the toast recorder sees a toast that is gone again at once, then starts a fresh period. */
async function startPeriod(page: Page): Promise<void> {
  await page.evaluate(() => {
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = "recorder self-test";
    document.body.append(el);
    el.remove();
  });
  await expect.poll(() => monitor(page).toasts, { message: "toast recorder works" }).toContain("recorder self-test");
  monitor(page).reset();
}

const note = (type: string, description: string): void => void test.info().annotations.push({ type, description });

const titles = (s: string) => ({ one: `Alpha ${s}`, two: `Bravo ${s}`, never: `Charlie ${s}`, db: `Delta DB ${s}` });

async function seed(context: BrowserContext, page: Page): Promise<Seed> {
  await watch(page);
  const a = await signIn(context, { email: uniqueEmail("c17a"), name: "Alice Core" });
  const s = randomUUID().slice(0, 6);
  const post = async <T>(url: string, data: unknown): Promise<T> => {
    const res = await context.request.post(url, {
      headers: { Origin: UPSTREAM.origin, "X-TN-Account": String(a.accountIndex), "X-TN-User": a.userId, "X-TN-Mutation-Id": randomUUID() },
      data,
    });
    expect(res.ok(), `${url} ${res.status()}`).toBe(true);
    return (await res.json()) as T;
  };
  const { workspace } = await post<{ workspace: { id: string; slug: string } }>("/api/v1/workspaces", { name: `Core ${s}` });
  await seedMember(context.request, { workspaceSlug: workspace.slug, email: uniqueEmail("c17b"), name: "Bob Core", role: "member" });
  const detail = await context.request.get(`/api/v1/workspaces/${workspace.id}`, {
    headers: { "X-TN-Account": String(a.accountIndex), "X-TN-User": a.userId },
  });
  const teams = ((await detail.json()) as { teams: { id: string; isDefault: boolean }[] }).teams;
  const teamId = (teams.find((t) => t.isDefault) ?? teams[0])!.id;
  const t = titles(s);
  for (const title of [t.one, t.two, t.never]) {
    await post(`/api/v1/workspaces/${workspace.id}/pages`, { teamId, parentPageId: null, afterId: null, title });
  }
  const db = await post<{ collection: { id: string } }>(`/api/v1/workspaces/${workspace.id}/collections`, {
    parent: { type: "team", teamId }, inline: false, title: t.db,
  });
  // Best effort: the cached-database steps do not need a row.
  await post(`/api/v1/workspaces/${workspace.id}/collections/${db.collection.id}/rows`, { props: {} }).catch((err: unknown) => {
    test.info().annotations.push({ type: "row seed failed", description: String(err).slice(0, 200) });
  });
  return { a, base: `/u/${a.accountIndex}/w/${workspace.slug}`, s };
}

const body = (page: Page) => page.locator(".page-body .bn-editor");
const titleBox = (page: Page) => page.getByRole("textbox", { name: "Page title" });
const sidebarLink = (page: Page, name: string) => page.locator(".sidebar").getByRole("link", { name, exact: true });
/** The real connection indicator only: error banners such as `.sb-error` do not count. */
const indicator = (page: Page) => page.locator(".offline-indicator");

async function openFromSidebar(page: Page, name: string, touch: boolean): Promise<void> {
  if (!touch) return sidebarLink(page, name).click();
  // Drop the caret so the keyboard bar is out of the way.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  // The Settings sheet covers the top bar: leave it first.
  for (const name of ["Back to settings", "Close settings"]) {
    const button = page.getByRole("button", { name });
    if (await button.isVisible()) await button.tap();
  }
  if ((await page.locator(".app.sb-open").count()) === 0) await openDrawer(page);
  await expect.poll(async () => (await page.locator(".sidebar").boundingBox())?.x).toBe(0);
  await sidebarLink(page, name).tap();
}

/** Opens the two pages and the database online so they are cached; ends on page one, under a ready service worker. */
async function warm(page: Page, d: Seed, touch = false): Promise<void> {
  const t = titles(d.s);
  await page.goto(d.base);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 30_000 });
  await page.reload();
  for (const [name, text] of [[t.two, "bravo-line"], [t.one, "alpha-line"]] as const) {
    await openFromSidebar(page, name, touch);
    await expect(titleBox(page)).toHaveValue(name);
    await body(page).locator(".bn-inline-content").first().click();
    await page.keyboard.type(text);
    await expect(body(page)).toContainText(text);
  }
  await openFromSidebar(page, t.db, touch);
  await expect(page.locator("button.new-main").first()).toBeVisible();
  await openFromSidebar(page, t.one, touch);
  await expect(body(page)).toContainText("alpha-line");
  await page.waitForTimeout(4_000);
}

async function indicatorShows(page: Page, within: number): Promise<void> {
  await expect.soft(indicator(page).first(), "a connection indicator appears").toBeVisible({ timeout: within });
  await expect.soft(page.getByRole("dialog"), "the indicator is not a modal").toHaveCount(0);
}

async function cachedReadable(page: Page, d: Seed, touch = false): Promise<void> {
  const t = titles(d.s);
  await openFromSidebar(page, t.two, touch);
  await expect.soft(titleBox(page), "cached page two: title").toHaveValue(t.two, { timeout: 15_000 });
  await expect.soft(body(page), "cached page two: body").toContainText("bravo-line", { timeout: 15_000 });
  await openFromSidebar(page, t.db, touch);
  await expect.soft(page.locator("main").getByText(t.db).or(page.locator(`main input[value="${t.db}"]`)).first(), "cached database renders").toBeVisible({ timeout: 15_000 });
  await openFromSidebar(page, t.one, touch);
  await expect.soft(body(page), "cached page one: body").toContainText("alpha-line", { timeout: 15_000 });
}

async function uncachedExplained(page: Page, d: Seed, touch = false): Promise<void> {
  const t = titles(d.s);
  await openFromSidebar(page, t.never, touch);
  await expect.soft(page.getByText(/you.re offline|needs a connection/i).filter({ visible: true }).first(), "uncached page says why").toBeVisible({ timeout: 15_000 });
  await openFromSidebar(page, t.one, touch);
}

const RAW = /Failed to fetch|NetworkError|OFFLINE_|Bad Gateway|Internal Server Error|HTTP 50\d/;
const NETWORK_LINE = /^Failed to load resource|WebSocket connection to|net::ERR_/;

/**
 * After the dust settles: no spinner or skeleton left, no raw error text, and over the whole disconnected
 * period no toast storm and no console-error storm. `explained` toasts are the one-per-action answers.
 */
async function calm(page: Page, where: string, explained = 0): Promise<void> {
  await page.waitForTimeout(12_000);
  await expect.soft(page.locator('.skeleton, [aria-busy="true"], [class*="spinner"]').filter({ visible: true }), `${where}: endless spinner`).toHaveCount(0);
  await expect.soft(page.getByText(/^(Loading|Connecting)\b.*(…|\.\.\.)$/).filter({ visible: true }), `${where}: endless loading text`).toHaveCount(0);
  const { toasts, errors } = monitor(page);
  const app = errors.filter((line) => !NETWORK_LINE.test(line));
  note("recorded", `${where}: ${toasts.length} toasts ${JSON.stringify([...new Set(toasts)])}; ${errors.length} console errors (${app.length} from the app) ${JSON.stringify([...new Set(app)].slice(0, 4))}`);
  const lines = new Map<string, number>();
  for (const line of errors) {
    const key = line.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ":id");
    lines.set(key, (lines.get(key) ?? 0) + 1);
  }
  note("console lines", `${where}: ${JSON.stringify([...lines].sort((x, y) => y[1] - x[1]).slice(0, 4))}`);
  expect.soft(toasts.length - explained, `${where}: toast storm ${JSON.stringify(toasts)}`).toBeLessThanOrEqual(1);
  expect.soft(app.length, `${where}: app console errors ${JSON.stringify(app.slice(0, 6))}`).toBeLessThanOrEqual(5);
  // A rate, because the period (and the reconnect attempts in it) grows with the case: 1 a second is a tight loop.
  const seconds = Math.round((Date.now() - monitor(page).since) / 1_000);
  note("error rate", `${where}: ${errors.length} in ${seconds} s`);
  expect.soft(errors.length, `${where}: console error storm (${errors.length} in ${seconds} s)`).toBeLessThanOrEqual(Math.max(30, seconds));
  expect.soft(toasts.filter((text) => RAW.test(text)), `${where}: raw error text in a toast`).toEqual([]);
  expect.soft(await page.locator("body").innerText(), `${where}: raw error text`).not.toMatch(RAW);
}

const REASON = /offline|needs? (a |an )?(internet )?connection|connect to the internet|requires? (a |an )?connection|(can.t|could not|couldn.t) (reach|connect)|no connection/i;

/** Visible text outside the corner indicator: the place an action has to say why it cannot run. */
const textOutsideIndicator = (page: Page) =>
  page.evaluate(() => {
    const pill = document.querySelector<HTMLElement>(".offline-indicator");
    const old = pill?.style.display ?? "";
    if (pill) pill.style.display = "none";
    const text = document.body.innerText;
    if (pill) pill.style.display = old;
    return text;
  });

/** A server-only control must be absent, disabled with a reason, or explain itself when used. */
async function serverOnly(page: Page, control: Locator, { what, use }: { what: string; use?: () => Promise<void> }): Promise<void> {
  // Presence is asserted online before the drop, so absence here means the app hides it.
  if ((await control.count()) === 0) return note("not offered offline", what);
  const first = control.first();
  if (await first.isDisabled()) {
    const reason = `${(await first.getAttribute("title")) ?? ""} ${await textOutsideIndicator(page)}`;
    expect.soft(reason, `${what}: disabled but no reason given`).toMatch(REASON);
    return;
  }
  const before = new Set((await textOutsideIndicator(page)).split("\n"));
  const toastsBefore = monitor(page).toasts.length;
  // Only text that the action itself produced counts, never a reason already on screen.
  const raw = new Set<string>();
  const answers = async () => {
    const lines = [
      ...(await textOutsideIndicator(page)).split("\n").filter((line) => !before.has(line)),
      ...monitor(page).toasts.slice(toastsBefore),
    ];
    // Remembered even if it only flashes.
    for (const line of lines) if (RAW.test(line)) raw.add(line);
    return lines.filter((line) => REASON.test(line) && !RAW.test(line));
  };
  try {
    await (use ? use() : first.click({ timeout: 5_000 }));
    await expect.poll(answers, { message: `${what}: enabled, and using it explains nothing`, timeout: 6_000 }).not.toEqual([]);
    note("explained by", `${what}: ${JSON.stringify((await answers()).slice(0, 2))}`);
  } catch (err) {
    const appeared = (await textOutsideIndicator(page)).split("\n").filter((line) => !before.has(line)).slice(0, 6).join(" / ");
    expect.soft(`${String(err).split("\n")[0]} | new text: ${appeared} | url: ${new URL(page.url()).pathname}`, what).toBe("explained or disabled");
  }
  expect.soft([...raw], `${what}: raw error code shown to the user`).toEqual([]);
}

async function dismiss(page: Page): Promise<void> {
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  for (const close of await page.getByRole("button", { name: "Dismiss notification" }).all()) await close.click({ timeout: 2_000 }).catch(() => undefined);
}

type Drop = "offline" | Exclude<Mode, "up">;

async function disconnect(page: Page, drop: Drop): Promise<void> {
  await startPeriod(page);
  if (drop !== "offline") return proxy.set(drop);
  await page.context().setOffline(true);
  proxy.dropSockets(); // setOffline leaves open WebSockets alive in Chromium
}

/** A failed step is recorded and the case goes on. */
async function soft(name: string, fn: () => Promise<unknown>): Promise<void> {
  await test.step(name, async () => {
    try {
      await fn();
    } catch (err) {
      expect.soft(String(err).split("\n").slice(0, 3).join(" "), name).toBe("step completes");
    }
  });
}

async function openNav(page: Page, touch: boolean): Promise<void> {
  if (!touch) return;
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  if ((await page.locator(".app.sb-open").count()) === 0) await openDrawer(page);
}

const press = (control: Locator, touch: boolean) => (touch ? control.tap({ timeout: 5_000 }) : control.click({ timeout: 5_000 }));

/** Under a WebSocket-only drop HTTP works, so the page must load (or say why it cannot). */
async function loadsOrSaysWhy(page: Page, what: string): Promise<void> {
  await expect
    .soft.poll(async () => (await body(page).isVisible()) || REASON.test(await textOutsideIndicator(page)) || /reconnect/i.test(await textOutsideIndicator(page)), { message: what, timeout: 20_000 })
    .toBe(true);
}

async function uncached(page: Page, d: Seed, { drop, touch }: { drop: Drop; touch: boolean }): Promise<void> {
  if (drop !== "ws-down") return uncachedExplained(page, d, touch);
  const t = titles(d.s);
  await openFromSidebar(page, t.never, touch);
  await expect.soft(titleBox(page)).toHaveValue(t.never, { timeout: 15_000 });
  await loadsOrSaysWhy(page, "uncached page under a WebSocket-only drop loads or says why");
  await openFromSidebar(page, t.one, touch);
}

async function newPage(page: Page, d: Seed, { drop, touch }: { drop: Drop; touch: boolean }): Promise<void> {
  await openNav(page, touch);
  const create = page.locator(".sidebar").getByRole("button", { name: "New page in General", exact: true });
  await expect.soft(create.first(), "New page control").toHaveCount(1);
  if (drop === "ws-down") {
    await press(create, touch);
    await expect.soft(titleBox(page), "HTTP page creation still works").toHaveValue("", { timeout: 20_000 });
    await loadsOrSaysWhy(page, "the new page's editor becomes usable (or says why not)");
  } else {
    await serverOnly(page, create, { what: `New page, ${drop}`, use: () => press(create, touch) });
  }
  await dismiss(page);
  await openFromSidebar(page, titles(d.s).one, touch);
}


const DEVICES = [["desktop", null], ["Pixel 7", pixel7], ["iPhone 14", iphone14]] as const;
const DROPS: [Drop, string][] = [["offline", "browser offline"], ["refused", "server refused"], ["502", "server 502"], ["ws-down", "WebSocket-only drop"]];

for (const [name, device] of DEVICES) {
  const touch = device !== null;
  test.describe(`CUJ-17 ${name}`, () => {
    if (device !== null) test.use(device);

    for (const [drop, label] of DROPS) {
      test(`${label}: indicator, cached and uncached pages, New page, calm UI`, async ({ page, context }) => {
        const d = await seed(context, page);
        await warm(page, d, touch);
        await disconnect(page, drop);
        await indicatorShows(page, drop === "offline" ? 6_000 : 20_000);
        const box = await indicator(page).first().boundingBox({ timeout: 1_000 }).catch(() => null);
        if (box) expect.soft(box.x >= 0 && box.x + box.width <= page.viewportSize()!.width, "indicator fits the screen").toBe(true);
        await soft("cached pages", () => cachedReadable(page, d, touch));
        await soft("uncached page", () => uncached(page, d, { drop, touch }));
        await soft("New page", () => newPage(page, d, { drop, touch }));
        await calm(page, `${name} ${drop}`, drop === "offline" || drop === "ws-down" ? 0 : 1);
        if (drop === "ws-down") return;
        await soft("reload", async () => {
          await openFromSidebar(page, titles(d.s).one, touch);
          await page.reload();
          await expect.soft(body(page), `reload (${drop}) shows the cached page`).toContainText("alpha-line", { timeout: 30_000 });
          await expect.soft(page.getByText("502 Bad Gateway"), "raw gateway page shown").toHaveCount(0);
          await indicatorShows(page, 20_000);
          await calm(page, `${name} ${drop} after reload`, drop === "offline" ? 0 : 1);
        });
      });
    }

    test("slow network: loading states end, no false offline claim, no storm", async ({ page, context }) => {
      const d = await seed(context, page);
      const t = titles(d.s);
      await warm(page, d, touch);
      await startPeriod(page);
      proxy.delayMs = 3_000;
      proxy.dropSockets(); // sockets reconnect over the slow link
      const notOffline = () => expect.soft(page.locator(".offline-indicator__pill--offline"), "slow is not shown as offline").toHaveCount(0);
      const loadingOrDone = (what: string) =>
        expect.soft(page.locator("main .skeleton, main [aria-busy='true'], .page-body .bn-editor").or(page.getByText(/loading|connecting/i)).filter({ visible: true }).first(), `${what}: a loading state or content, not a blank`).toBeVisible({ timeout: 2_000 });
      await soft("cached page", async () => {
        await openFromSidebar(page, t.two, touch);
        await expect.soft(body(page), "cached page is readable while slow").toContainText("bravo-line", { timeout: 20_000 });
      });
      await soft("uncached page", async () => {
        await openFromSidebar(page, t.never, touch);
        await loadingOrDone("uncached page");
        await expect.soft(titleBox(page)).toHaveValue(t.never, { timeout: 40_000 });
        await expect.soft(body(page), "uncached page finishes loading").toBeVisible({ timeout: 40_000 });
        await notOffline();
      });
      await soft("New page", async () => {
        await openNav(page, touch);
        await press(page.locator(".sidebar").getByRole("button", { name: "New page in General", exact: true }), touch);
        await expect.soft(titleBox(page), "New page opens").toHaveValue("", { timeout: 40_000 });
        await expect.soft(body(page), "New page becomes editable").toBeVisible({ timeout: 40_000 });
      });
      await soft("reload", async () => {
        await openFromSidebar(page, t.one, touch);
        await page.reload();
        await expect.soft(body(page), "reload on a slow link ends in content").toContainText("alpha-line", { timeout: 60_000 });
        await notOffline();
      });
      await calm(page, `${name} slow network`);
      proxy.delayMs = 0;
    });

    test("browser offline: server-only actions are disabled with a reason or explained", async ({ page, context }) => {
      const d = await seed(context, page);
      const t = titles(d.s);
      await warm(page, d, touch);
      const settings = async (tab: string): Promise<void> => {
        await openNav(page, touch);
        await press(page.locator(".account-switcher__trigger"), touch);
        await press(page.locator(".account-switcher__popover").getByRole("link", { name: "Settings", exact: true }), touch);
        await press(page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: tab, exact: true }), touch);
        await page.waitForTimeout(1_500);
      };
      const toPageOne = async (): Promise<void> => {
        await dismiss(page);
        try {
          await openFromSidebar(page, t.one, touch);
          await expect(body(page)).toContainText("alpha-line", { timeout: 5_000 });
        } catch {
          await page.goto(d.base);
          await openFromSidebar(page, t.one, touch);
          await expect(body(page)).toContainText("alpha-line");
        }
      };
      const teamNew = page.locator(".sidebar").getByRole("button", { name: "New page in General", exact: true });
      // On a phone this one sits in the drawer.
      const otherNew = page.locator(".sidebar").getByRole("button", { name: "New page", exact: true });
      const actions = page.getByRole("button", { name: "Page actions" }).filter({ visible: true });
      const item = (label: RegExp) => page.getByRole("menuitem", { name: label }).or(page.getByRole("button", { name: label })).first();
      const slashImage = page.getByRole("option", { name: /Image/ });
      const openSlash = async (): Promise<void> => {
        await press(body(page).locator(".bn-block-content").filter({ hasText: "alpha-line" }), touch);
        await page.keyboard.press("End");
        await page.keyboard.press("Enter");
        await page.keyboard.type("/image");
      };
      const tabbed = [
        ["Members", "Invite member", "Invite"],
        ["Teamspaces", "New teamspace", "New teamspace"],
        ["API tokens", "New token", "Create API token (MCP)"],
      ] as const;

      // Every control must exist online, so that a renamed label fails instead of passing as "not offered".
      await openNav(page, touch);
      await expect(teamNew, "online: New page in teamspace").toBeVisible();
      await dismiss(page);
      await toPageOne();
      await openNav(page, touch);
      await expect(otherNew, "online: other New page button").toBeVisible();
      // Close the drawer again: the page under it is inert. The scrim shows at the right edge.
      if (touch) await page.touchscreen.tap(page.viewportSize()!.width - 5, 400);
      await press(actions, touch);
      await expect(item(/Move to Trash/), "online: Move to Trash").toBeVisible();
      await expect(item(/Duplicate/), "online: Duplicate").toBeVisible();
      await dismiss(page);
      await openSlash();
      await expect(slashImage.first(), "online: Image block").toBeVisible();
      await page.keyboard.press("Escape");
      for (let i = 0; i < "/image".length + 1; i++) await page.keyboard.press("Backspace");
      await openFromSidebar(page, t.db, touch);
      await expect(page.locator("button.new-main").first(), "online: New database row").toBeVisible();
      for (const [tab, button] of tabbed) {
        await settings(tab);
        await expect(page.getByRole("button", { name: button, exact: true }), `online: ${button}`).toBeVisible();
        await toPageOne();
      }

      await disconnect(page, "offline");
      await expect.soft(indicator(page).first()).toBeVisible({ timeout: 6_000 });
      let explained = 0;
      /** One action, one explanation at most. */
      const act = async (what: string, fn: () => Promise<void>): Promise<void> => {
        const before = monitor(page).toasts.length;
        await soft(what, fn);
        const shown = monitor(page).toasts.length - before;
        expect.soft(shown, `${what}: toasts for one action`).toBeLessThanOrEqual(1);
        explained += Math.min(shown, 1);
        await soft(`back to page one after ${what}`, toPageOne);
      };

      await act("New page in teamspace", async () => {
        await openNav(page, touch);
        await serverOnly(page, teamNew, { what: "New page in teamspace", use: () => press(teamNew, touch) });
      });
      await act("other New page button", async () => {
        await openNav(page, touch);
        await serverOnly(page, otherNew, { what: "other New page button", use: () => press(otherNew, touch) });
      });
      for (const label of [/Move to Trash/, /Duplicate/]) {
        await act(label.source, () =>
          serverOnly(page, actions, { what: label.source, use: async () => {
            await press(actions, touch);
            await press(item(label), touch);
          } }),
        );
      }
      await act("Upload an image", async () => {
        await openSlash();
        if ((await slashImage.count()) === 0) return note("not offered offline", "Image block");
        await press(slashImage.first(), touch);
        const input = page.locator('input[type="file"]').last();
        if ((await input.count()) === 0 || (await input.isDisabled())) {
          expect.soft(await textOutsideIndicator(page), "upload unavailable but not explained").toMatch(REASON);
          return;
        }
        await input.setInputFiles({ name: "dot.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpbXAAAAABJRU5ErkJggg==", "base64") }, { timeout: 8_000 });
        // BlockNote shows its upload error for only a few seconds: look for it at once.
        const error = page.locator(".bn-error-text");
        await expect.soft(error.or(page.getByText(REASON).filter({ visible: true })).first(), "upload offline gives feedback").toBeVisible({ timeout: 5_000 });
        const shown = (await error.count()) > 0 ? await error.first().innerText() : "";
        note("upload feedback", JSON.stringify(shown));
        expect.soft(await textOutsideIndicator(page), `upload feedback never says why (saw ${JSON.stringify(shown)})`).toMatch(REASON);
        if (shown) {
          await expect(error).toHaveCount(0, { timeout: 10_000 }).then(() => note("upload feedback", "gone again within 10 s"), () => note("upload feedback", "still shown after 10 s"));
        }
      });
      await act("New database row", async () => {
        await openFromSidebar(page, t.db, touch);
        const row = page.locator("button.new-main");
        await serverOnly(page, row, { what: "New database row", use: () => press(row.first(), touch) });
      });
      for (const [tab, button, what] of tabbed) {
        await act(what, async () => {
          await settings(tab);
          const control = page.getByRole("button", { name: button, exact: true });
          // A tab that hides its action must say why, not just be blank.
          if ((await control.count()) === 0) expect.soft(await textOutsideIndicator(page), `${what}: hidden without a reason`).toMatch(REASON);
          await serverOnly(page, control, { what, use: async () => {
            await press(control, touch);
            const dialog = page.getByRole("dialog").last();
            // A dialog may open, as long as submitting it explains the connection.
            const submit = dialog.getByRole("button", { name: /^(Create|Invite|Send|Create token|Create teamspace|Create link)/ }).last();
            if ((await submit.count()) === 0) return;
            const text = dialog.getByRole("textbox").first();
            if ((await text.count()) > 0) await text.fill((await text.getAttribute("type")) === "email" ? uniqueEmail("c17i") : "Offline try");
            await press(submit, touch);
          } });
        });
      }
      await calm(page, `${name} after trying server-only actions`, explained);
      await context.setOffline(false);
    });
  });
}
