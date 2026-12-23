import {
  OptionId,
  type CollectionId,
  type TeamId,
  type UserId,
  type WorkspaceId,
} from "@tn/core/contracts";
import { richTextFromPlain } from "@tn/core/domain";
import { sql } from "drizzle-orm";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pages } from "../pages/tables.ts";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { seedCollection, seedRows } from "../../../../test/harness/seed-database.ts";
import type { ServiceCtx } from "../../../db/ctx.ts";
import { scopedRead } from "../../../db/scoped.ts";
import { AppError } from "../../../errors.ts";
import { newId } from "../../../ids.ts";
import { assertEveryMethodIsOp } from "../../workspaces/index.ts";
import { seedWorkspace, userCtx } from "../../workspaces/test-helpers.ts";
import { createTestProperties, seedPropertiesWorld } from "./test-helpers.ts";

const db = getTestDb();
const t = createTestProperties(db);
const { service } = t;

type World = Awaited<ReturnType<typeof seedPropertiesWorld>>;
let world: World;

beforeAll(async () => {
  world = await seedPropertiesWorld(db);
});

afterAll(async () => {
  await closeTestDb();
});

const asOwner = (
  w: Pick<World, "ownerId" | "workspaceId"> = world,
  opts?: { clientMutationId?: string; now?: Date },
) =>
  userCtx({
    userId: w.ownerId,
    workspaceId: w.workspaceId,
    ...(opts?.clientMutationId === undefined ? {} : { clientMutationId: opts.clientMutationId }),
    ...(opts?.now === undefined ? {} : { now: opts.now }),
  });

const asMember = () => userCtx({ userId: world.memberId, workspaceId: world.workspaceId });

const asReader = (): ServiceCtx => ({
  actor: { kind: "agent", userId: world.memberId, clientId: "reader-client", scope: "read" },
  accountIndex: null,
  sessionId: null,
  workspaceId: world.workspaceId,
  requestId: "req-reader",
  clientMutationId: newId(),
  now: FIXED_NOW,
});

async function expectAppError(p: Promise<unknown>, code: string, reason?: string): Promise<void> {
  try {
    await p;
    expect.unreachable(`expected AppError ${code}`);
  } catch (err) {
    expect(err).toBeInstanceOf(AppError);
    const appErr = err as AppError;
    expect(appErr.code).toBe(code);
    if (reason !== undefined) {
      expect(appErr.details).toMatchObject({ reason });
    }
  }
}

async function seedDb(
  teamId: TeamId = world.teamId,
  workspaceId: WorkspaceId = world.workspaceId,
  ownerId: UserId = world.ownerId,
) {
  return seedCollection(scopedRead(db.orm, workspaceId), {
    teamId,
    createdBy: ownerId,
    title: "Props Test DB",
  });
}

