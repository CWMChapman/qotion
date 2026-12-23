import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import WebSocket from "ws";
import * as Y from "yjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PageId } from "@tn/core/contracts";
import { FIXED_NOW } from "../../../../../test/harness/clock.ts";
import { seedPage } from "../../../../../test/harness/content.ts";
import { closeTestDb, getTestDb } from "../../../../../test/harness/db.ts";
import { seedUser } from "../../../identity/test-helpers.ts";
import { seedTeam } from "../../../workspaces/test-helpers.ts";
import { pages } from "../../pages/tables.ts";
import { pageDocs } from "../tables.ts";
import { collabUrl, connectClient, seedWorld, startHarness, type Harness } from "./test-helpers.ts";

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});

afterAll(async () => {
  await h.close();
  await closeTestDb();
});

const db = () => getTestDb();

async function storedDoc(pageId: PageId): Promise<Y.Doc> {
  const [row] = await db().orm.select().from(pageDocs).where(eq(pageDocs.pageId, pageId));
  const doc = new Y.Doc();
  Y.applyUpdate(doc, row?.ydoc ?? new Uint8Array());
  return doc;
}

async function docRowCount(pageId: PageId): Promise<number> {
  return (await db().orm.select().from(pageDocs).where(eq(pageDocs.pageId, pageId))).length;
}

describe("read-only rules", () => {
  it("an editor that sends editorSchemaVersion 0 is read-only and its edit is not applied", async () => {
    const w = await seedWorld();
    const c = connectClient(h, { cookie: h.signIn(w.owner), user: w.owner, pageId: w.pageId, editorSchemaVersion: 0 });
    await c.synced;
    expect(await c.nextStateless()).toEqual({ type: "read-only", reason: "editor-outdated" });
    c.doc.getMap("m").set("k", 1);
    await h.barrier(c);
    expect(h.collab.hocuspocus.documents.get(w.pageId)?.getMap("m").has("k")).toBe(false);
    expect((await storedDoc(w.pageId)).getMap("m").has("k")).toBe(false);
  });

  it("an editor older than the stored schema version is read-only", async () => {
    const w = await seedWorld();
    await db().orm.update(pageDocs).set({ schemaVersion: 2 }).where(eq(pageDocs.pageId, w.pageId));
    const c = connectClient(h, { cookie: h.signIn(w.owner), user: w.owner, pageId: w.pageId, editorSchemaVersion: 1 });
    await c.synced;
    expect(await c.nextStateless()).toEqual({ type: "read-only", reason: "editor-outdated" });
    c.destroy();
  });

  it("a v1 editor is read-only on a page still stored at v1, before the load stamps it", async () => {
    const w = await seedWorld();
    await db().orm.update(pageDocs).set({ schemaVersion: 1 }).where(eq(pageDocs.pageId, w.pageId));
    const c = connectClient(h, { cookie: h.signIn(w.owner), user: w.owner, pageId: w.pageId, editorSchemaVersion: 1 });
    await c.synced;
    expect(await c.nextStateless()).toEqual({ type: "read-only", reason: "editor-outdated" });
    c.destroy();
  });

  it("a trashed page is read-only; restoring it and re-checking makes it writable and edits persist", async () => {
    const w = await seedWorld();
    await db()
      .orm.update(pages)
      .set({ trashedAt: FIXED_NOW, trashedBy: w.owner.id, trashedRootId: w.pageId })
      .where(eq(pages.id, w.pageId));
    const c = connectClient(h, { cookie: h.signIn(w.owner), user: w.owner, pageId: w.pageId });
    await c.synced;
    expect(await c.nextStateless()).toEqual({ type: "read-only", reason: "trashed" });

    await db().orm.update(pages).set({ trashedAt: null, trashedBy: null, trashedRootId: null }).where(eq(pages.id, w.pageId));
    await h.collab.recheckPageConnections([w.pageId]);
    expect(await c.nextStateless()).toEqual({ type: "writable" });

    c.doc.getMap("m").set("k", 2);
    await h.barrier(c);
    const saved = h.nextStore();
    h.collab.hocuspocus.flushPendingStores();
    await saved;
    expect((await storedDoc(w.pageId)).getMap("m").get("k")).toBe(2);
  });

  it("a stored doc over 8 MiB opens read-only as too-large", async () => {
    const w = await seedWorld();
    const big = new Y.Doc();
    big.getText("t").insert(0, "x".repeat(8 * 1024 * 1024 + 1));
    await db().orm.update(pageDocs).set({ ydoc: Buffer.from(Y.encodeStateAsUpdate(big)) }).where(eq(pageDocs.pageId, w.pageId));
    const c = connectClient(h, { cookie: h.signIn(w.owner), user: w.owner, pageId: w.pageId });
    await c.synced;
    expect(await c.nextStateless()).toEqual({ type: "read-only", reason: "too-large" });
    c.destroy();
  });
});

