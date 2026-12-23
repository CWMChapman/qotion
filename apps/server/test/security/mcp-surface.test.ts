// What a bearer can and cannot reach, the rate limits,
// the silence of /ws and the log hygiene of the OAuth flow, all against the full app on a
// real socket. The app logs at info into `logLines`, so the whole file's traffic is what the secrets-in-logs test scans.
import os from "node:os";
import { Writable } from "node:stream";
import { DOC_SCHEMA_VERSION, PROTOCOL, type WorkspaceId } from "@tn/core/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { buildApp } from "../../src/app.ts";
import { createDb } from "../../src/db/client.ts";
import { loadEnv } from "../../src/env.ts";
import { loggerOptions } from "../../src/http/logging.ts";
import { DEFAULT_WEB_ROOT } from "../../src/http/web.ts";
import { seedMember, seedWorkspace } from "../../src/modules/workspaces/test-helpers.ts";
import { closeTestDb, getTestDb } from "../harness/db.ts";
import {
  APP_ORIGIN,
  asUser,
  callTool,
  createPat,
  FULL_ENV,
  mcpPost,
  nextIp,
  obtainMcpToken,
  registerClientRaw,
  signInTestUser,
  type TestUser,
} from "../harness/oauth-flow.ts";

const db = getTestDb();
const logLines: string[] = [];
const FAKE_PAT = `tn_pat_${"A".repeat(43)}`;
const TOOLS_LIST = { jsonrpc: "2.0", id: 1, method: "tools/list" };

let app: FastifyInstance;
let wsUrl: string;
let alice: TestUser;
let bob: TestUser;
let shared: { workspaceId: WorkspaceId; teamId: string };
let oauthToken: string;
let pat: { token: string; tokenId: string };

async function buildLoggedApp(): Promise<FastifyInstance> {
  const env = loadEnv({ NODE_ENV: "test", DATABASE_URL: loadEnv().databaseUrl, LOG_LEVEL: "info", WEB_MODE: "off", ...FULL_ENV });
  const stream = new Writable({
    write(chunk: Buffer, _enc, done) {
      logLines.push(chunk.toString());
      done();
    },
  });
  const logger = { ...loggerOptions({ logLevel: "info" }), stream };
  const own = createDb({ databaseUrl: env.databaseUrl, dbPoolSize: 4 });
  const web = { mode: env.webMode, webRoot: DEFAULT_WEB_ROOT, host: env.host, hmrPort: false as const, cacheDir: os.tmpdir() };
  const built = await buildApp({ env, db: own, logger, web });
  built.addHook("onClose", async () => own.close());
  await built.ready();
  return built;
}

type Feed = { ws: WebSocket; next: () => Promise<Record<string, unknown>> };

function openFeed(user: TestUser): Feed {
  const qs = new URLSearchParams({ account: "0", user: user.userId });
  const ws = new WebSocket(`${wsUrl}/ws?${qs.toString()}`, { headers: { cookie: user.cookie, origin: APP_ORIGIN } });
  const queue: Array<Record<string, unknown>> = [];
  const waiters: Array<(m: Record<string, unknown>) => void> = [];
  ws.on("message", (raw) => {
    const msg = JSON.parse(raw.toString()) as Record<string, unknown>;
    const waiter = waiters.shift();
    if (waiter === undefined) queue.push(msg);
    else waiter(msg);
  });
  const next = () => {
    const item = queue.shift();
    if (item !== undefined) return Promise.resolve(item);
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      waiters.push(resolve);
      ws.once("close", (code) => reject(new Error(`ws closed (${code}) before a message`)));
    });
  };
  return { ws, next };
}

async function hello(feed: Feed, since: { seq: number; epoch: string } | null): Promise<Array<Record<string, unknown>>> {
  if (feed.ws.readyState !== WebSocket.OPEN) await new Promise((resolve) => feed.ws.once("open", resolve));
  feed.ws.send(
    JSON.stringify({ type: "hello", protocol: PROTOCOL, workspaceId: shared.workspaceId, since: since?.seq ?? null, epoch: since?.epoch ?? null }),
  );
  return readUntil(feed, (m) => m["type"] === "caught_up");
}

async function readUntil(feed: Feed, done: (m: Record<string, unknown>) => boolean): Promise<Array<Record<string, unknown>>> {
  const seen: Array<Record<string, unknown>> = [];
  for (;;) {
    const msg = await feed.next();
    seen.push(msg);
    if (done(msg)) return seen;
  }
}

/** Resolves with the HTTP status of a refused WebSocket upgrade; rejects when the upgrade is accepted. */
function upgradeStatus(url: string, headers: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { headers });
    ws.once("unexpected-response", (_req, res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    ws.once("open", () => {
      ws.close();
      reject(new Error(`upgrade to ${url} was accepted`));
    });
  });
}

