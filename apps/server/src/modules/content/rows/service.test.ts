import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CollectionId,
  OptionId,
  PageId,
  PropertyId,
  RowId,
  StoredEvent,
  UserId,
  WorkspaceId,
  type TeamId,
} from "@tn/core/contracts";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { seedPage } from "../../../../test/harness/content.ts";
import { seedCollection, seedRows } from "../../../../test/harness/seed-database.ts";
import { activity } from "../../../db/tables.ts";
import type { ServiceCtx } from "../../../db/ctx.ts";
import { scoped } from "../../../db/scoped.ts";
import { runInTx } from "../../../db/tx.ts";
import type { WriteDeps } from "../../../db/withWrite.ts";
import { newId } from "../../../ids.ts";
import { isNoticeMessage, type BusMessage } from "../../../infra/bus/port.ts";
import { assertEveryMethodIsOp, createWorkspaceAccess } from "../../workspaces/index.ts";
import { seedMember, seedTeam, seedTeamMember, seedWorkspace, userCtx } from "../../workspaces/test-helpers.ts";
import { pages } from "../pages/tables.ts";
import { loadCollectionSchema } from "../schema/read.ts";
import { collectionProperties } from "../schema/tables.ts";
import { createRowService } from "./service.ts";

const db = getTestDb();

type EnqueuedJob = { name: string; payload: Record<string, unknown> };

function createTestRows(opts?: { failAfterEnqueue?: boolean }) {
  const messages: BusMessage[] = [];
  const jobs: EnqueuedJob[] = [];
  const write: WriteDeps = {
    pool: db.pool,
    jobs: {
      enqueue: async (_tx, name, payload) => {
        jobs.push({ name, payload });
        if (opts?.failAfterEnqueue) throw new Error("boom");
      },
      register: async () => undefined,
      schedule: async () => undefined,
      start: async () => undefined,
      stop: async () => undefined,
    },
    bus: {
      publish: (m) => {
        messages.push(m);
      },
      subscribe: () => () => undefined,
      close: async () => undefined,
    },
    newId,
    afterActivity: [],
  };
  const access = createWorkspaceAccess({ orm: db.orm });
  const service = createRowService({ write, db, access, now: () => FIXED_NOW, newId });
  return { service, messages, jobs };
}

let workspaceId: WorkspaceId;
let teamId: TeamId;
let privateTeamId: TeamId;
let ownerId: UserId;
let memberId: UserId;
let collectionId: CollectionId;
let titleId: PropertyId;
let statusId: PropertyId;
let notesId: PropertyId;
let formulaId: PropertyId;
let deletedId: PropertyId;
let optTodo: OptionId;
let optDone: OptionId;

const ctx = (userId: UserId, clientMutationId = `cmid-${newId()}`): ServiceCtx =>
  userCtx({ workspaceId, userId, clientMutationId });

const readAgentCtx = (userId: UserId): ServiceCtx => ({
  actor: { kind: "agent", userId, clientId: "test-agent", scope: "read" },
  accountIndex: null,
  sessionId: null,
  workspaceId,
  clientMutationId: `cmid-${newId()}`,
  requestId: `req-${newId()}`,
  now: FIXED_NOW,
});

beforeAll(async () => {
  const ws = await seedWorkspace(db);
  workspaceId = ws.workspaceId;
  teamId = ws.teamId;
  ownerId = ws.userId;
  memberId = (await seedMember(db, { workspaceId })).userId;
  privateTeamId = await seedTeam(db, { workspaceId, name: "Secret", visibility: "private" });
  await seedTeamMember(db, { workspaceId, teamId: privateTeamId, userId: ownerId, role: "owner" });

  statusId = PropertyId.parse(randomUUID());
  notesId = PropertyId.parse(randomUUID());
  formulaId = PropertyId.parse(randomUUID());
  deletedId = PropertyId.parse(randomUUID());

  const seeded = await runInTx(db.pool, async (tx) => {
    const s = scoped(tx, workspaceId);
    const col = await seedCollection(s, {
      teamId,
      createdBy: ownerId,
      properties: [
        { id: statusId, name: "Status", type: "status" },
        { id: notesId, name: "Notes", type: "text", config: {} },
        { id: formulaId, name: "Calc", type: "formula", config: { formulaVersion: 1, expression: "1 + 1" } },
        { id: deletedId, name: "Old", type: "text", config: {} },
      ],
    });
    await tx.orm
      .update(collectionProperties)
      .set({ deletedAt: FIXED_NOW })
      .where(eq(collectionProperties.id, deletedId));
    const loaded = await loadCollectionSchema(s, col.collection);
    return { col, loaded };
  });
  collectionId = seeded.col.collection;
  titleId = seeded.col.titleId;
  const statusDef = seeded.loaded?.properties.find((p) => p.id === statusId);
  if (statusDef === undefined || statusDef.type !== "status") throw new Error("missing status prop");
  const [firstOpt, secondOpt] = statusDef.config.options;
  if (firstOpt === undefined || secondOpt === undefined) throw new Error("missing status options");
  optTodo = firstOpt.id;
  optDone = secondOpt.id;
});

