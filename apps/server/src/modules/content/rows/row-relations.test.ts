import { CollectionId, PropertyDef, PropertyId, RowId, type PropertyValue } from "@tn/core/contracts";
import { relatedOf } from "@tn/core/domain";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { seedCollection, seedRows } from "../../../../test/harness/seed-database.ts";
import { scoped } from "../../../db/scoped.ts";
import { runInTx } from "../../../db/tx.ts";
import type { WriteDeps } from "../../../db/withWrite.ts";
import { newId } from "../../../ids.ts";
import { seedMember, seedTeam, seedTeamMember, seedWorkspace, userCtx } from "../../workspaces/test-helpers.ts";
import { createTestPages } from "../pages/test-helpers.ts";
import { pages } from "../pages/tables.ts";
import { createRelationPairHandler, type ReverseCreated } from "../properties/relation-pair.ts";
import { createTestProperties } from "../properties/test-helpers.ts";
import { collectionProperties } from "../schema/tables.ts";
import { createRelationSyncHandler } from "./relation-sync.ts";
import { createTestRows } from "./test-helpers.ts";

const db = getTestDb();

afterAll(async () => {
  await closeTestDb();
});

const write: WriteDeps = {
  pool: db.pool,
  jobs: { enqueue: async () => undefined, register: async () => undefined, schedule: async () => undefined, start: async () => undefined, stop: async () => undefined },
  bus: { publish: () => undefined, subscribe: () => () => undefined, close: async () => undefined },
  newId,
  afterActivity: [],
};
const handlerDeps = { write, db, now: () => FIXED_NOW, newId };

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
  const link = (...[rowId, propertyId, ids, userId = w.userId]: [RowId, PropertyId, RowId[], (typeof w.userId)?]) => rows.service.patch(ctx(userId), { rowId, props: { [propertyId]: ids } });
  const valueOf = async (rowId: RowId, propertyId: PropertyId) => {
    const [row] = await db.orm.select({ properties: pages.properties }).from(pages).where(eq(pages.id, rowId));
    return relatedOf((row?.properties as Record<string, PropertyValue> | undefined)?.[propertyId]);
  };
  const defOf = async (propertyId: PropertyId) => {
    const [row] = await db.orm.select().from(collectionProperties).where(eq(collectionProperties.id, propertyId));
    return row === undefined ? null : { def: PropertyDef.parse(row.def), deleted: row.deletedAt !== null, version: row.version };
  };
  const relation = async (...[from, to, config = {}, name = "Linked"]: [CollectionId, CollectionId, Record<string, unknown>?, string?]) => {
    const created = await props.service.create(ctx(), { collectionId: from, name, type: "relation", config: { targetCollectionId: to, limit: "no_limit", pair: null, ...config } });
    return created.property;
  };
  /** Runs the queued relation jobs, and the ones those queue, in order. */
  let done = { props: 0, rows: 0 };
  const drain = async () => {
    const queued = [...props.jobsEnqueued.slice(done.props), ...rows.jobs.slice(done.rows)];
    done = { props: props.jobsEnqueued.length, rows: rows.jobs.length };
    for (const job of queued) {
      if (job.name === "relation-pair") await createRelationPairHandler(handlerDeps)(job.payload as never, { jobId: newId() });
      if (job.name === "relation-sync") await createRelationSyncHandler(handlerDeps)(job.payload as never, { jobId: newId() });
    }
    return queued;
  };
  const pending = async () => props.jobsEnqueued.slice(done.props);
  const twoWay = async (config: Record<string, unknown> = {}) => {
    const property = await relation(dbs.a.id, dbs.b.id, { ...config, pair: { propertyId: newId() } });
    await drain();
    if (property.def.type !== "relation" || property.def.config.pair === null) throw new Error("not paired");
    return { id: property.def.id, reverse: property.def.config.pair.propertyId };
  };
  return { w, member, closed, ...dbs, ctx, props, rows, link, valueOf, defOf, relation, drain, pending, twoWay };
}

const code = (c: string, reason: string) => ({ code: c, details: { reason } });
const row = (list: RowId[], i: number): RowId => {
  const id = list[i];
  if (id === undefined) throw new Error("no row");
  return id;
};

