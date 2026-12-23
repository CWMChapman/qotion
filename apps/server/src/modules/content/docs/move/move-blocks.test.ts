import { ACCOUNT_HEADER, ApiError, MoveBlocksResponse, USER_HEADER, type PageId, type TeamId, type UserId, type WorkspaceId } from "@tn/core/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { buildTestApp } from "../../../../../test/harness/app.ts";
import { FIXED_NOW } from "../../../../../test/harness/clock.ts";
import { seedPage, seedPageDoc } from "../../../../../test/harness/content.ts";
import { closeTestDb, getTestDb } from "../../../../../test/harness/db.ts";
import type { ServiceCtx } from "../../../../db/ctx.ts";
import type { WriteDeps } from "../../../../db/withWrite.ts";
import { ctxPlugin } from "../../../../http/ctx.ts";
import { securityPlugin } from "../../../../http/security.ts";
import { newId } from "../../../../ids.ts";
import type { BusMessage } from "../../../../infra/bus/port.ts";
import { seedTeam, seedTeamMember, seedWorkspace } from "../../../workspaces/test-helpers.ts";
import { createWorkspaceAccess } from "../../../workspaces/index.ts";
import { createPagesPort } from "../../pages/access.ts";
import { pagesRoutes } from "../../pages/routes.ts";
import { createTestPages } from "../../pages/test-helpers.ts";
import { blocksToYDoc, yDocToBlocks, type ServerPartialBlock } from "../blocks/convert.ts";
import { seedWorld, startHarness, type Harness, type World } from "../collab/test-helpers.ts";
import { readDoc } from "../store/repo.ts";
import { scopedRead } from "../../../../db/scoped.ts";
import { createBlockMoveService, type BlockMoveService } from "./move-blocks.ts";
import { removeBlocks } from "./move-xml.ts";

/** Runs once, right after the move has read the stored target back with the copy ("m") in it. */
const afterStoredRead = vi.hoisted(() => ({ run: undefined as (() => Promise<unknown>) | undefined }));
vi.mock("../store/repo.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../store/repo.ts")>();
  const readDocThenRun: typeof real.readDoc = async (...args) => {
    const row = await real.readDoc(...args);
    const run = afterStoredRead.run;
    if (run !== undefined && row !== null) {
      const doc = new Y.Doc();
      Y.applyUpdate(doc, row.ydoc);
      if (yDocToBlocks(doc).some((block) => block.id === "m")) {
        afterStoredRead.run = undefined;
        await run();
      }
    }
    return row;
  };
  return { ...real, readDoc: readDocThenRun };
});


let h: Harness;
let world: World;
let service: BlockMoveService;
let app: FastifyInstance;
let failActivity = false;
const messages: BusMessage[] = [];
const jobs: Array<{ name: string; payload: Record<string, unknown>; inTx: boolean }> = [];
const APP_ORIGIN = "http://127.0.0.1:0";

const ctx = (userId: UserId, workspaceId: WorkspaceId, clientMutationId = newId()): ServiceCtx => ({
  actor: { kind: "user", userId },
  accountIndex: 0,
  sessionId: "sess-1",
  requestId: newId(),
  clientMutationId,
  now: FIXED_NOW,
  workspaceId,
});
const asOwner = (mutation?: string) => ctx(world.owner.id, world.workspaceId, mutation);

const para = (id: string, text: string, children: ServerPartialBlock[] = []): ServerPartialBlock => ({
  id,
  type: "paragraph",
  content: [{ type: "text", text, styles: id === "b" ? { bold: true } : {} }],
  children,
});

async function page(blocks: ServerPartialBlock[], teamId: TeamId = world.teamId): Promise<PageId> {
  const db = getTestDb();
  const pageId = await seedPage(db.orm, { workspaceId: world.workspaceId, teamId, createdBy: world.owner.id });
  if (blocks.length > 0) await seedPageDoc(db.orm, { pageId, ydoc: Y.encodeStateAsUpdate(blocksToYDoc(blocks)) });
  return pageId;
}

