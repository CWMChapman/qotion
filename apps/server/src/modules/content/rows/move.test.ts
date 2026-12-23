import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PageId, RowId, StoredEvent, type CollectionId, type PropertyId, type UserId, type WorkspaceId } from "@tn/core/contracts";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { seedCollection, seedRows } from "../../../../test/harness/seed-database.ts";
import { activity } from "../../../db/tables.ts";
import type { ServiceCtx } from "../../../db/ctx.ts";
import { scoped } from "../../../db/scoped.ts";
import { runInTx } from "../../../db/tx.ts";
import { newId } from "../../../ids.ts";
import { isNoticeMessage } from "../../../infra/bus/port.ts";
import { seedMember, seedWorkspace, userCtx } from "../../workspaces/test-helpers.ts";
import { upsertEditors } from "../docs/editors/repo.ts";
import { pages } from "../pages/tables.ts";
import { collectionProperties } from "../schema/tables.ts";
import { createTestRows } from "./test-helpers.ts";

// Moves (manual order), derived last-edited fields, computed properties and import times.

const db = getTestDb();
const HOUR = 3_600_000;
const ago = (hours: number) => new Date(FIXED_NOW.getTime() - hours * HOUR);

let workspaceId: WorkspaceId;
let ownerId: UserId;
let memberId: UserId;
let teamId: Awaited<ReturnType<typeof seedWorkspace>>["teamId"];

beforeAll(async () => {
  const ws = await seedWorkspace(db);
  workspaceId = ws.workspaceId;
  ownerId = ws.userId;
  teamId = ws.teamId;
  memberId = (await seedMember(db, { workspaceId })).userId;
});

afterAll(async () => {
  await closeTestDb();
});

const ctx = (userId: UserId = ownerId, clientMutationId = `cmid-${newId()}`): ServiceCtx =>
  userCtx({ workspaceId, userId, clientMutationId });

type Db4 = { collectionId: CollectionId; titleId: PropertyId; ids: [RowId, RowId, RowId, RowId] };

async function seedDatabase(properties: Parameters<typeof seedCollection>[1]["properties"] = []): Promise<Db4> {
  return runInTx(db.pool, async (tx) => {
    const s = scoped(tx, workspaceId);
    const col = await seedCollection(s, { teamId, createdBy: ownerId, properties });
    const [a, b, c, d] = await seedRows(s, col.collection, 4);
    if (a === undefined || b === undefined || c === undefined || d === undefined) throw new Error("missing rows");
    return { collectionId: col.collection, titleId: col.titleId, ids: [a, b, c, d] };
  });
}

const move = (rowId: RowId, [afterRowId, beforeRowId]: [RowId | null, RowId | null], c = ctx()) => ({
  c,
  input: { rowId, move: { afterRowId, beforeRowId } },
});

async function listed(collectionId: CollectionId) {
  const t = createTestRows(db);
  return (await t.service.list(ctx(), { collectionId, limit: 100 })).rows;
}
const order = async (collectionId: CollectionId) => (await listed(collectionId)).map((r) => r.id);

async function pageRow(rowId: RowId) {
  const [row] = await db.orm
    .select()
    .from(pages)
    .where(and(eq(pages.workspaceId, workspaceId), eq(pages.id, rowId)));
  if (row === undefined) throw new Error("missing page");
  return row;
}

