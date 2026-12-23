import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { UserId, type WorkspaceId } from "@tn/core/contracts";
import { FIXED_NOW } from "../../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../../test/harness/db.ts";
import { seedCollection } from "../../../../../test/harness/seed-database.ts";
import type { ServiceCtx } from "../../../../db/ctx.ts";
import { scoped, scopedRead } from "../../../../db/scoped.ts";
import { runInTx } from "../../../../db/tx.ts";
import type { WriteDeps } from "../../../../db/withWrite.ts";
import { newId } from "../../../../ids.ts";
import type { Bus } from "../../../../infra/bus/port.ts";
import type { Jobs } from "../../../../infra/jobs/port.ts";
import { createWorkspaceAccess } from "../../../workspaces/index.ts";
import { seedWorkspace } from "../../../workspaces/test-helpers.ts";
import { createPagesPort } from "../../pages/access.ts";
import { getPropertySchemas } from "../../properties/public.ts";
import { connectClient, seedWorld, startHarness, type Harness } from "../collab/test-helpers.ts";
import { createStore } from "../store/store.ts";
import { createDocWriter } from "../write/writer.ts";
import { recentEditors, upsertEditors } from "./repo.ts";
import { pageEditors } from "./tables.ts";
import { createEditorTracker } from "./tracker.ts";

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});

afterAll(async () => {
  await h.close();
  await closeTestDb();
});

const noopBus: Bus = {
  publish: () => undefined,
  subscribe: () => () => undefined,
  close: async () => undefined,
};

function userCtx(userId: UserId, workspaceId: WorkspaceId): ServiceCtx {
  return {
    actor: { kind: "user", userId },
    accountIndex: 0,
    sessionId: "sess-1",
    requestId: newId(),
    clientMutationId: newId(),
    now: FIXED_NOW,
    workspaceId,
  };
}

describe("createEditorTracker", () => {
  it("deduplicates users per document and clears on drain", () => {
    const tracker = createEditorTracker();
    const u1 = UserId.parse("01950000-0000-7000-8000-000000000001");
    const u2 = UserId.parse("01950000-0000-7000-8000-000000000002");

    tracker.noteChange("doc-a", u1);
    tracker.noteChange("doc-a", u1);
    tracker.noteChange("doc-a", u2);
    tracker.noteChange("doc-b", u1);

    expect(tracker.drain("doc-a").sort()).toEqual([u1, u2].sort());
    expect(tracker.drain("doc-a")).toEqual([]);
    expect(tracker.drain("doc-b")).toEqual([u1]);
  });
});