describe("relation values", () => {
  it("links readable rows and refuses another database's, trashed and unreadable ones", async () => {
    const s = await seed();
    const p = (await s.relation(s.a.id, s.b.id)).def.id;
    const [source, target, trashed] = [row(s.a.rows, 0), row(s.b.rows, 0), row(s.b.rows, 1)];
    await db.orm.update(pages).set({ trashedAt: FIXED_NOW }).where(eq(pages.id, trashed));
    for (const bad of [trashed, row(s.a.rows, 1), row(s.secret.rows, 0)]) {
      await expect(s.link(source, p, [bad])).rejects.toMatchObject(code("VALIDATION_FAILED", "RELATION_TARGET"));
    }
    await s.link(source, p, [target]);
    expect(await s.valueOf(source, p)).toEqual([target]);
    await db.orm.update(pages).set({ trashedAt: FIXED_NOW }).where(eq(pages.id, target));
    await s.link(source, p, [target, row(s.b.rows, 2)]);
    expect(await s.valueOf(source, p)).toEqual([target, row(s.b.rows, 2)]);
  });

  it("holds one page when limited, and keeps links the editor cannot read", async () => {
    const s = await seed();
    const one = (await s.relation(s.a.id, s.b.id, { limit: "one" }, "One")).def.id;
    await expect(s.link(row(s.a.rows, 0), one, [row(s.b.rows, 0), row(s.b.rows, 1)])).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    const hidden = (await s.relation(s.a.id, s.secret.id, {}, "Hidden")).def.id;
    const target = row(s.secret.rows, 0);
    await s.link(row(s.a.rows, 0), hidden, [target]);
    await s.link(row(s.a.rows, 0), hidden, [], s.member);
    expect(await s.valueOf(row(s.a.rows, 0), hidden)).toEqual([target]);
  });

  it("needs edit access on the target to create or change a two-way link", async () => {
    const s = await seed();
    await expect(
      s.props.service.create(s.ctx(s.member), { collectionId: s.a.id, name: "No", type: "relation", config: { targetCollectionId: s.secret.id, limit: "no_limit", pair: null } }),
    ).rejects.toMatchObject(code("VALIDATION_FAILED", "RELATION_TARGET"));
    const pair = await s.twoWay();
    // The member reads Projects but may not edit it once its team is one they only view.
    await db.orm.update(pages).set({ teamId: s.closed }).where(eq(pages.id, s.b.id));
    await expect(s.link(row(s.a.rows, 0), pair.id, [row(s.b.rows, 0)], s.member)).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  });

  it("lets links from before a one-page limit be removed but not added to", async () => {
    const s = await seed();
    const created = await s.relation(s.a.id, s.b.id);
    const [source, x, y, z] = [row(s.a.rows, 0), row(s.b.rows, 0), row(s.b.rows, 1), row(s.b.rows, 2)];
    await s.link(source, created.def.id, [x, y, z]);
    await s.props.service.update(s.ctx(), { propertyId: created.def.id, ifMatch: created.version, name: "Linked", type: "relation", config: { targetCollectionId: s.b.id, limit: "one", pair: null } });
    await s.link(source, created.def.id, [x, y]);
    await expect(s.link(source, created.def.id, [x, z])).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect(await s.valueOf(source, created.def.id)).toEqual([x, y]);
  });

  it("keeps a trashed link when the writer was never shown it", async () => {
    const s = await seed();
    const p = (await s.relation(s.a.id, s.b.id)).def.id;
    const [source, x, y] = [row(s.a.rows, 0), row(s.b.rows, 0), row(s.b.rows, 1)];
    await s.link(source, p, [x, y]);
    await db.orm.update(pages).set({ trashedAt: FIXED_NOW }).where(eq(pages.id, y));
    await s.rows.service.patch(s.ctx(), { rowId: source, props: { [p]: [x] }, keepHidden: true });
    expect(await s.valueOf(source, p)).toEqual([x, y]);
    await s.rows.service.patch(s.ctx(), { rowId: source, props: { [p]: [] }, keepHidden: true });
    expect(await s.valueOf(source, p)).toEqual([y]);
  });

  it("keeps a template's and a copy's links one-way when the actor cannot edit the target", async () => {
    const s = await seed();
    const pair = await s.twoWay();
    const [source, target] = [row(s.a.rows, 0), row(s.b.rows, 0)];
    await s.link(source, pair.id, [target]);
    await s.drain();
    await db.orm.update(pages).set({ teamId: s.closed }).where(eq(pages.id, s.b.id));
    const copier = createTestPages(db);
    await copier.service.duplicate(s.ctx(s.member), { pageId: source as never });
    expect(copier.jobNames).not.toContain("relation-sync");
    await copier.service.duplicate(s.ctx(), { pageId: source as never });
    expect(copier.jobNames).toContain("relation-sync");
  });

  it("refuses a type change into or out of relation", async () => {
    const s = await seed();
    const created = await s.relation(s.a.id, s.b.id);
    await expect(
      s.props.service.update(s.ctx(), { propertyId: created.def.id, ifMatch: created.version, name: "Linked", type: "text", config: {} }),
    ).rejects.toMatchObject(code("VALIDATION_FAILED", "RELATION_TYPE_IMMUTABLE"));
  });
});