afterAll(async () => {
  await closeTestDb();
});

describe("rows/service", () => {
  it("create writes activity row, enqueues job in tx (rolls back on failure), and publishes row.created", async () => {
    const t = createTestRows();
    const { row } = await t.service.create(ctx(ownerId), {
      collectionId,
      props: { [titleId]: [{ text: "Alpha" }], [statusId]: optTodo },
    });

    expect(row.title).toBe("Alpha");
    expect(t.jobs).toEqual([
      { name: "derive-row-search", payload: { v: 1, workspaceId, rowIds: [row.id] } },
    ]);
    expect(t.messages.some((m) => !isNoticeMessage(m) && m.verb === "row.create" && m.targetId === row.id)).toBe(true);

    const [act] = await db.orm
      .select()
      .from(activity)
      .where(eq(activity.targetId, row.id));
    expect(act?.verb).toBe("row.create");
    expect(act?.teamId).toBe(teamId);
    const parsedEvent = StoredEvent.parse(act?.event);
    expect(parsedEvent.teamId).toBe(teamId);

    const failing = createTestRows({ failAfterEnqueue: true });
    await expect(
      failing.service.create(ctx(ownerId), { collectionId, props: { [titleId]: [{ text: "Rollback" }] } }),
    ).rejects.toThrow("boom");
    const rolledBack = await db.orm
      .select()
      .from(pages)
      .where(and(eq(pages.workspaceId, workspaceId), eq(pages.collectionId, collectionId), eq(pages.title, "Rollback")));
    expect(rolledBack).toHaveLength(0);
  });

  it("concurrent patches on different props both land; overwrote reports B's newer prop", async () => {
    const t = createTestRows();
    const { row } = await t.service.create(ctx(ownerId), {
      collectionId,
      props: { [titleId]: [{ text: "Conc" }], [statusId]: optTodo },
    });

    const [r1, r2] = await Promise.all([
      t.service.patch(ctx(ownerId), { rowId: row.id, props: { [statusId]: optDone } }),
      t.service.patch(ctx(memberId), { rowId: row.id, props: { [notesId]: [{ text: "hi" }] } }),
    ]);
    expect(r1.row.id).toBe(row.id);
    expect(r2.row.id).toBe(row.id);

    const listed = await t.service.list(ctx(ownerId), { collectionId, limit: 100, ids: [row.id] });
    expect(listed.rows[0]?.props[statusId]).toBe(optDone);
    expect(listed.rows[0]?.props[notesId]).toEqual([{ text: "hi" }]);

    // Actor A patches notesId with stale ifMatch=1 after Actor B wrote notesId at version > 1
    const res = await t.service.patch(ctx(ownerId), {
      rowId: row.id,
      ifMatch: 1,
      props: { [notesId]: [{ text: "overwrite" }] },
    });
    expect(res.overwrote).toEqual([notesId]);
  });

  it("replays same clientMutationId, rejects reusing cmid for another write, mirrors title, trims 70 KiB changed", async () => {
    const t = createTestRows();
    const cmid = `replay-${newId()}`;
    const first = await t.service.create(ctx(ownerId, cmid), {
      collectionId,
      props: { [titleId]: [{ text: "Before" }] },
    });
    const replayed = await t.service.create(ctx(ownerId, cmid), {
      collectionId,
      props: { [titleId]: [{ text: "Ignored" }] },
    });
    expect(replayed.row.id).toBe(first.row.id);

    await expect(
      t.service.patch(ctx(ownerId, cmid), { rowId: first.row.id, props: { [statusId]: optDone } }),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });

    const patched = await t.service.patch(ctx(ownerId), {
      rowId: first.row.id,
      props: { [titleId]: [{ text: "After" }] },
    });
    expect(patched.row.title).toBe("After");
    const [dbPage] = await db.orm.select({ title: pages.title }).from(pages).where(eq(pages.id, first.row.id));
    expect(dbPage?.title).toBe("After");

    const bigText = Array.from({ length: 8 }, () => ({ text: "x".repeat(9_000) }));
    const bigCmid = `big-${newId()}`;
    await t.service.patch(ctx(ownerId, bigCmid), {
      rowId: first.row.id,
      props: { [notesId]: bigText, [statusId]: optDone },
    });
    const [act] = await db.orm.select().from(activity).where(eq(activity.clientMutationId, bigCmid));
    const ev = StoredEvent.parse(act?.event);
    expect(ev.event).toBe("row.updated");
    if (ev.event === "row.updated") {
      expect(ev.changedIds).toEqual(expect.arrayContaining([notesId, statusId]));
      expect(ev.changed).toEqual({ [statusId]: optDone });
    }
  });
});