describe("who may open a document", () => {
  it("rejects a user who is not a member of the workspace", async () => {
    const w = await seedWorld();
    const outsider = await seedUser(db(), { email: `out-${randomUUID()}@example.test`, name: "Out" });
    const c = connectClient(h, { cookie: h.signIn(outsider), user: outsider, pageId: w.pageId });
    expect(await c.authFailed).toBe("permission-denied");
  });

  it("rejects a workspace member who is not in the page's private team", async () => {
    const w = await seedWorld();
    const team = await seedTeam(db(), { workspaceId: w.workspaceId, name: "Secret", visibility: "private" });
    const secret = await seedPage(db().orm, { workspaceId: w.workspaceId, teamId: team, createdBy: w.owner.id });
    const c = connectClient(h, { cookie: h.signIn(w.member), user: w.member, pageId: secret });
    expect(await c.authFailed).toBe("permission-denied");
    expect(h.collab.hocuspocus.documents.has(secret)).toBe(false);
  });

  it("rejects an unknown page id and creates no page_docs row or in-memory document", async () => {
    const w = await seedWorld();
    const unknown = PageId.parse(randomUUID());
    const c = connectClient(h, { cookie: h.signIn(w.owner), user: w.owner, pageId: unknown });
    expect(await c.authFailed).toBe("permission-denied");
    expect(await docRowCount(unknown)).toBe(0);
    expect(h.collab.hocuspocus.documents.has(unknown)).toBe(false);
  });

  it("rejects a page that has no page_docs row and does not create one", async () => {
    const w = await seedWorld();
    await db().orm.delete(pageDocs).where(eq(pageDocs.pageId, w.pageId));
    const c = connectClient(h, { cookie: h.signIn(w.owner), user: w.owner, pageId: w.pageId });
    expect(await c.authFailed).toBe("permission-denied");
    expect(await docRowCount(w.pageId)).toBe(0);
  });

  it("grants nothing for client-supplied system, user or workspace parameters or a system token", async () => {
    const w = await seedWorld();
    const outsider = await seedUser(db(), { email: `out-${randomUUID()}@example.test`, name: "Out" });
    const c = connectClient(h, {
      cookie: h.signIn(outsider),
      user: outsider,
      pageId: w.pageId,
      token: "system",
      extraQuery: { system: "true", userId: w.owner.id, workspaceId: w.workspaceId, role: "owner" },
    });
    expect(await c.authFailed).toBe("permission-denied");
  });
});

describe("awareness", () => {
  it("drops a state that claims another user and replaces the shown name with the session's", async () => {
    const w = await seedWorld();
    const a = connectClient(h, { cookie: h.signIn(w.owner), user: w.owner, pageId: w.pageId, awareness: true });
    const b = connectClient(h, { cookie: h.signIn(w.member), user: w.member, pageId: w.pageId, awareness: true });
    await Promise.all([a.synced, b.synced]);
    const seen: unknown[] = [];
    const aId = a.doc.clientID;
    const final = new Promise<void>((resolve) => {
      b.provider.awareness?.on("change", () => {
        const user = b.provider.awareness?.getStates().get(aId)?.["user"];
        if (user === undefined) return;
        seen.push(user);
        if (Reflect.get(user, "color") === "#112233") resolve();
      });
    });
    a.provider.setAwarenessField("user", { id: w.member.id, name: "Impostor", color: "#ff0000" });
    a.provider.setAwarenessField("user", { id: w.owner.id, name: "Admin", color: "#112233" });
    await final;
    expect(seen).toEqual([{ id: w.owner.id, name: "Ada Owner", color: "#112233" }]);
    a.destroy();
    b.destroy();
  });
});

describe("limits", () => {
  it("refuses the 21st socket of one user with 429", async () => {
    const w = await seedWorld();
    const cookie = h.signIn(w.owner);
    const open: WebSocket[] = [];
    const connect = (): Promise<number> =>
      new Promise((resolve) => {
        const ws = new WebSocket(collabUrl(h, w.owner), { headers: { cookie: `tn-fake=${cookie}`, origin: h.server.origin } });
        ws.on("open", () => {
          open.push(ws);
          resolve(101);
        });
        ws.on("unexpected-response", (_req, res) => resolve(res.statusCode ?? 0));
        ws.on("error", () => undefined);
      });
    const statuses: number[] = [];
    for (let i = 0; i < 21; i += 1) statuses.push(await connect());
    expect(statuses.slice(0, 20).every((s) => s === 101)).toBe(true);
    expect(statuses[20]).toBe(429);
    for (const ws of open) ws.close();
  });

  it("closes a socket that sends more than 200 messages in a second with 4429", async () => {
    const w = await seedWorld();
    const cookie = h.signIn(w.owner);
    const ws = new WebSocket(collabUrl(h, w.owner), { headers: { cookie: `tn-fake=${cookie}`, origin: h.server.origin } });
    const closed = new Promise<number>((resolve) => ws.on("close", (code) => resolve(code)));
    await new Promise((resolve) => ws.on("open", resolve));
    // A well-formed frame: the document name as a var string, then the query-awareness message type (3).
    const frame = Buffer.concat([Buffer.from([w.pageId.length]), Buffer.from(w.pageId), Buffer.from([3])]);
    for (let i = 0; i < 250; i += 1) ws.send(frame);
    expect(await closed).toBe(4429);
  });

  it("refuses the 21st document on one socket", async () => {
    const w = await seedWorld();
    const cookie = h.signIn(w.owner);
    const extra = await Promise.all(
      Array.from({ length: 20 }, () => seedPage(db().orm, { workspaceId: w.workspaceId, teamId: w.teamId, createdBy: w.owner.id })),
    );
    const first = connectClient(h, { cookie, user: w.owner, pageId: w.pageId });
    const rest = extra.slice(0, 19).map((pageId) => connectClient(h, { cookie, user: w.owner, pageId, shareSocket: first.socket }));
    await Promise.all([first.synced, ...rest.map((c) => c.synced)]);
    const last = connectClient(h, { cookie, user: w.owner, pageId: extra[19] ?? w.pageId, shareSocket: first.socket });
    expect(await last.authFailed).toBe("too-many-documents");
  });
});