describe("two-way relations", () => {
  it("creates the reverse property once, with the links already made", async () => {
    const s = await seed();
    const property = await s.relation(s.a.id, s.b.id);
    await s.link(row(s.a.rows, 0), property.def.id, [row(s.b.rows, 0)]);
    await s.props.service.update(s.ctx(), {
      propertyId: property.def.id,
      ifMatch: property.version,
      name: "Linked",
      type: "relation",
      config: { targetCollectionId: s.b.id, limit: "no_limit", pair: { propertyId: newId() } },
    });
    const queued = await s.drain();
    const job = queued.find((j) => j.name === "relation-pair");
    if (job === undefined) throw new Error("no pair job");
    await createRelationPairHandler(handlerDeps)(job.payload as never, { jobId: newId() });
    const reverse = (job.payload as { pairPropertyId: PropertyId }).pairPropertyId;
    const made = await s.defOf(reverse);
    expect(made?.def).toMatchObject({ name: "Tasks", type: "relation", config: { targetCollectionId: s.a.id, pair: { propertyId: property.def.id } } });
    expect(made?.version).toBe(1);
    expect(await s.valueOf(row(s.b.rows, 0), reverse)).toEqual([row(s.a.rows, 0)]);
  });

  it("reports the reverse property once, with a context that writes as the user", async () => {
    const s = await seed();
    await s.relation(s.a.id, s.b.id, { pair: { propertyId: newId() } });
    const job = (await s.pending()).find((j) => j.name === "relation-pair");
    if (job === undefined) throw new Error("no pair job");
    const made = vi.fn<(created: ReverseCreated) => Promise<void>>(async () => undefined);
    const handle = createRelationPairHandler(handlerDeps, made);
    await handle(job.payload as never, { jobId: newId() });
    await handle(job.payload as never, { jobId: newId() });
    expect(made).toHaveBeenCalledTimes(1);
    const created = made.mock.calls[0]?.[0];
    expect(created?.collectionId).toBe(s.b.id);
    expect(created?.nextCtx().actor.kind).toBe("user");
  });

  it("reports it again when the job is retried, with the same mutation id for a view", async () => {
    const s = await seed();
    await s.relation(s.a.id, s.b.id, { pair: { propertyId: newId() } });
    const job = (await s.pending()).find((j) => j.name === "relation-pair");
    if (job === undefined) throw new Error("no pair job");
    const made = vi.fn<(created: ReverseCreated) => Promise<void>>(async () => undefined);
    made.mockRejectedValueOnce(new Error("died before the column was shown"));
    const handle = createRelationPairHandler(handlerDeps, made);
    const jobId = newId();
    await expect(handle(job.payload as never, { jobId })).rejects.toThrow("died");
    await handle(job.payload as never, { jobId });
    expect(made).toHaveBeenCalledTimes(2);
    const viewId = newId();
    const [first, retry] = made.mock.calls.map(([created]) => created.nextCtx(viewId).clientMutationId);
    expect(retry).toBe(first);
  });

  it("mirrors adds and removals, converging on replays and without queueing from the mirror", async () => {
    const s = await seed();
    const pair = await s.twoWay();
    const [one, two, target] = [row(s.a.rows, 0), row(s.a.rows, 1), row(s.b.rows, 0)];
    await s.link(one, pair.id, [target]);
    await s.link(two, pair.id, [target]);
    const queued = await s.drain();
    expect(await s.valueOf(target, pair.reverse)).toEqual([one, two]);
    await s.link(one, pair.id, []);
    await s.drain();
    for (const job of queued) await createRelationSyncHandler(handlerDeps)(job.payload as never, { jobId: newId() });
    expect(await s.valueOf(target, pair.reverse)).toEqual([two]);
    await s.link(target, pair.reverse, []);
    await s.drain();
    expect(await s.valueOf(two, pair.id)).toEqual([]);
    expect(await s.drain()).toEqual([]);
  });

  it("moves the link when the other side holds one page", async () => {
    const s = await seed();
    const pair = await s.twoWay();
    const reverse = await s.defOf(pair.reverse);
    if (reverse === null) throw new Error("no reverse");
    await s.props.service.update(s.ctx(), { propertyId: pair.reverse, ifMatch: reverse.version, name: reverse.def.name, type: "relation", config: { ...reverse.def.config, limit: "one" } });
    const [one, two, target] = [row(s.a.rows, 0), row(s.a.rows, 1), row(s.b.rows, 0)];
    await s.link(one, pair.id, [target]);
    await s.drain();
    await s.link(two, pair.id, [target]);
    await s.drain();
    expect(await s.valueOf(target, pair.reverse)).toEqual([two]);
    expect(await s.valueOf(one, pair.id)).toEqual([]);
  });

  it("removes the reverse property when turned off, and leaves it one-way when a side is deleted", async () => {
    const s = await seed();
    const pair = await s.twoWay();
    const source = await s.defOf(pair.id);
    if (source === null) throw new Error("no source");
    await s.props.service.update(s.ctx(), { propertyId: pair.id, ifMatch: source.version, name: source.def.name, type: "relation", config: { ...source.def.config, pair: null } });
    await s.drain();
    expect((await s.defOf(pair.reverse))?.deleted).toBe(true);

    const other = await seed();
    const kept = await other.twoWay();
    await other.props.service.remove(other.ctx(), { propertyId: kept.id });
    await other.drain();
    expect((await other.defOf(kept.reverse))?.deleted).toBe(false);
    await other.link(row(other.b.rows, 0), kept.reverse, [row(other.a.rows, 0)]);
  });

  it("removes the reverse property when the source is deleted before the job runs", async () => {
    const s = await seed();
    const pair = await s.twoWay();
    const source = await s.defOf(pair.id);
    if (source === null) throw new Error("no source");
    await s.props.service.update(s.ctx(), { propertyId: pair.id, ifMatch: source.version, name: source.def.name, type: "relation", config: { ...source.def.config, pair: null } });
    await s.props.service.remove(s.ctx(), { propertyId: pair.id });
    await s.drain();
    expect((await s.defOf(pair.reverse))?.deleted).toBe(true);
  });
});