describe("rows/service security & validation", () => {
  it("assertEveryMethodIsOp passes", () => {
    const t = createTestRows();
    expect(() => assertEveryMethodIsOp(t.service)).not.toThrow();
  });

  it("private-team non-member and foreign-workspace ids return NOT_FOUND; read-only agent returns FORBIDDEN", async () => {
    const t = createTestRows();
    const privCol = await runInTx(db.pool, async (tx) =>
      seedCollection(scoped(tx, workspaceId), { teamId: privateTeamId, createdBy: ownerId }),
    );
    const [privRowId] = await runInTx(db.pool, async (tx) =>
      seedRows(scoped(tx, workspaceId), privCol.collection, 1),
    );
    if (privRowId === undefined) throw new Error("missing seeded row");

    await expect(t.service.list(ctx(memberId), { collectionId: privCol.collection, limit: 50 })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(t.service.create(ctx(memberId), { collectionId: privCol.collection })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(
      t.service.patch(ctx(memberId), { rowId: privRowId, props: { [privCol.titleId]: [{ text: "x" }] } }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    const foreignWs = await seedWorkspace(db);
    const foreignCtx = userCtx({
      workspaceId: foreignWs.workspaceId,
      userId: foreignWs.userId,
      clientMutationId: `f-${newId()}`,
    });
    await expect(t.service.list(foreignCtx, { collectionId, limit: 50 })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });

    await expect(t.service.create(readAgentCtx(ownerId), { collectionId })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("rejects formula/unknown/deleted props, bad option id, bad anchor, non-row/trashed targets, and >256 KiB rows", async () => {
    const t = createTestRows();
    const { row } = await t.service.create(ctx(ownerId), { collectionId });
    const otherCol = await runInTx(db.pool, async (tx) =>
      seedCollection(scoped(tx, workspaceId), { teamId, createdBy: ownerId }),
    );
    const [otherRowId] = await runInTx(db.pool, async (tx) =>
      seedRows(scoped(tx, workspaceId), otherCol.collection, 1),
    );
    if (otherRowId === undefined) throw new Error("missing other row");

    const badProps: Array<Record<string, unknown>> = [
      { [formulaId]: [{ text: "nope" }] },
      { [deletedId]: [{ text: "nope" }] },
      { [PropertyId.parse(randomUUID())]: [{ text: "unknown" }] },
      { [statusId]: OptionId.parse(randomUUID()) },
    ];
    for (const props of badProps) {
      await expect(t.service.patch(ctx(ownerId), { rowId: row.id, props })).rejects.toMatchObject({
        code: "VALIDATION_FAILED",
      });
    }

    await expect(
      t.service.create(ctx(ownerId), { collectionId, afterRowId: otherRowId }),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED", details: { reason: "BAD_ANCHOR" } });

    const normalPageId = await seedPage(db.orm, { workspaceId, teamId, createdBy: ownerId, title: "Plain" });
    await expect(
      t.service.patch(ctx(ownerId), { rowId: RowId.parse(normalPageId), props: { [titleId]: [{ text: "x" }] } }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    await db.orm.update(pages).set({ trashedAt: FIXED_NOW }).where(eq(pages.id, row.id));
    await expect(
      t.service.patch(ctx(ownerId), { rowId: row.id, props: { [titleId]: [{ text: "x" }] } }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    // A trashed row is listed only when asked for by id with includeTrashed.
    const trashedQuery = { collectionId, limit: 10, ids: [row.id] };
    expect((await t.service.list(ctx(ownerId), trashedQuery)).rows).toEqual([]);
    expect((await t.service.list(ctx(ownerId), { ...trashedQuery, includeTrashed: "true" })).rows.map((r) => r.id)).toEqual([row.id]);

    const [liveRowInOther] = await runInTx(db.pool, async (tx) =>
      seedRows(scoped(tx, workspaceId), otherCol.collection, 1),
    );
    if (liveRowInOther === undefined) throw new Error("missing row");
    await db.orm.update(pages).set({ trashedAt: FIXED_NOW }).where(eq(pages.id, PageId.parse(otherCol.collection)));
    await expect(
      t.service.patch(ctx(ownerId), { rowId: liveRowInOther, props: { [otherCol.titleId]: [{ text: "x" }] } }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    const { row: bigTarget } = await t.service.create(ctx(ownerId), { collectionId });
    await expect(
      t.service.patch(ctx(ownerId), {
        rowId: bigTarget.id,
        props: { [notesId]: Array.from({ length: 30 }, () => ({ text: "z".repeat(9_500) })) },
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED", details: { reason: "ROW_TOO_LARGE" } });
  });
});