function pinned(user: TestUser, token: string): Record<string, string> {
  return { authorization: `Bearer ${token}`, "x-tn-account": "0", "x-tn-user": user.userId };
}

beforeAll(async () => {
  app = await buildLoggedApp();
  alice = await signInTestUser(app, "alice");
  bob = await signInTestUser(app, "bob");
  shared = await seedWorkspace(db, { owner: { id: alice.userId, email: alice.email, name: "alice", image: null } });
  await seedMember(db, { workspaceId: shared.workspaceId, userId: bob.userId });
  oauthToken = (await obtainMcpToken(app, { user: alice, workspaceIds: [shared.workspaceId], clientName: "Surface" })).accessToken;
  pat = await createPat(app, { user: alice, workspaceId: shared.workspaceId, scope: "read_write" });
  await app.listen({ host: "127.0.0.1", port: 0 });
  const address = app.server.address();
  if (address === null || typeof address === "string") throw new Error("the test server is not listening on a TCP port");
  wsUrl = `ws://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await app.close();
  await closeTestDb();
});

describe("a bearer is not a session", () => {
  it.each(["access token", "PAT"])("%s as Bearer without a cookie authenticates nothing outside /mcp", async (kind) => {
    const token = kind === "PAT" ? pat.token : oauthToken;
    const headers = pinned(alice, token);
    const list = await app.inject({ method: "GET", url: "/api/v1/workspaces", headers });
    expect(list.statusCode).toBe(401);
    const write = await app.inject({
      method: "POST",
      url: `/api/v1/workspaces/${shared.workspaceId}/pages`,
      headers: { ...headers, origin: APP_ORIGIN, "content-type": "application/json" },
      payload: JSON.stringify({ teamId: shared.teamId, parentPageId: null, afterId: null, title: "Bearer page" }),
    });
    expect(write.statusCode).toBe(401);
    const created = await db.pool.query(`SELECT 1 FROM pages WHERE title = 'Bearer page'`);
    expect(created.rowCount).toBe(0);
    for (const url of ["/api/auth/get-session", "/api/auth/multi-session/list-device-sessions"]) {
      const res = await app.inject({ method: "GET", url, headers: { authorization: `Bearer ${token}` } });
      expect(res.statusCode, url).toBe(404);
    }
    const query = new URLSearchParams({ account: "0", user: alice.userId, editorSchemaVersion: String(DOC_SCHEMA_VERSION) }).toString();
    const socketHeaders = { authorization: `Bearer ${token}`, origin: APP_ORIGIN };
    expect(await upgradeStatus(`${wsUrl}/ws?${query}`, socketHeaders)).toBe(401);
    expect(await upgradeStatus(`${wsUrl}/collab?${query}`, socketHeaders)).toBe(401);
  });
});

describe("/mcp session ids and Origin", () => {
  it("answers 401 to an Mcp-Session-Id without a bearer", async () => {
    const res = await mcpPost(app, { headers: { "mcp-session-id": "0b1b2c3d" }, body: TOOLS_LIST });
    expect(res.statusCode).toBe(401);
  });

  it("accepts a bearer without Origin and rejects a foreign Origin", async () => {
    const ok = await mcpPost(app, { token: pat.token, body: TOOLS_LIST });
    expect(ok.statusCode).toBe(200);
    expect(ok.json<{ result: { tools: unknown[] } }>().result.tools.length).toBeGreaterThan(0);
    const evil = await mcpPost(app, { token: pat.token, headers: { origin: "http://evil.example" }, body: TOOLS_LIST });
    expect(evil.statusCode).toBe(403);
    expect((await callTool(app, { token: oauthToken, name: "list_users" })).code).toBeNull();
  });
});

describe("limits in front of the database", () => {
  it("answers 429 to the 11th registration in an hour from one address", async () => {
    const ip = nextIp();
    const statuses: number[] = [];
    for (let i = 0; i < 11; i += 1) {
      statuses.push((await registerClientRaw(app, { clientName: `Burst ${i}`, ip })).statusCode);
    }
    expect(statuses.slice(0, 10)).toEqual(Array<number>(10).fill(201));
    expect(statuses[10]).toBe(429);
  });

  it("answers 429 to a burst of invalid tn_pat_ bearers, even for a valid token afterwards", async () => {
    const ip = nextIp();
    const statuses: number[] = [];
    for (let i = 0; i < 31; i += 1) statuses.push((await mcpPost(app, { token: FAKE_PAT, ip, body: TOOLS_LIST })).statusCode);
    expect(statuses.slice(0, 30)).toEqual(Array<number>(30).fill(401));
    expect(statuses[30]).toBe(429);
    expect((await mcpPost(app, { token: pat.token, ip, body: TOOLS_LIST })).statusCode).toBe(429);
  });
});

describe("nothing about connections reaches /ws", () => {
  it("shows member B's live socket and its replay only the page event, never consent, grant or token activity", async () => {
    const live = openFeed(bob);
    try {
      const caught = (await hello(live, null)).at(-1) ?? {};
      const since = { seq: caught["seq"] as number, epoch: caught["epoch"] as string };
      const token = await obtainMcpToken(app, { user: alice, workspaceIds: [shared.workspaceId], clientName: "Quiet" });
      const revoked = await asUser(app, alice, { method: "DELETE", url: `/api/v1/me/mcp-grants/${token.consentId}` });
      expect(revoked.statusCode).toBe(204);
      const own = await createPat(app, { user: alice, workspaceId: shared.workspaceId, scope: "read" });
      const removed = await asUser(app, alice, {
        method: "DELETE",
        url: `/api/v1/workspaces/${shared.workspaceId}/api-tokens/${own.tokenId}`,
      });
      expect(removed.statusCode).toBe(204);
      const sentinel = await asUser(app, alice, {
        method: "POST",
        url: `/api/v1/workspaces/${shared.workspaceId}/pages`,
        payload: { teamId: shared.teamId, parentPageId: null, afterId: null, title: "Sentinel" },
      });
      expect(sentinel.statusCode).toBe(201);

      const liveSeen = await readUntil(live, (m) => m["event"] === "page.created");
      const replay = openFeed(bob);
      try {
        const replayed = await hello(replay, since);
        for (const seen of [liveSeen, replayed]) {
          expect(seen.some((m) => m["event"] === "page.created")).toBe(true);
          expect(seen.every((m) => typeof m["event"] !== "string" || String(m["event"]).startsWith("page."))).toBe(true);
          expect(JSON.stringify(seen)).not.toMatch(/consent|grant|api_token|tn_pat_|oauth|mcp/i);
        }
      } finally {
        replay.ws.close();
      }
    } finally {
      live.ws.close();
    }
  });
});

describe("secrets stay out of the logs", () => {
  it("logs no refresh token, verifier, PAT, oauthQuery or signature across a full OAuth flow and a PAT create", async () => {
    const flow = await obtainMcpToken(app, { user: alice, workspaceIds: [shared.workspaceId], clientName: "Logged" });
    const created = await createPat(app, { user: alice, workspaceId: shared.workspaceId, scope: "read" });
    const logs = logLines.join("");
    expect(logs.length).toBeGreaterThan(0);
    expect(logs).toContain("/api/auth/oauth2/token");
    for (const secret of [flow.refreshToken, flow.accessToken, created.token, pat.token]) expect(logs).not.toContain(secret);
    expect(logs).not.toMatch(/tn_pat_[A-Za-z0-9_-]{10,}/);
    expect(logs).not.toMatch(/[?&](?:oauthQuery|sig|code_challenge|code)=(?!\[redacted\])/);
    expect(logs).not.toMatch(/code_verifier["']?\s*[:=]\s*["']?(?!\[redacted\])[A-Za-z0-9_-]{20,}/);
    expect(logs).not.toMatch(/refresh_token["']?\s*[:=]\s*["']?(?!\[redacted\])[A-Za-z0-9_-]{20,}/);
  });
});

describe("tool calls are logged without their arguments", () => {
  const lines = (tool: string): Array<Record<string, unknown>> =>
    logLines
      .join("")
      .split("\n")
      .filter((line) => line.includes('"mcp tool call"') && line.includes(`"mcpTool":"${tool}"`))
      .map((line) => JSON.parse(line) as Record<string, unknown>);

  it("logs one line per call with the outcome, duration and batch size, and never the content", async () => {
    const secret = { title: "Secret-Title-7f3a", content: "Body-Secret-91c2 <callout icon=\"💡\">Callout-Secret-55d0</callout>" };
    const pages = [secret, { title: "Second-Title-0b1e" }];
    const created = await callTool(app, { token: pat.token, name: "create_pages", args: { parent: { team_id: shared.teamId }, pages } });
    expect(created.code).toBeNull();
    const missing = await callTool(app, { token: pat.token, name: "update_page", args: { page_id: "00000000-0000-7000-8000-00000000dead", title: "Missing-Title-4e4e" } });
    expect(missing.isError).toBe(true);

    expect(lines("create_pages").at(-1)).toMatchObject({ outcome: "ok", items: 2, durationMs: expect.any(Number) });
    expect(lines("update_page").at(-1)).toMatchObject({ outcome: missing.code, errorMessage: expect.any(String) });
    expect(lines("update_page").at(-1)).not.toHaveProperty("items");
    const logs = logLines.join("");
    for (const value of [secret.title, "Body-Secret-91c2", "Callout-Secret-55d0", "Second-Title-0b1e", "Missing-Title-4e4e", "00000000-0000-7000-8000-00000000dead"]) {
      expect(logs).not.toContain(value);
    }
  });
});