describe("related rows", () => {
  it("names only the pages the caller may read, and searches by title", async () => {
    const s = await seed();
    const open = (await s.relation(s.a.id, s.b.id)).def.id;
    const hidden = (await s.relation(s.a.id, s.secret.id, {}, "Hidden")).def.id;
    await s.link(row(s.a.rows, 0), open, [row(s.b.rows, 0), row(s.b.rows, 1)]);
    await s.link(row(s.a.rows, 0), hidden, [row(s.secret.rows, 0)]);
    await db.orm.update(pages).set({ trashedAt: FIXED_NOW }).where(eq(pages.id, row(s.b.rows, 1)));
    const listed = await s.rows.service.list(s.ctx(s.member), { collectionId: s.a.id, limit: 100 });
    expect(listed.related?.map((r) => r.id)).toEqual([row(s.b.rows, 0)]);
    const found = await s.rows.service.refs(s.ctx(s.member), { collectionId: s.b.id, q: "row 3", limit: 10 });
    expect(found.refs.map((r) => r.id)).toEqual([row(s.b.rows, 2)]);
    await expect(s.rows.service.refs(s.ctx(s.member), { collectionId: s.secret.id, q: "", limit: 10 })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("copies a database with its self-relation pointing at the copy", async () => {
    const s = await seed();
    const other = (await s.relation(s.a.id, s.b.id, {}, "Other")).def.id;
    const self = (await s.relation(s.a.id, s.a.id, {}, "Self")).def.id;
    await s.link(row(s.a.rows, 0), self, [row(s.a.rows, 1)]);
    await s.link(row(s.a.rows, 0), other, [row(s.b.rows, 0)]);
    const { page } = await createTestPages(db).service.duplicate(s.ctx(), { pageId: s.a.id as never });
    const copied = await db.orm.select().from(collectionProperties).where(eq(collectionProperties.collectionId, page.id));
    const defs = copied.map((c) => ({ id: PropertyId.parse(c.id), def: PropertyDef.parse(c.def) }));
    const copy = defs.find((d) => d.def.name === "Self");
    expect(copy?.def.config).toMatchObject({ targetCollectionId: page.id });
    expect(defs.find((d) => d.def.name === "Other")?.def.config).toMatchObject({ targetCollectionId: s.b.id });
    const rows = await db.orm.select({ id: pages.id, properties: pages.properties }).from(pages).where(eq(pages.collectionId, page.id));
    const links = rows.flatMap((r) => relatedOf((r.properties as Record<string, PropertyValue>)[copy?.id ?? PropertyId.parse(newId())]));
    expect(links).toHaveLength(1);
    expect(rows.map((r) => r.id)).toContain(links[0]);
  });
});