async function stored(pageId: PageId) {
  const row = await readDoc(scopedRead(getTestDb().orm, world.workspaceId), pageId);
  const doc = new Y.Doc();
  if (row !== null) Y.applyUpdate(doc, row.ydoc);
  return yDocToBlocks(doc);
}
const ids = async (pageId: PageId) => (await stored(pageId)).map((block) => block.id);
const abc = () => page([para("a", "alpha"), para("b", "bravo", [para("b1", "child")]), para("c", "charlie")]);

beforeAll(async () => {
  h = await startHarness();
  world = await seedWorld();
  const db = getTestDb();
  const write: WriteDeps = {
    pool: db.pool,
    jobs: {
      ...h.jobs,
      enqueue: async (tx, name, payload) => {
        jobs.push({ name, payload, inTx: tx !== undefined });
      },
    },
    bus: { publish: (m) => void messages.push(m), subscribe: () => () => undefined, close: async () => undefined },
    newId,
    afterActivity: [
      async () => {
        if (failActivity) throw new Error("hook");
      },
    ],
  };
  const access = createWorkspaceAccess({ orm: db.orm });
  service = createBlockMoveService({ write, db, access, hocuspocus: h.collab.hocuspocus, pagesPort: createPagesPort(db) });
  h.auth.addDevice("move-owner", [world.owner]);
  const pages = createTestPages(db);
  app = await buildTestApp({
    plugins: [
      {
        plugin: async (a) => {
          await a.register(securityPlugin, { appOrigin: APP_ORIGIN, webMode: "off", nodeEnv: "test", scriptHashes: [], hmr: null });
          await a.register(ctxPlugin, { auth: h.auth, newId });
          await a.register(pagesRoutes, { pages: pages.service, access: pages.access, blocks: service });
        },
      },
    ],
  });
});

afterAll(async () => {
  await app.close();
  await h.close();
  await closeTestDb();
});

