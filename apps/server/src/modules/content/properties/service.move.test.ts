import type { CollectionId, PropertyId } from "@tn/core/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { seedCollection } from "../../../../test/harness/seed-database.ts";
import type { ServiceCtx } from "../../../db/ctx.ts";
import { scopedRead } from "../../../db/scoped.ts";
import { AppError } from "../../../errors.ts";
import { newId } from "../../../ids.ts";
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

const asOwner = (clientMutationId?: string) =>
  userCtx({ userId: world.ownerId, workspaceId: world.workspaceId, ...(clientMutationId === undefined ? {} : { clientMutationId }) });

const asReader = (): ServiceCtx => ({
  actor: { kind: "agent", userId: world.memberId, clientId: "reader-client", scope: "read" },
  accountIndex: null,
  sessionId: null,
  workspaceId: world.workspaceId,
  requestId: "req-reader",
  clientMutationId: newId(),
  now: new Date(),
});

async function expectAppError(p: Promise<unknown>, code: string): Promise<void> {
  const err = await p.then(() => null, (e: unknown) => e);
  expect(err).toBeInstanceOf(AppError);
  expect((err as AppError).code).toBe(code);
}

/** A database with text properties "A", "B", "C" added after its title; returns their ids in that order. */
async function seedThree(): Promise<{ collectionId: CollectionId; ids: PropertyId[] }> {
  const seeded = await seedCollection(scopedRead(db.orm, world.workspaceId), { teamId: world.teamId, createdBy: world.ownerId, title: "Move DB" });
  const ids: PropertyId[] = [];
  for (const name of ["A", "B", "C"]) {
    const { property } = await service.create(asOwner(), { collectionId: seeded.collection, name, type: "text" });
    ids.push(property.def.id);
  }
  return { collectionId: seeded.collection, ids };
}

async function order(collectionId: CollectionId): Promise<string[]> {
  const res = await db.pool.query(`SELECT def->>'name' AS name FROM collection_properties WHERE collection_id = $1 AND deleted_at IS NULL ORDER BY position, id`, [collectionId]);
  return res.rows.map((r: { name: string }) => r.name).filter((n) => n !== "Name" && n !== "Title");
}

describe("properties service: move", () => {
  it("moves to the front, after a sibling and to the end", async () => {
    const { collectionId, ids } = await seedThree();
    const [a, b, c] = ids as [PropertyId, PropertyId, PropertyId];
    await service.move(asOwner(), { propertyId: c, afterPropertyId: null });
    const first = await db.pool.query(`SELECT def->>'name' AS name FROM collection_properties WHERE collection_id = $1 ORDER BY position, id LIMIT 1`, [collectionId]);
    expect(first.rows[0].name).toBe("C");
    await service.move(asOwner(), { propertyId: c, afterPropertyId: a });
    expect(await order(collectionId)).toEqual(["A", "C", "B"]);
    await service.move(asOwner(), { propertyId: a, afterPropertyId: b });
    expect(await order(collectionId)).toEqual(["C", "B", "A"]);
  });

  it("bumps the property and collection versions, and a pending If-Match write goes stale", async () => {
    const { collectionId, ids } = await seedThree();
    const [a, b] = ids as [PropertyId, PropertyId];
    const before = await db.pool.query(`SELECT version FROM collections WHERE id = $1`, [collectionId]);
    const { property: created } = await service.update(asOwner(), { propertyId: a, name: "A", type: "text", config: {}, ifMatch: 1 });
    const moved = await service.move(asOwner(), { propertyId: a, afterPropertyId: b });
    expect(moved.property.version).toBe(created.version + 1);
    const after = await db.pool.query(`SELECT version FROM collections WHERE id = $1`, [collectionId]);
    expect(after.rows[0].version).toBeGreaterThan(before.rows[0].version);
    await expectAppError(service.update(asOwner(), { propertyId: a, name: "A2", type: "text", config: {}, ifMatch: created.version }), "STALE_VERSION");
  });

  it("a move into the slot the property already holds changes nothing", async () => {
    const { collectionId, ids } = await seedThree();
    const [a, b] = ids as [PropertyId, PropertyId, PropertyId];
    const before = await service.update(asOwner(), { propertyId: b, name: "B", type: "text", config: {}, ifMatch: 1 });
    const colBefore = await db.pool.query(`SELECT version FROM collections WHERE id = $1`, [collectionId]);
    const sent = t.messages.length;
    const same = await service.move(asOwner(), { propertyId: b, afterPropertyId: a });
    expect(same.property.version).toBe(before.property.version);
    const colAfter = await db.pool.query(`SELECT version FROM collections WHERE id = $1`, [collectionId]);
    expect(colAfter.rows[0].version).toBe(colBefore.rows[0].version);
    const logged = await db.pool.query(`SELECT 1 FROM activity WHERE target_id = $1 AND verb = 'property.move'`, [b]);
    expect(logged.rowCount).toBe(0);
    expect(t.messages.slice(sent)).toHaveLength(0);
    expect(await order(collectionId)).toEqual(["A", "B", "C"]);
  });

  it("rejects itself and a property of another database", async () => {
    const one = await seedThree();
    const two = await seedThree();
    const [a] = one.ids as [PropertyId];
    await expectAppError(service.move(asOwner(), { propertyId: a, afterPropertyId: a }), "VALIDATION_FAILED");
    await expectAppError(service.move(asOwner(), { propertyId: a, afterPropertyId: two.ids[0] ?? a }), "VALIDATION_FAILED");
  });

  it("denies a reader and a foreign workspace", async () => {
    const { ids } = await seedThree();
    const [a] = ids as [PropertyId];
    await expectAppError(service.move(asReader(), { propertyId: a, afterPropertyId: null }), "FORBIDDEN");
    const foreign = await seedWorkspace(db);
    const ctx = userCtx({ userId: foreign.userId, workspaceId: foreign.workspaceId });
    await expectAppError(service.move(ctx, { propertyId: a, afterPropertyId: null }), "NOT_FOUND");
  });

  it("logs a property.move activity, publishes property.updated after commit, and replays idempotently", async () => {
    const { ids } = await seedThree();
    const [a, b] = ids as [PropertyId, PropertyId];
    const mutationId = newId();
    const sent = t.messages.length;
    const first = await service.move(asOwner(mutationId), { propertyId: a, afterPropertyId: b });
    const activity = await db.pool.query(`SELECT event FROM activity WHERE target_id = $1 AND verb = 'property.move'`, [a]);
    expect(activity.rowCount).toBe(1);
    expect(activity.rows[0].event).toMatchObject({ event: "property.updated", propertyId: a });
    expect(t.messages.slice(sent)).toHaveLength(1);
    const replay = await service.move(asOwner(mutationId), { propertyId: a, afterPropertyId: b });
    expect(replay.property).toEqual(first.property);
    const again = await db.pool.query(`SELECT 1 FROM activity WHERE target_id = $1 AND verb = 'property.move'`, [a]);
    expect(again.rowCount).toBe(1);
  });
});