describe("page_editors tracking", () => {
  it("records both collab editors on store and respects since + workspace in recentEditors (7b.T1)", async () => {
    const world = await seedWorld();
    const a = connectClient(h, { cookie: h.signIn(world.owner), user: world.owner, pageId: world.pageId });
    const b = connectClient(h, { cookie: h.signIn(world.member), user: world.member, pageId: world.pageId });
    await Promise.all([a.synced, b.synced]);

    a.doc.getMap("m").set("fromA", "1");
    b.doc.getMap("m").set("fromB", "2");
    await Promise.all([h.barrier(a), h.barrier(b)]);

    const saved = h.nextStore();
    a.destroy();
    b.destroy();
    expect(await saved).toBe(world.pageId);

    const db = getTestDb();
    const rows = await recentEditors(db, {
      workspaceId: world.workspaceId,
      pageId: world.pageId,
      since: new Date(FIXED_NOW.getTime() - 1_000),
    });
    expect(rows.map((r) => r.userId).sort()).toEqual([world.owner.id, world.member.id].sort());
    for (const row of rows) {
      expect(row.lastAt).toEqual(FIXED_NOW);
    }

    const otherWs = await seedWorkspace(db, { owner: world.owner });
    const foreignRows = await recentEditors(db, {
      workspaceId: otherWs.workspaceId,
      pageId: world.pageId,
      since: new Date(0),
    });
    expect(foreignRows).toEqual([]);
  });

  it("filters recentEditors by since boundary", async () => {
    const world = await seedWorld();
    const db = getTestDb();
    const tOld = new Date("2026-01-01T10:00:00.000Z");
    const tNew = new Date("2026-01-01T10:05:00.000Z");

    await runInTx(db.pool, async (tx) => {
      const s = scoped(tx, world.workspaceId);
      await upsertEditors(s, { pageId: world.pageId, userIds: [world.owner.id], now: tOld });
      await upsertEditors(s, { pageId: world.pageId, userIds: [world.member.id], now: tNew });
    });

    const recent = await recentEditors(db, {
      workspaceId: world.workspaceId,
      pageId: world.pageId,
      since: new Date("2026-01-01T10:03:00.000Z"),
    });
    expect(recent).toEqual([{ userId: world.member.id, lastAt: tNew }]);
  });

  it("rolls back page_editors writes when the store transaction fails (7b.T1)", async () => {
    const world = await seedWorld();
    const db = getTestDb();
    const tracker = createEditorTracker();
    tracker.noteChange(world.pageId, world.owner.id);

    const failingJobs: Jobs = {
      enqueue: async () => {
        throw new Error("boom");
      },
      register: async () => undefined,
      schedule: async () => undefined,
      start: async () => undefined,
      stop: async () => undefined,
    };

    const store = createStore({
      db,
      pagesPort: createPagesPort(db),
      jobs: failingJobs,
      now: () => FIXED_NOW,
      tracker,
    });

    const doc = new Y.Doc();
    doc.getMap("m").set("x", "1");
    await expect(store.store(world.pageId, doc)).rejects.toThrow("boom");

    const rows = await db.orm.select().from(pageEditors).where(eq(pageEditors.pageId, world.pageId));
    expect(rows).toEqual([]);
  });

  it("records no editor row when server-writer applies markdown (7b.T2)", async () => {
    const world = await seedWorld();
    const db = getTestDb();
    const write: WriteDeps = {
      pool: db.pool,
      jobs: h.jobs,
      bus: noopBus,
      newId,
      afterActivity: [],
    };
    const writer = createDocWriter({
      write,
      hocuspocus: h.collab.hocuspocus,
      access: createWorkspaceAccess({ orm: db.orm }),
      pagesPort: createPagesPort(db),
      now: () => FIXED_NOW,
    });

    const saved = h.nextStore();
    await writer.applyMarkdown(userCtx(world.owner.id, world.workspaceId), {
      pageId: world.pageId,
      markdown: "# Hello from server",
      mode: "replace",
    });
    expect(await saved).toBe(world.pageId);

    const rows = await db.orm.select().from(pageEditors).where(eq(pageEditors.pageId, world.pageId));
    expect(rows).toEqual([]);
  });
});

describe("getPropertySchemas", () => {
  it("returns scoped property schemas with select/status options and [] for foreign workspace or bad id", async () => {
    const world = await seedWorld();
    const db = getTestDb();
    const seeded = await seedCollection(scopedRead(db.orm, world.workspaceId), {
      teamId: world.teamId,
      createdBy: world.owner.id,
      properties: [{ type: "status", name: "Status" }],
    });

    const schemas = await getPropertySchemas(db, {
      workspaceId: world.workspaceId,
      collectionId: seeded.collection,
    });
    expect(schemas.length).toBeGreaterThanOrEqual(2);
    const status = schemas.find((p) => p.type === "status");
    expect(status).toBeDefined();
    expect(status?.options.length).toBeGreaterThan(0);

    const otherWs = await seedWorkspace(db, { owner: world.owner });
    expect(
      await getPropertySchemas(db, { workspaceId: otherWs.workspaceId, collectionId: seeded.collection }),
    ).toEqual([]);
    expect(
      await getPropertySchemas(db, { workspaceId: world.workspaceId, collectionId: "not-a-collection-id" }),
    ).toEqual([]);
  });
});