describe("moveBlocks", () => {
  it("hands a moved image or file over to the target page, but not one the source still shows", async () => {
    const db = getTestDb();
    const [photo, doc, twice] = [newId(), newId(), newId()];
    const media = (id: string, type: "image" | "file", fileId: string): ServerPartialBlock => ({ id, type, props: { url: `/api/v1/files/${fileId}` } });
    const from = await page([media("p", "image", photo), media("d", "file", doc), media("t1", "image", twice), media("t2", "image", twice)]);
    const to = await page([]);
    for (const id of [photo, doc, twice]) {
      await db.pool.query(
        "INSERT INTO files (id, workspace_id, page_id, name, mime, size, upload_key, status, uploaded_by) VALUES ($1,$2,$3,'a.png','image/png',1,'k','ready',$4)",
        [id, world.workspaceId, from, world.owner.id],
      );
    }
    const originOf = async (id: string) => (await db.pool.query("SELECT page_id FROM files WHERE id = $1", [id])).rows[0]?.page_id;
    await service.moveBlocks(asOwner(), { pageId: from, targetPageId: to, blockIds: ["p", "d", "t1"] });
    expect([await originOf(photo), await originOf(doc), await originOf(twice)]).toEqual([to, to, from]);
    await service.moveBlocks(asOwner(), { pageId: to, targetPageId: from, blockIds: ["p"] });
    expect(await originOf(photo)).toBe(from);
  });

  it("leaves alone a file whose block was deleted, not moved, while the move ran", async () => {
    const db = getTestDb();
    const [moved, deleted] = [newId(), newId()];
    const image = (id: string, fileId: string): ServerPartialBlock => ({ id, type: "image", props: { url: `/api/v1/files/${fileId}` } });
    const from = await page([image("m", moved), image("x", deleted), para("k", "kept")]);
    const to = await page([]);
    for (const id of [moved, deleted]) {
      await db.pool.query(
        "INSERT INTO files (id, workspace_id, page_id, name, mime, size, upload_key, status, uploaded_by) VALUES ($1,$2,$3,'a.png','image/png',1,'k','ready',$4)",
        [id, world.workspaceId, from, world.owner.id],
      );
    }
    // A collaborator's delete, after the copy and before the source is written.
    afterStoredRead.run = async () => {
      const live = h.collab.hocuspocus.documents.get(from);
      if (live !== undefined) removeBlocks(live, ["x"], newId);
    };
    await service.moveBlocks(asOwner(), { pageId: from, targetPageId: to, blockIds: ["m"] });
    const rows = await db.pool.query<{ id: string; page_id: string }>("SELECT id, page_id FROM files WHERE id = ANY($1)", [[moved, deleted]]);
    expect(Object.fromEntries(rows.rows.map((r) => [r.id, r.page_id]))).toEqual({ [moved]: to, [deleted]: from });
  });

  it("appends the blocks with text, marks and children, then removes them from the source", async () => {
    const from = await abc();
    const to = await page([para("z", "zulu")]);
    const result = await service.moveBlocks(asOwner(), { pageId: from, targetPageId: to, blockIds: ["b", "b1"] });
    expect(result).toEqual({ targetPageId: to, blockIds: ["b"] });
    expect(await ids(from)).toEqual(["a", "c"]);
    const target = await stored(to);
    expect(target.map((b) => b.id)).toEqual(["z", "b"]);
    expect(target[1]?.content).toEqual([{ type: "text", text: "bravo", styles: { bold: true } }]);
    expect(target[1]?.children.map((b) => b.id)).toEqual(["b1"]);
  });

  it("places after a block or at the start, and moving back restores the order", async () => {
    const from = await abc();
    const to = await page([para("y", "yankee"), para("z", "zulu")]);
    await service.moveBlocks(asOwner(), { pageId: from, targetPageId: to, blockIds: ["b"], afterBlockId: "y" });
    expect(await ids(to)).toEqual(["y", "b", "z"]);
    await service.moveBlocks(asOwner(), { pageId: to, targetPageId: from, blockIds: ["b"], afterBlockId: "a" });
    expect(await ids(from)).toEqual(["a", "b", "c"]);
    await service.moveBlocks(asOwner(), { pageId: from, targetPageId: to, blockIds: ["c"], afterBlockId: null });
    expect(await ids(to)).toEqual(["c", "y", "z"]);
  });

  it("an emptied source keeps one blank paragraph, which a move back replaces; colliding ids are re-minted", async () => {
    const from = await page([para("a", "alpha")]);
    const to = await page([]);
    await service.moveBlocks(asOwner(), { pageId: from, targetPageId: to, blockIds: ["a"] });
    expect(await ids(to)).toEqual(["a"]);
    expect((await stored(from)).map((b) => b.content)).toEqual([[]]);
    await service.moveBlocks(asOwner(), { pageId: to, targetPageId: from, blockIds: ["a"], afterBlockId: null });
    expect(await ids(from)).toEqual(["a"]);
    const twin = await page([para("a", "other")]);
    const moved = await service.moveBlocks(asOwner(), { pageId: from, targetPageId: twin, blockIds: ["a"] });
    expect(moved.blockIds[0]).not.toBe("a");
    expect(await ids(twin)).toEqual(["a", moved.blockIds[0]]);
    expect(jobs.at(-1)?.payload["renamed"]).toEqual({ a: moved.blockIds[0] });
  });

  it("moves once when the same blocks are submitted twice at the same time", async () => {
    for (const sameMutation of [false, true]) {
      const from = await abc();
      const to = await page([]);
      const input = { pageId: from, targetPageId: to, blockIds: ["b"] };
      const mutation = newId();
      const send = () => service.moveBlocks(asOwner(sameMutation ? mutation : newId()), input);
      const outcomes = await Promise.allSettled([send(), send()]);
      expect(outcomes.map((o) => o.status).sort()).toEqual(["fulfilled", sameMutation ? "fulfilled" : "rejected"]);
      expect(await ids(to)).toEqual(["b"]);
      expect(await ids(from)).toEqual(["a", "c"]);
    }
  });

  it("still sends the threads after the blocks when the write rolls back", async () => {
    const from = await abc();
    const to = await page([]);
    const before = jobs.length;
    failActivity = true;
    await expect(service.moveBlocks(asOwner(), { pageId: from, targetPageId: to, blockIds: ["c"] })).rejects.toThrow("hook");
    failActivity = false;
    expect(await ids(to)).toEqual(["c"]);
    // The first job belongs to the rolled-back transaction; the second one is committed on its own.
    expect(jobs.slice(before).map((job) => job.payload["blockIds"])).toEqual([["c"], ["c"]]);
  });

  it("records activity on both pages, enqueues the job in the tx, publishes, and replays without moving", async () => {
    const from = await abc();
    const to = await page([]);
    const mutation = newId();
    const input = { pageId: from, targetPageId: to, blockIds: ["b"] };
    const before = { jobs: jobs.length, messages: messages.length };
    const first = await service.moveBlocks(asOwner(mutation), input);
    expect(await service.moveBlocks(asOwner(mutation), input)).toEqual(first);
    expect(jobs.slice(before.jobs)).toEqual([
      {
        name: "comments-blocks-moved",
        inTx: true,
        payload: { v: 1, workspaceId: world.workspaceId, fromPageId: from, toPageId: to, blockIds: ["b", "b1"] },
      },
    ]);
    expect(messages.slice(before.messages).map((m) => ("verb" in m ? m.verb : m.kind))).toEqual(["page.blocks_moved"]);
    const rows = await getTestDb().pool.query<{ target_id: string }>(
      "SELECT target_id FROM activity WHERE verb = 'page.blocks_moved' AND target_id = ANY($1)",
      [[from, to]],
    );
    expect(rows.rows.map((r) => r.target_id).sort()).toEqual([from, to].sort());
    expect(await ids(to)).toEqual(["b"]);
  });

  it("refuses bad targets, hidden targets, unknown blocks, databases and other workspaces without moving", async () => {
    const db = getTestDb();
    const from = await abc();
    const to = await page([]);
    const privateTeam = await seedTeam(db, { workspaceId: world.workspaceId, name: "Hidden", visibility: "private" });
    await seedTeamMember(db, { workspaceId: world.workspaceId, teamId: privateTeam, userId: world.owner.id, role: "owner" });
    const hidden = await page([], privateTeam);
    const trashed = await page([]);
    await db.pool.query("UPDATE pages SET trashed_at = now(), trashed_by = $2, trashed_root_id = id WHERE id = $1", [trashed, world.owner.id]);
    const database = await page([]);
    await db.pool.query("INSERT INTO collections (id, workspace_id, created_by) VALUES ($1, $2, $3)", [database, world.workspaceId, world.owner.id]);
    const foreign = await seedWorkspace(db);
    const foreignPage = await seedPage(db.orm, { workspaceId: foreign.workspaceId, teamId: foreign.teamId, createdBy: foreign.userId });

    const move = (input: Partial<Parameters<BlockMoveService["moveBlocks"]>[1]>, who = asOwner()) =>
      service.moveBlocks(who, { pageId: from, targetPageId: to, blockIds: ["a"], ...input });
    for (const targetPageId of [from, trashed, database, foreignPage]) {
      await expect(move({ targetPageId })).rejects.toMatchObject({ code: "INVALID_PARENT" });
    }
    await expect(move({ targetPageId: hidden }, ctx(world.member.id, world.workspaceId))).rejects.toMatchObject({ code: "INVALID_PARENT" });
    await expect(move({ blockIds: ["a", "nope"] })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(move({ afterBlockId: "nope" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(move({ pageId: foreignPage })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(move({ pageId: trashed })).rejects.toMatchObject({ code: "PAGE_TRASHED" });
    const embed = await page([{ id: "db", type: "databaseView", props: { databaseId: database } }]);
    await expect(move({ pageId: embed, blockIds: ["db"] })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect(await ids(from)).toEqual(["a", "b", "c"]);
    expect(await ids(to)).not.toContain("a");
  });

  it("POST /pages/:pageId/blocks/move answers 200 and the error shape", async () => {
    const from = await abc();
    const to = await page([]);
    const send = (payload: object) =>
      app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${world.workspaceId}/pages/${from}/blocks/move`,
        headers: {
          cookie: "tn-fake=move-owner",
          [ACCOUNT_HEADER]: "0",
          [USER_HEADER]: world.owner.id,
          origin: APP_ORIGIN,
          "content-type": "application/json",
        },
        payload,
      });
    const ok = await send({ targetPageId: to, blockIds: ["c"] });
    expect(ok.statusCode).toBe(200);
    expect(MoveBlocksResponse.parse(ok.json()).blockIds).toEqual(["c"]);
    const bad = await send({ targetPageId: from, blockIds: ["a"] });
    expect(ApiError.parse(bad.json()).error.code).toBe("INVALID_PARENT");
    expect((await send({ targetPageId: to, blockIds: [] })).statusCode).toBe(400);
  });
});
