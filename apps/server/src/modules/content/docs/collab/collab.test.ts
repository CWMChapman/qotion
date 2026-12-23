import WebSocket from "ws";
import * as Y from "yjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeTestDb, getTestDb } from "../../../../../test/harness/db.ts";
import { pageDocs } from "../tables.ts";
import { eq } from "drizzle-orm";
import {
  collabUrl,
  connectClient,
  seedWorld,
  startHarness,
  type Client,
  type Harness,
  type World,
} from "./test-helpers.ts";

let h: Harness;
let world: World;

beforeAll(async () => {
  h = await startHarness();
  world = await seedWorld();
});

afterAll(async () => {
  await h.close();
  await closeTestDb();
});

/** The HTTP status of a refused upgrade, or 101 when it was accepted. */
function upgradeStatus(url: string, headers: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { headers });
    ws.on("unexpected-response", (_req, res) => {
      resolve(res.statusCode ?? 0);
      ws.terminate();
    });
    ws.on("open", () => {
      resolve(101);
      ws.close();
    });
    ws.on("error", (err) => {
      if (!err.message.startsWith("Unexpected server response")) reject(err);
    });
  });
}

function nextKey(doc: Y.Doc, key: string): Promise<unknown> {
  const map = doc.getMap("m");
  if (map.has(key)) return Promise.resolve(map.get(key));
  return new Promise((resolve) => {
    map.observe(() => {
      if (map.has(key)) resolve(map.get(key));
    });
  });
}

async function connectTwo(): Promise<{ a: Client; b: Client; cookieA: string }> {
  const cookieA = h.signIn(world.owner);
  const cookieB = h.signIn(world.member);
  const a = connectClient(h, { cookie: cookieA, user: world.owner, pageId: world.pageId });
  const b = connectClient(h, { cookie: cookieB, user: world.member, pageId: world.pageId });
  await Promise.all([a.synced, b.synced]);
  return { a, b, cookieA };
}

describe("GET /collab (WebSocket)", () => {
  it("delivers A's edit to B and saves it to page_docs", async () => {
    const { a, b } = await connectTwo();
    a.doc.getMap("m").set("hello", "world");
    expect(await nextKey(b.doc, "hello")).toBe("world");

    const saved = h.nextStore();
    a.destroy();
    b.destroy();
    expect(await saved).toBe(world.pageId);

    const [row] = await getTestDb().orm.select().from(pageDocs).where(eq(pageDocs.pageId, world.pageId));
    const stored = new Y.Doc();
    Y.applyUpdate(stored, row?.ydoc ?? new Uint8Array());
    expect(stored.getMap("m").get("hello")).toBe("world");
  });

  it("refuses a foreign Origin with 403", async () => {
    const cookie = h.signIn(world.owner);
    const status = await upgradeStatus(collabUrl(h, world.owner), { cookie: `tn-fake=${cookie}`, origin: "http://evil.example" });
    expect(status).toBe(403);
  });

  it("refuses a missing Origin with 403", async () => {
    const cookie = h.signIn(world.owner);
    expect(await upgradeStatus(collabUrl(h, world.owner), { cookie: `tn-fake=${cookie}` })).toBe(403);
  });

  it("answers 401 without a session", async () => {
    expect(await upgradeStatus(collabUrl(h, world.owner), { origin: h.server.origin })).toBe(401);
  });

  it("answers 409 when the pinned user is not the session's user", async () => {
    const cookie = h.signIn(world.owner);
    const status = await upgradeStatus(collabUrl(h, world.member), { cookie: `tn-fake=${cookie}`, origin: h.server.origin });
    expect(status).toBe(409);
  });

  it.each([
    ["account out of range", "account=9&user=01950000-0000-7000-8000-000000000001&editorSchemaVersion=1"],
    ["user is not an id", "account=0&user=nobody&editorSchemaVersion=1"],
    ["editorSchemaVersion missing", "account=0&user=01950000-0000-7000-8000-000000000001"],
    ["editorSchemaVersion not a number", "account=0&user=01950000-0000-7000-8000-000000000001&editorSchemaVersion=x"],
  ])("answers 400 for a bad query: %s", async (_name, query) => {
    const cookie = h.signIn(world.owner);
    const status = await upgradeStatus(`${h.server.wsUrl}/collab?${query}`, {
      cookie: `tn-fake=${cookie}`,
      origin: h.server.origin,
    });
    expect(status).toBe(400);
  });

  it("lets server code write through a direct connection, saved like any other edit", async () => {
    const w = await seedWorld();
    const direct = await h.collab.hocuspocus.openDirectConnection(w.pageId, { kind: "server-writer" });
    await direct.transact((doc) => {
      doc.getMap("m").set("fromServer", true);
    });
    const saved = h.nextStore();
    await direct.disconnect();
    expect(await saved).toBe(w.pageId);

    const [row] = await getTestDb().orm.select().from(pageDocs).where(eq(pageDocs.pageId, w.pageId));
    const stored = new Y.Doc();
    Y.applyUpdate(stored, row?.ydoc ?? new Uint8Array());
    expect(stored.getMap("m").get("fromServer")).toBe(true);
  });
});