describe("properties service: create, update, remove", () => {
  it("turns a Created by column into a Person column holding each row's author", async () => {
    const seeded = await seedDb();
    const { property } = await service.create(asOwner(), { collectionId: seeded.collection, name: "By", type: "created_by" });
    const [rowId] = await seedRows(scopedRead(db.orm, world.workspaceId), seeded.collection, 1);
    const [before] = await db.orm.select({ createdBy: pages.createdBy }).from(pages).where(eq(pages.id, rowId!));

    await service.update(asOwner(), { propertyId: property.def.id, name: "By", type: "person", config: {}, ifMatch: property.version });

    const [after] = await db.orm.select({ properties: pages.properties }).from(pages).where(eq(pages.id, rowId!));
    expect(after!.properties).toMatchObject({ [property.def.id]: [before!.createdBy] });
  });

  it("status created without config gets the 3 default options and groups", async () => {
    const seeded = await seedDb();
    const { property } = await service.create(asOwner(), {
      collectionId: seeded.collection,
      name: "Status",
      type: "status",
    });

    expect(property.def.type).toBe("status");
    if (property.def.type !== "status") throw new Error("expected status");
    expect(property.def.config.options.map((o) => o.name)).toEqual(["Not started", "In progress", "Done"]);
    expect(property.def.config.groups.map((g) => g.id)).toEqual(["to_do", "in_progress", "complete"]);
    expect(property.def.config.defaultOptionId).toBe(property.def.config.options[0]?.id);
  });

  it("rejects missing If-Match with VALIDATION_FAILED (IF_MATCH_REQUIRED) and stale If-Match with STALE_VERSION", async () => {
    const seeded = await seedDb();
    const { property } = await service.create(asOwner(), {
      collectionId: seeded.collection,
      name: "Notes",
      type: "text",
    });

    await expectAppError(
      service.update(asOwner(), {
        propertyId: property.def.id,
        name: "Notes 2",
        type: "text",
        config: {},
      }),
      "VALIDATION_FAILED",
      "IF_MATCH_REQUIRED",
    );

    await expectAppError(
      service.update(asOwner(), {
        propertyId: property.def.id,
        name: "Notes 2",
        type: "text",
        config: {},
        ifMatch: 999,
      }),
      "STALE_VERSION",
    );
  });

  it("type change converts 3 seeded rows, bumps row/collection versions, enqueues derive-row-search, and throttles within 5s", async () => {
    t.setNow(FIXED_NOW);
    const seeded = await seedDb();
    const { property } = await service.create(asOwner(), {
      collectionId: seeded.collection,
      name: "Score",
      type: "text",
    });
    const propId = property.def.id;
    const rowIds = await seedRows(scopedRead(db.orm, world.workspaceId), seeded.collection, [
      { [propId]: richTextFromPlain("12") },
      { [propId]: richTextFromPlain("x") },
      { [propId]: richTextFromPlain("45.5") },
    ]);

    const [colBefore] = (
      await db.pool.query<{ version: number }>(`SELECT version FROM collections WHERE id = $1`, [seeded.collection])
    ).rows;
    const jobsBefore = t.jobsEnqueued.length;

    const updated = await service.update(asOwner(), {
      propertyId: propId,
      name: "Score",
      type: "number",
      config: { format: "number" },
      ifMatch: property.version,
    });
    expect(updated.convertedRows).toBe(3);
    expect(updated.property.version).toBe(property.version + 1);

    const [colAfter] = (
      await db.pool.query<{ version: number }>(`SELECT version FROM collections WHERE id = $1`, [seeded.collection])
    ).rows;
    expect(colAfter?.version).toBe((colBefore?.version ?? 0) + 1);

    const rowsAfter = (
      await db.pool.query<{ id: string; version: number; properties: Record<string, unknown>; prop_versions: Record<string, unknown> }>(
        `SELECT id, version, properties, prop_versions FROM pages WHERE id = ANY($1::text[]) ORDER BY id`,
        [rowIds],
      )
    ).rows;
    const byId = new Map(rowsAfter.map((r) => [r.id, r]));
    expect(byId.get(rowIds[0]!)?.properties[propId]).toBe(12);
    expect(byId.get(rowIds[1]!)?.properties[propId]).toBeUndefined();
    expect(byId.get(rowIds[2]!)?.properties[propId]).toBe(45.5);
    for (const id of rowIds) {
      const r = byId.get(id)!;
      expect(r.version).toBe(2);
      expect(r.prop_versions[propId]).toEqual({ v: 2, by: world.ownerId });
    }

    const newJobs = t.jobsEnqueued.slice(jobsBefore);
    expect(newJobs).toHaveLength(1);
    expect(newJobs[0]?.name).toBe("derive-row-search");

    // Second conversion within 5s -> 429 RATE_LIMITED
    const twoSecondsLater = new Date(FIXED_NOW.getTime() + 2_000);
    await expectAppError(
      service.update(asOwner(world, { now: twoSecondsLater }), {
        propertyId: propId,
        name: "Score",
        type: "text",
        config: {},
        ifMatch: updated.property.version,
      }),
      "RATE_LIMITED",
    );

    // After >= 5s -> succeeds
    const sixSecondsLater = new Date(FIXED_NOW.getTime() + 6_000);
    const backToText = await service.update(asOwner(world, { now: sixSecondsLater }), {
      propertyId: propId,
      name: "Score",
      type: "text",
      config: {},
      ifMatch: updated.property.version,
    });
    expect(backToText.property.def.type).toBe("text");
  });

  it("changing text to select returns the derived options, stores option ids, and logs one activity row", async () => {
    t.setNow(FIXED_NOW);
    const seeded = await seedDb();
    const { property } = await service.create(asOwner(), { collectionId: seeded.collection, name: "Tag", type: "text" });
    const propId = property.def.id;
    const rowIds = await seedRows(scopedRead(db.orm, world.workspaceId), seeded.collection, [
      { [propId]: richTextFromPlain("Urgent") },
      { [propId]: richTextFromPlain("Urgent ") },
    ]);

    const updated = await service.update(asOwner(), {
      propertyId: propId,
      name: "Tag",
      type: "select",
      config: { options: [] },
      ifMatch: property.version,
    });
    const options = updated.property.def.type === "select" ? updated.property.def.config.options : [];
    expect(options.map((o) => o.name)).toEqual(["Urgent"]);

    const rows = await db.pool.query<{ properties: Record<string, unknown> }>(
      `SELECT properties FROM pages WHERE id = ANY($1::text[])`,
      [rowIds],
    );
    expect(rows.rows.map((r) => r.properties[propId])).toEqual([options[0]!.id, options[0]!.id]);
    const activity = await db.pool.query(`SELECT 1 FROM activity WHERE target_id = $1 AND verb = 'property.update'`, [propId]);
    expect(activity.rowCount).toBe(1);
  });

  it("removing an option nulls only the rows holding it", async () => {
    t.setNow(FIXED_NOW);
    const seeded = await seedDb();
    const red = { id: OptionId.parse(newId()), name: "Red", color: "red" as const };
    const blue = { id: OptionId.parse(newId()), name: "Blue", color: "blue" as const };
    const { property } = await service.create(asOwner(), { collectionId: seeded.collection, name: "Tag", type: "select", config: { options: [red, blue] } });
    const propId = property.def.id;
    const rowIds = await seedRows(scopedRead(db.orm, world.workspaceId), seeded.collection, [{ [propId]: red.id }, { [propId]: blue.id }, {}]);

    const updated = await service.update(asOwner(), { propertyId: propId, name: "Tag", type: "select", config: { options: [blue] }, ifMatch: property.version });
    expect(updated.convertedRows).toBe(1);

    const { rows } = await db.pool.query<{ version: number; properties: Record<string, unknown> }>(
      `SELECT version, properties FROM pages WHERE id = ANY($1::text[]) ORDER BY array_position($1::text[], id)`,
      [rowIds],
    );
    expect(rows.map((r) => [r.version, r.properties[propId]])).toEqual([[2, undefined], [1, blue.id], [1, undefined]]);
  });

  it("removing a multi-select option takes only that pick out of each row", async () => {
    t.setNow(FIXED_NOW);
    const seeded = await seedDb();
    const red = { id: OptionId.parse(newId()), name: "Red", color: "red" as const };
    const blue = { id: OptionId.parse(newId()), name: "Blue", color: "blue" as const };
    const { property } = await service.create(asOwner(), { collectionId: seeded.collection, name: "Tags", type: "multi_select", config: { options: [red, blue] } });
    const propId = property.def.id;
    const rowIds = await seedRows(scopedRead(db.orm, world.workspaceId), seeded.collection, [
      { [propId]: [red.id, blue.id] },
      { [propId]: [red.id] },
      { [propId]: [blue.id] },
      {},
    ]);

    const updated = await service.update(asOwner(), { propertyId: propId, name: "Tags", type: "multi_select", config: { options: [blue] }, ifMatch: property.version });
    expect(updated.convertedRows).toBe(2);

    const { rows } = await db.pool.query<{ version: number; properties: Record<string, unknown> }>(
      `SELECT version, properties FROM pages WHERE id = ANY($1::text[]) ORDER BY array_position($1::text[], id)`,
      [rowIds],
    );
    expect(rows.map((r) => [r.version, r.properties[propId]])).toEqual([[2, [blue.id]], [2, []], [1, [blue.id]], [1, undefined]]);
  });

  it("deleting an unused option rewrites no row and leaves no throttle stamp", async () => {
    t.setNow(FIXED_NOW);
    const seeded = await seedDb();
    const red = { id: OptionId.parse(newId()), name: "Red", color: "red" as const };
    const blue = { id: OptionId.parse(newId()), name: "Blue", color: "blue" as const };
    const { property } = await service.create(asOwner(), { collectionId: seeded.collection, name: "Tag", type: "select", config: { options: [red, blue] } });
    const propId = property.def.id;
    await seedRows(scopedRead(db.orm, world.workspaceId), seeded.collection, [{ [propId]: blue.id }]);

    const updated = await service.update(asOwner(), { propertyId: propId, name: "Tag", type: "select", config: { options: [blue] }, ifMatch: property.version });
    expect(updated.convertedRows).toBe(0);
    const stamp = await db.pool.query<{ last_conversion_at: Date | null }>(`SELECT last_conversion_at FROM collections WHERE id = $1`, [seeded.collection]);
    expect(stamp.rows[0]?.last_conversion_at).toBeNull();
  });

  it("two in-use options deleted back to back both succeed, and a same-named option does not take the rows", async () => {
    t.setNow(FIXED_NOW);
    const seeded = await seedDb();
    const red = { id: OptionId.parse(newId()), name: "Red", color: "red" as const };
    const twin = { id: OptionId.parse(newId()), name: "red", color: "pink" as const };
    const blue = { id: OptionId.parse(newId()), name: "Blue", color: "blue" as const };
    const { property } = await service.create(asOwner(), { collectionId: seeded.collection, name: "Tag", type: "select", config: { options: [red, twin, blue] } });
    const propId = property.def.id;
    const rowIds = await seedRows(scopedRead(db.orm, world.workspaceId), seeded.collection, [{ [propId]: red.id }, { [propId]: blue.id }]);
    const values = async () => {
      const { rows } = await db.pool.query<{ properties: Record<string, unknown> }>(
        `SELECT properties FROM pages WHERE id = ANY($1::text[]) ORDER BY array_position($1::text[], id)`,
        [rowIds],
      );
      return rows.map((r) => r.properties[propId]);
    };

    const first = await service.update(asOwner(), { propertyId: propId, name: "Tag", type: "select", config: { options: [twin, blue] }, ifMatch: property.version });
    expect([first.convertedRows, await values()]).toEqual([1, [undefined, blue.id]]);
    const second = await service.update(asOwner(), { propertyId: propId, name: "Tag", type: "select", config: { options: [twin] }, ifMatch: first.property.version });
    expect([second.convertedRows, await values()]).toEqual([1, [undefined, undefined]]);
  });

  it("a new status property puts existing rows, trashed ones too, on its default without marking them edited", async () => {
    const seeded = await seedDb();
    // The first id the service takes is the property's: knowing it lets a row hold a value for it already.
    const propId = newId();
    const ids = [propId];
    const fixed = createTestProperties(db, { newId: () => ids.shift() ?? newId() });
    const rowIds = await seedRows(scopedRead(db.orm, world.workspaceId), seeded.collection, [{}, { [propId]: "kept" }, {}]);
    const [emptyId, heldId, trashedId] = rowIds;
    await db.orm.update(pages).set({ trashedAt: FIXED_NOW }).where(eq(pages.id, trashedId!));
    const row = async (id: string) => (await db.orm.select().from(pages).where(eq(pages.id, id)))[0]!;
    const before = await row(emptyId!);
    const held = await row(heldId!);

    const { property } = await fixed.service.create(asOwner(), { collectionId: seeded.collection, name: "Stage", type: "status" });
    if (property.def.type !== "status") throw new Error("expected status");
    expect(property.def.id).toBe(propId);
    const filled = { [propId]: property.def.config.defaultOptionId };

    const after = await row(emptyId!);
    expect(after.properties).toEqual(filled);
    expect(after.version).toBe(before.version + 1);
    expect(after.updatedAt).toEqual(before.updatedAt);
    expect((await row(trashedId!)).properties).toEqual(filled);
    expect(await row(heldId!)).toMatchObject({ properties: { [propId]: "kept" }, version: held.version });
  });

  it("backfillDefault: false (imports) leaves existing rows empty", async () => {
    const seeded = await seedDb();
    const [rowId] = await seedRows(scopedRead(db.orm, world.workspaceId), seeded.collection, [{}]);
    await service.create(asOwner(), { collectionId: seeded.collection, name: "Stage", type: "status", backfillDefault: false });
    const [after] = await db.orm.select().from(pages).where(eq(pages.id, rowId!));
    expect(after?.properties).toEqual({});
  });

  it("removing a status option clears the rows holding it", async () => {
    t.setNow(FIXED_NOW);
    const seeded = await seedDb();
    const { property } = await service.create(asOwner(), { collectionId: seeded.collection, name: "Stage", type: "status" });
    if (property.def.type !== "status") throw new Error("expected status");
    const { options, groups } = property.def.config;
    const gone = options[1]!.id;
    const propId = property.def.id;
    await seedRows(scopedRead(db.orm, world.workspaceId), seeded.collection, [{ [propId]: gone }]);

    const config = {
      ...property.def.config,
      options: options.filter((o) => o.id !== gone),
      groups: groups.map((g) => ({ ...g, optionIds: g.optionIds.filter((id) => id !== gone) })),
    };
    const updated = await service.update(asOwner(), { propertyId: propId, name: "Stage", type: "status", config, ifMatch: property.version });
    expect(updated.convertedRows).toBe(1);
  });

  it("refuses conversion of 5,001 rows with CONVERSION_TOO_LARGE", async () => {
    const seeded = await seedDb();
    const { property } = await service.create(asOwner(), {
      collectionId: seeded.collection,
      name: "Bulk",
      type: "text",
    });
    const t0 = Date.now();
    await db.orm.execute(sql`
      INSERT INTO pages (id, workspace_id, team_id, parent_type, collection_id, title, position, created_by, updated_by)
      SELECT
        gen_random_uuid()::text,
        ${world.workspaceId},
        ${world.teamId},
        'collection',
        ${seeded.collection},
        'Row ' || g::text,
        'a' || lpad(g::text, 5, '0'),
        ${world.ownerId},
        ${world.ownerId}
      FROM generate_series(1, 5001) AS g
    `);
    console.info(`bulk insert(5001) elapsed=${Date.now() - t0}ms`);

    await expectAppError(
      service.update(asOwner(), {
        propertyId: property.def.id,
        name: "Bulk",
        type: "number",
        config: { format: "number" },
        ifMatch: property.version,
      }),
      "VALIDATION_FAILED",
      "CONVERSION_TOO_LARGE",
    );
    // A collection this size is not backfilled either: the create still succeeds.
    await service.create(asOwner(), { collectionId: seeded.collection, name: "Stage", type: "status" });
    const touched = await db.pool.query(`SELECT 1 FROM pages WHERE collection_id = $1 AND version > 1`, [seeded.collection]);
    expect(touched.rowCount).toBe(0);
  }, 30_000);

  it("rejects formula > 1,000 chars, > 500 AST nodes, and formula cycles", async () => {
    const seeded = await seedDb();
    const longExpr = `"${"a".repeat(1_001)}"`;
    await expectAppError(
      service.create(asOwner(), {
        collectionId: seeded.collection,
        name: "TooLong",
        type: "formula",
        config: { formulaVersion: 1, expression: longExpr },
      }),
      "VALIDATION_FAILED",
    );

    // > 500 AST nodes: 1 + 1 + ... (260 additions = 521 nodes, within 1,000 chars)
    const manyNodesExpr = Array.from({ length: 260 }, () => "1").join("+");
    expect(manyNodesExpr.length).toBeLessThanOrEqual(1_000);
    await expectAppError(
      service.create(asOwner(), {
        collectionId: seeded.collection,
        name: "TooManyNodes",
        type: "formula",
        config: { formulaVersion: 1, expression: manyNodesExpr },
      }),
      "VALIDATION_FAILED",
      "FORMULA_TOO_LARGE",
    );

    const fA = (
      await service.create(asOwner(), {
        collectionId: seeded.collection,
        name: "FA",
        type: "formula",
        config: { formulaVersion: 1, expression: "1" },
      })
    ).property;
    const fB = (
      await service.create(asOwner(), {
        collectionId: seeded.collection,
        name: "FB",
        type: "formula",
        config: { formulaVersion: 1, expression: `prop("${fA.def.id}") + 1` },
      })
    ).property;

    await expectAppError(
      service.update(asOwner(), {
        propertyId: fA.def.id,
        name: "FA",
        type: "formula",
        config: { formulaVersion: 1, expression: `prop("${fB.def.id}") + 1` },
        ifMatch: fA.version,
      }),
      "VALIDATION_FAILED",
      "FORMULA_CYCLE",
    );
  });

  it("rejects creating or renaming a property to an existing name, case-insensitively", async () => {
    const seeded = await seedDb();
    const { property } = await service.create(asOwner(), { collectionId: seeded.collection, name: "Score", type: "number" });
    await expectAppError(service.create(asOwner(), { collectionId: seeded.collection, name: "score", type: "text" }), "VALIDATION_FAILED", "DUPLICATE_NAME");

    const other = (await service.create(asOwner(), { collectionId: seeded.collection, name: "Other", type: "text" })).property;
    await expectAppError(
      service.update(asOwner(), { propertyId: other.def.id, name: "SCORE", type: "text", config: {}, ifMatch: other.version }),
      "VALIDATION_FAILED",
      "DUPLICATE_NAME",
    );
    const recased = await service.update(asOwner(), { propertyId: property.def.id, name: "score", type: "number", config: { format: "number" }, ifMatch: property.version });
    expect(recased.property.def.name).toBe("score");
  });

  it("rejects duplicate option ids and soft-deletes non-title properties", async () => {
    const seeded = await seedDb();
    const dupOpt = OptionId.parse(newId());
    await expectAppError(
      service.create(asOwner(), {
        collectionId: seeded.collection,
        name: "BadSel",
        type: "select",
        config: {
          options: [
            { id: dupOpt, name: "A", color: "gray" },
            { id: dupOpt, name: "B", color: "blue" },
          ],
        },
      }),
      "VALIDATION_FAILED",
    );

    const { property } = await service.create(asOwner(), {
      collectionId: seeded.collection,
      name: "Temp",
      type: "checkbox",
    });
    const removed = await service.remove(asOwner(), { propertyId: property.def.id });
    expect(removed.property.def.id).toBe(property.def.id);
    await expectAppError(service.remove(asOwner(), { propertyId: property.def.id }), "NOT_FOUND");
  });
});