describe("rows move (manual order)", () => {
  it("places after an anchor, before an anchor, first and last, ignoring a stale beforeRowId hint", async () => {
    const { collectionId, ids } = await seedDatabase();
    const [a, b, c, d] = ids;
    const t = createTestRows(db);
    const run = async (m: ReturnType<typeof move>) => t.service.patch(m.c, m.input);

    await run(move(a, [b, RowId.parse(newId())])); // the hint is never read when afterRowId is given
    expect(await order(collectionId)).toEqual([b, a, c, d]);
    await run(move(d, [null, a]));
    expect(await order(collectionId)).toEqual([b, d, a, c]);
    await run(move(c, [null, b])); // first slot
    expect(await order(collectionId)).toEqual([c, b, d, a]);
    await run(move(c, [a, null])); // last slot
    expect(await order(collectionId)).toEqual([b, d, a, c]);
    await run(move(c, [null, null])); // no anchor: position unchanged
    expect(await order(collectionId)).toEqual([b, d, a, c]);
  });

  it("rejects itself, a trashed row, a foreign row as anchor", async () => {
    const { ids } = await seedDatabase();
    const other = await seedDatabase();
    const [a, b] = ids;
    await db.orm.update(pages).set({ trashedAt: FIXED_NOW }).where(eq(pages.id, PageId.parse(b)));
    const t = createTestRows(db);
    for (const m of [move(a, [a, null]), move(a, [b, null]), move(a, [null, b]), move(a, [other.ids[0], null])]) {
      await expect(t.service.patch(m.c, m.input)).rejects.toMatchObject({
        code: "VALIDATION_FAILED",
        details: { reason: "BAD_ANCHOR" },
      });
    }
  });

  it("a pure move bumps only the version, writes row.move, publishes row.moved and replays", async () => {
    const { ids } = await seedDatabase();
    const [a, b] = ids;
    await db.orm.update(pages).set({ updatedAt: ago(5) }).where(eq(pages.id, PageId.parse(a)));
    const before = await pageRow(a);
    const t = createTestRows(db);
    const cmid = `move-${newId()}`;
    const m = move(a, [b, null], ctx(memberId, cmid));
    const res = await t.service.patch(m.c, { ...m.input, ifMatch: 0 });

    expect(res.version).toBe(before.version + 1);
    expect(res.overwrote).toEqual([]);
    expect(res.row.updatedAt).toBe(ago(5).toISOString());
    expect(res.row.updatedBy).toBe(before.updatedBy);
    expect(res.row.position > before.position).toBe(true);
    expect(t.jobs).toEqual([]);
    expect(t.messages.some((x) => !isNoticeMessage(x) && x.verb === "row.move" && x.targetId === a)).toBe(true);

    const acts = await db.orm.select().from(activity).where(eq(activity.targetId, a));
    expect(acts.map((x) => x.verb)).toEqual(["row.move"]);
    expect(StoredEvent.parse(acts[0]?.event)).toMatchObject({
      event: "row.moved",
      rowId: a,
      position: res.row.position,
      version: res.version,
    });

    const replay = await t.service.patch(m.c, m.input);
    expect(replay.version).toBe(res.version);
    expect((await pageRow(a)).version).toBe(res.version);
  });

  it("a move with no anchor and no value writes and publishes nothing", async () => {
    const { ids } = await seedDatabase();
    const [a] = ids;
    const before = await pageRow(a);
    const t = createTestRows(db);
    const m = move(a, [null, null]);
    const res = await t.service.patch(m.c, m.input);

    expect(res).toMatchObject({ version: before.version, overwrote: [], row: { position: before.position } });
    expect(await db.orm.select().from(activity).where(eq(activity.targetId, a))).toEqual([]);
    expect(t.messages.filter((x) => !isNoticeMessage(x))).toEqual([]);
    expect(t.jobs).toEqual([]);
  });

  it("a move with a value is one version, one row.update activity and a row.updated with the position", async () => {
    const { ids, titleId } = await seedDatabase();
    const [a, b] = ids;
    const before = await pageRow(a);
    const t = createTestRows(db);
    const res = await t.service.patch(ctx(), {
      rowId: a,
      props: { [titleId]: [{ text: "Moved" }] },
      move: { afterRowId: b, beforeRowId: null },
    });
    expect(res.version).toBe(before.version + 1);
    expect(res.row.title).toBe("Moved");
    const acts = await db.orm.select().from(activity).where(eq(activity.targetId, a));
    expect(acts.map((x) => x.verb)).toEqual(["row.update"]);
    expect(StoredEvent.parse(acts[0]?.event)).toMatchObject({ event: "row.updated", position: res.row.position });
  });

  it("two concurrent moves into the same gap wait on the order lock and get distinct keys", async () => {
    const { collectionId, ids } = await seedDatabase();
    const [a, b, c, d] = ids;
    const t = createTestRows(db);
    const holder = await db.pool.connect();
    let moves: Promise<unknown>;
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT pg_advisory_xact_lock(hashtextextended('row-order:' || $1, 0))", [collectionId]);
      moves = Promise.all([move(c, [a, null]), move(d, [a, null])].map((m) => t.service.patch(m.c, m.input)));
      for (let waiting = 0, tries = 0; waiting < 2; tries += 1) {
        if (tries > 500) throw new Error("moves never blocked");
        const result = await holder.query("SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted");
        waiting = result.rowCount ?? 0;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    } finally {
      await holder.query("COMMIT");
      holder.release();
    }
    await moves;
    const rows = await listed(collectionId);
    expect(new Set(rows.map((r) => r.position)).size).toBe(4);
    expect([rows[0]?.id, rows[3]?.id]).toEqual([a, b]);
  });

  it("a foreign workspace cannot move a row", async () => {
    const { ids } = await seedDatabase();
    const [a, b] = ids;
    const foreign = await seedWorkspace(db);
    const foreignCtx = userCtx({
      workspaceId: foreign.workspaceId,
      userId: foreign.userId,
      clientMutationId: `f-${newId()}`,
    });
    const t = createTestRows(db);
    await expect(t.service.patch(foreignCtx, move(a, [b, null]).input)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("rows last edited, computed properties and import times", () => {
  it("lastEditedAt/By follow a newer body edit, else the last property write", async () => {
    const { collectionId, ids } = await seedDatabase();
    const [a, b] = ids;
    await db.orm.update(pages).set({ updatedAt: ago(2), updatedBy: ownerId }).where(eq(pages.collectionId, collectionId));
    await runInTx(db.pool, async (tx) => {
      const s = scoped(tx, workspaceId);
      await upsertEditors(s, { pageId: PageId.parse(a), userIds: [memberId], now: ago(1) });
      await upsertEditors(s, { pageId: PageId.parse(b), userIds: [memberId], now: ago(3) });
    });
    const rows = new Map((await listed(collectionId)).map((r) => [r.id, r]));
    expect(rows.get(a)).toMatchObject({ lastEditedAt: ago(1).toISOString(), lastEditedBy: memberId });
    expect(rows.get(a)?.updatedAt).toBe(ago(2).toISOString());
    expect(rows.get(b)).toMatchObject({ lastEditedAt: ago(2).toISOString(), lastEditedBy: ownerId });
  });

  it("rejects a computed property in props, including null", async () => {
    const { ids } = await seedDatabase([{ type: "created_time", name: "Created", config: {} }]);
    const [a] = ids;
    const row = await pageRow(a);
    const [def] = await db.orm
      .select({ id: collectionProperties.id, def: collectionProperties.def })
      .from(collectionProperties)
      .where(eq(collectionProperties.collectionId, row.collectionId ?? ""))
      .then((all) => all.filter((p) => JSON.stringify(p.def).includes('"created_time"')));
    if (def === undefined) throw new Error("missing computed property");
    const t = createTestRows(db);
    for (const value of [null, { start: "2026-01-01" }]) {
      await expect(t.service.patch(ctx(), { rowId: a, props: { [def.id]: value } })).rejects.toMatchObject({
        code: "VALIDATION_FAILED",
        details: { reason: "FORMULA_NOT_WRITABLE" },
      });
    }
    expect((await pageRow(a)).version).toBe(row.version);
  });

  it("honours importTimes and rejects future or reversed ones", async () => {
    const { collectionId } = await seedDatabase();
    const t = createTestRows(db);
    const { row } = await t.service.create(ctx(), {
      collectionId,
      importTimes: { createdAt: ago(100), updatedAt: ago(50) },
    });
    expect(row.createdAt).toBe(ago(100).toISOString());
    expect(row.updatedAt).toBe(ago(50).toISOString());
    expect(row.lastEditedAt).toBe(ago(50).toISOString());

    for (const importTimes of [
      { createdAt: ago(1), updatedAt: ago(-1) },
      { createdAt: ago(1), updatedAt: ago(2) },
    ]) {
      await expect(t.service.create(ctx(), { collectionId, importTimes })).rejects.toMatchObject({
        code: "VALIDATION_FAILED",
      });
    }
  });
});
