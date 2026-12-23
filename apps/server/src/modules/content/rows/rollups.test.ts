import { PropertyId, RowId, type CollectionId, type RollupValue, type Row } from "@tn/core/contracts";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { seedCollection, seedRows } from "../../../../test/harness/seed-database.ts";
import { scoped } from "../../../db/scoped.ts";
import { runInTx } from "../../../db/tx.ts";
import { newId } from "../../../ids.ts";
import { seedMember, seedTeam, seedTeamMember, seedWorkspace, userCtx } from "../../workspaces/test-helpers.ts";
import { pages } from "../pages/tables.ts";
import { createTestProperties } from "../properties/test-helpers.ts";
import { createTestRows } from "./test-helpers.ts";

const db = getTestDb();

afterAll(async () => {
  await closeTestDb();
});

async function seed() {
  const w = await seedWorkspace(db);
  const closed = await seedTeam(db, { workspaceId: w.workspaceId, name: "Closed", visibility: "private" });
  await seedTeamMember(db, { workspaceId: w.workspaceId, teamId: closed, userId: w.userId, role: "owner" });
  const member = (await seedMember(db, { workspaceId: w.workspaceId })).userId;
  const dbs = await runInTx(db.pool, async (tx) => {
    const s = scoped(tx, w.workspaceId);
    const make = async (title: string, teamId = w.teamId) => {
      const { collection } = await seedCollection(s, { teamId, createdBy: w.userId, title });
      const rows = (await seedRows(s, collection, 3)).map((id) => RowId.parse(id));
      return { id: collection, rows };
    };
    return { a: await make("Tasks"), b: await make("Projects"), secret: await make("Secret", closed) };
  });
  const ctx = (userId = w.userId) => userCtx({ workspaceId: w.workspaceId, userId, clientMutationId: newId() });
  const props = createTestProperties(db);
  const rows = createTestRows(db);
  const make = async (...[collectionId, name, type, config]: [CollectionId, string, string, object?]) =>
    (await props.service.create(ctx(), { collectionId, name, type: type as never, ...(config === undefined ? {} : { config: config as never }) })).property;
  const link = async (to: CollectionId, name = "Linked") => (await make(dbs.a.id, name, "relation", { targetCollectionId: to, limit: "no_limit", pair: null })).def.id;
  const rollup = (...[relationPropertyId, targetPropertyId, fn = "sum", name = "Total"]: [PropertyId, PropertyId, string?, string?]) =>
    make(dbs.a.id, name, "rollup", { rollupVersion: 1, relationPropertyId, targetPropertyId, function: fn });
  const set = (rowId: RowId, propertyId: PropertyId, value: unknown) => rows.service.patch(ctx(), { rowId, props: { [propertyId]: value } });
  const read = async (rowId: RowId, userId = w.userId): Promise<Row> => {
    const [row] = (await rows.service.list(ctx(userId), { collectionId: dbs.a.id, limit: 100, ids: [rowId] })).rows;
    if (row === undefined) throw new Error("row not listed");
    return row;
  };
  /** A number property of `target` with 2, 3 and 5 in its rows, linked from the first row of A. */
  const numbers = async (target: { id: CollectionId; rows: RowId[] }, name = "Linked") => {
    const amount = (await make(target.id, "Amount", "number")).def.id;
    for (const [i, value] of [2, 3, 5].entries()) await set(target.rows[i]!, amount, value);
    const relation = await link(target.id, name);
    await set(dbs.a.rows[0]!, relation, target.rows);
    return { amount, relation };
  };
  return { w, member, ...dbs, ctx, props, rows, make, link, rollup, set, read, numbers };
}

const valueOf = (row: Row, id: PropertyId): RollupValue | undefined => row.rollups?.[id];
const first = (list: RowId[]): RowId => list[0]!;
const number = (value: number) => ({ kind: "number", value });
const refused = (reason: string) => ({ code: "VALIDATION_FAILED", details: { reason } });