describe("properties service: security & op coverage", () => {
  it("assertEveryMethodIsOp passes", () => {
    expect(() => assertEveryMethodIsOp(service)).not.toThrow();
  });

  it("denies private-team non-member with NOT_FOUND on create, update, remove", async () => {
    const priv = await seedDb(world.privateTeamId);
    const { property } = await service.create(asOwner(), {
      collectionId: priv.collection,
      name: "SecretProp",
      type: "text",
    });

    await expectAppError(
      service.create(asMember(), { collectionId: priv.collection, name: "X", type: "text" }),
      "NOT_FOUND",
    );
    await expectAppError(
      service.update(asMember(), { propertyId: property.def.id, name: "Y", type: "text", config: {}, ifMatch: 1 }),
      "NOT_FOUND",
    );
    await expectAppError(service.remove(asMember(), { propertyId: property.def.id }), "NOT_FOUND");
  });

  it("denies foreign workspace with NOT_FOUND", async () => {
    const foreign = await seedWorkspace(db);
    const foreignDb = await seedDb(foreign.teamId, foreign.workspaceId, foreign.userId);
    const { property } = await service.create(
      asOwner({ ownerId: foreign.userId, workspaceId: foreign.workspaceId }),
      { collectionId: foreignDb.collection, name: "Foreign", type: "text" },
    );

    await expectAppError(
      service.create(asOwner(), { collectionId: foreignDb.collection, name: "X", type: "text" }),
      "NOT_FOUND",
    );
    await expectAppError(
      service.update(asOwner(), { propertyId: property.def.id, name: "Y", type: "text", config: {}, ifMatch: 1 }),
      "NOT_FOUND",
    );
    await expectAppError(service.remove(asOwner(), { propertyId: property.def.id }), "NOT_FOUND");
  });

  it("denies reader with FORBIDDEN and refuses deleting title property with VALIDATION_FAILED", async () => {
    const seeded = await seedDb();
    const { property } = await service.create(asOwner(), {
      collectionId: seeded.collection,
      name: "ReadCheck",
      type: "text",
    });

    await expectAppError(
      service.create(asReader(), { collectionId: seeded.collection, name: "X", type: "text" }),
      "FORBIDDEN",
    );
    await expectAppError(
      service.update(asReader(), { propertyId: property.def.id, name: "Y", type: "text", config: {}, ifMatch: 1 }),
      "FORBIDDEN",
    );
    await expectAppError(service.remove(asReader(), { propertyId: property.def.id }), "FORBIDDEN");

    await expectAppError(service.remove(asOwner(), { propertyId: seeded.titleId }), "VALIDATION_FAILED", "TITLE_TYPE_IMMUTABLE");
    await expectAppError(
      service.create(asOwner(), { collectionId: seeded.collection as CollectionId, name: "T2", type: "title" }),
      "VALIDATION_FAILED",
      "TITLE_TYPE_IMMUTABLE",
    );
  });

  it("rejects create, update, and remove on a trashed database with PAGE_TRASHED", async () => {
    const seeded = await seedDb();
    const { property } = await service.create(asOwner(), {
      collectionId: seeded.collection,
      name: "ToTrash",
      type: "text",
    });

    await db.orm.update(pages).set({ trashedAt: new Date("2026-01-01T00:00:00Z") }).where(eq(pages.id, seeded.collection));

    await expectAppError(
      service.create(asOwner(), { collectionId: seeded.collection, name: "NewProp", type: "text" }),
      "PAGE_TRASHED",
    );
    await expectAppError(
      service.update(asOwner(), { propertyId: property.def.id, name: "Renamed", type: "text", config: {}, ifMatch: property.version }),
      "PAGE_TRASHED",
    );
    await expectAppError(
      service.remove(asOwner(), { propertyId: property.def.id }),
      "PAGE_TRASHED",
    );
  });
});