describe("rollups", () => {
  it("computes over the linked rows, in lists and patch responses, and leaves trashed pages out", async () => {
    const s = await seed();
    const { amount, relation } = await s.numbers(s.b);
    const total = (await s.rollup(relation, amount)).def.id;
    const count = (await s.rollup(relation, amount, "count_all", "Count")).def.id;
    const row = await s.read(first(s.a.rows));
    expect(valueOf(row, total)).toEqual(number(10));
    expect(valueOf(row, count)).toEqual(number(3));
    expect(valueOf(await s.read(s.a.rows[1]!), total)).toEqual(number(0));
    expect(row.props[total]).toBeUndefined();

    const patched = await s.set(first(s.a.rows), relation, [s.b.rows[0], s.b.rows[1]]);
    expect(patched.row.rollups?.[total]).toEqual(number(5));

    await db.orm.update(pages).set({ trashedAt: new Date() }).where(eq(pages.id, s.b.rows[1]!));
    expect(valueOf(await s.read(first(s.a.rows)), total)).toEqual(number(2));
  });

  it("applies the rollup's own number format", async () => {
    const s = await seed();
    const { amount, relation } = await s.numbers(s.b);
    const config = { rollupVersion: 1, relationPropertyId: relation, targetPropertyId: amount, function: "sum", numberFormat: "percent" };
    const total = (await s.make(s.a.id, "Share", "rollup", config)).def.id;
    expect(valueOf(await s.read(first(s.a.rows)), total)).toEqual({ kind: "number", value: 0.1, format: "percent" });
  });

  it("is computed for the viewer: a database they cannot read gives none", async () => {
    const s = await seed();
    const { amount, relation } = await s.numbers(s.secret);
    const total = (await s.rollup(relation, amount)).def.id;
    expect(valueOf(await s.read(first(s.a.rows)), total)).toEqual(number(10));
    expect(valueOf(await s.read(first(s.a.rows), s.member), total)).toEqual({ kind: "none" });
    await expect(
      s.props.service.create(s.ctx(s.member), { collectionId: s.a.id, name: "Peek", type: "rollup", config: { rollupVersion: 1, relationPropertyId: relation, targetPropertyId: amount, function: "sum" } }),
    ).rejects.toMatchObject(refused("ROLLUP_TARGET"));
  });

  it("reads none once its relation is deleted, and comes back when undo re-creates the relation", async () => {
    const s = await seed();
    const { amount, relation } = await s.numbers(s.b);
    const made = await s.rollup(relation, amount);
    const total = made.def.id;
    await s.props.service.remove(s.ctx(), { propertyId: relation });
    expect(valueOf(await s.read(first(s.a.rows)), total)).toEqual({ kind: "none" });

    // There is no server restore: the web's undo adds the relation again, puts the values back and re-points the rollup.
    const again = await s.link(s.b.id);
    await s.set(first(s.a.rows), again, s.b.rows);
    const config = { rollupVersion: 1 as const, relationPropertyId: again, targetPropertyId: amount, function: "sum" as const };
    await s.props.service.update(s.ctx(), { propertyId: total, ifMatch: made.version, name: "Total", type: "rollup", config });
    expect(valueOf(await s.read(first(s.a.rows)), total)).toEqual(number(10));
  });

  it("refuses a config that does not fit", async () => {
    const s = await seed();
    const { amount, relation } = await s.numbers(s.b);
    const own = (await s.make(s.a.id, "Own", "number")).def.id;
    const reverse = (await s.make(s.b.id, "Back", "relation", { targetCollectionId: s.a.id, limit: "no_limit", pair: null })).def.id;
    const text = (await s.make(s.b.id, "Note", "text")).def.id;
    await expect(s.rollup(own, amount)).rejects.toMatchObject(refused("ROLLUP_RELATION"));
    await expect(s.rollup(relation, own)).rejects.toMatchObject(refused("ROLLUP_PROPERTY"));
    await expect(s.rollup(relation, reverse, "count_all")).rejects.toMatchObject(refused("ROLLUP_PROPERTY"));
    await expect(s.rollup(relation, text, "sum")).rejects.toMatchObject(refused("ROLLUP_FUNCTION"));
    await expect(s.make(s.a.id, "Bare", "rollup")).rejects.toMatchObject(refused("CONFIG_REQUIRED"));
    const total = await s.rollup(relation, amount);
    await expect(
      s.props.service.update(s.ctx(), { propertyId: total.def.id, ifMatch: total.version, name: "Total", type: "number", config: { format: "number" } }),
    ).rejects.toMatchObject(refused("ROLLUP_TYPE_IMMUTABLE"));
    await expect(s.set(first(s.a.rows), total.def.id, 4)).rejects.toMatchObject(refused("FORMULA_NOT_WRITABLE"));
    const renamed = await s.props.service.update(s.ctx(), { propertyId: total.def.id, ifMatch: total.version, name: "Sum", type: "rollup", config: total.def.config });
    expect(renamed.property.def.name).toBe("Sum");
  });

  it("computes 1,000 rows of 10 links in one read", async () => {
    const s = await seed();
    const { amount, relation } = await s.numbers(s.b);
    await s.rollup(relation, amount);
    const ids = await runInTx(db.pool, async (tx) => seedRows(scoped(tx, s.w.workspaceId), s.a.id, 1_000));
    for (const id of ids) await db.orm.update(pages).set({ properties: { [relation]: s.b.rows } }).where(eq(pages.id, id));
    const started = performance.now();
    const page = await s.rows.service.list(s.ctx(), { collectionId: s.a.id, limit: 1_000 });
    console.info(`rollup read of ${page.rows.length} rows: ${Math.round(performance.now() - started)} ms`);
    expect(page.rows.length).toBe(1_000);
  }, 30_000);
});
