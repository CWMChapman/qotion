import { PropertyId, RowId } from "@tn/core/contracts";
import { and, eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { seedCollection, seedRows } from "../../../../test/harness/seed-database.ts";
import { scoped } from "../../../db/scoped.ts";
import { runInTx } from "../../../db/tx.ts";
import { newId } from "../../../ids.ts";
import { workspaceMembers } from "../../workspaces/tables.ts";
import { seedMember, seedWorkspace, userCtx } from "../../workspaces/test-helpers.ts";
import { createTestRows } from "./test-helpers.ts";

const db = getTestDb();

afterAll(async () => {
  await closeTestDb();
});

async function seed() {
  const w = await seedWorkspace(db);
  const propertyId = PropertyId.parse(newId());
  const member = (await seedMember(db, { workspaceId: w.workspaceId })).userId;
  const outsider = (await seedWorkspace(db)).userId;
  const { collectionId, rowId } = await runInTx(db.pool, async (tx) => {
    const s = scoped(tx, w.workspaceId);
    const { collection } = await seedCollection(s, { teamId: w.teamId, createdBy: w.userId, properties: [{ id: propertyId, name: "Who", type: "person", config: {} }] });
    const [first] = await seedRows(s, collection, 1);
    return { collectionId: collection, rowId: RowId.parse(first) };
  });
  const ctx = (clientMutationId: string = newId()) => userCtx({ workspaceId: w.workspaceId, userId: w.userId, clientMutationId });
  const leave = () => db.orm.delete(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, w.workspaceId), eq(workspaceMembers.userId, member)));
  const rows = createTestRows(db);
  const set = (ids: string[], clientMutationId?: string) => rows.service.patch(ctx(clientMutationId), { rowId, props: { [propertyId]: ids } });
  const assigned = () => rows.jobs.filter((j) => j.name === "notify-assigned").map((j) => j.payload);
  return { w, propertyId, member, outsider, collectionId, rowId, ctx, leave, rows, set, assigned };
}

describe("person property values", () => {
  it("refuses a non-member and keeps a former member the row already holds", async () => {
    const s = await seed();
    await expect(s.set([s.outsider])).rejects.toMatchObject({ code: "VALIDATION_FAILED", details: { reason: "INVALID_VALUE" } });
    await s.set([s.member]);
    await s.leave();
    await expect(s.set([s.member, s.w.userId])).resolves.toBeDefined();
    await s.set([]);
    await expect(s.set([s.member])).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  });

  it("queues one notice per write for the people newly added, never for the writer", async () => {
    const s = await seed();
    await s.set([s.w.userId]);
    expect(s.assigned()).toEqual([]);
    await s.set([s.w.userId, s.member], "assign-1");
    await s.set([s.w.userId, s.member], "assign-1");
    await s.set([s.member, s.w.userId]);
    expect(s.assigned()).toEqual([
      { v: 1, workspaceId: s.w.workspaceId, rowId: s.rowId, propertyId: s.propertyId, userIds: [s.member], actorId: s.w.userId, mutationKey: "assign-1" },
    ]);
  });

  it("notifies on create, and not on an importer's write", async () => {
    const s = await seed();
    const props = { [s.propertyId]: [s.member] };
    await s.rows.service.create(s.ctx(), { collectionId: s.collectionId, props });
    expect(s.assigned()).toHaveLength(1);
    const past = new Date("2020-01-01T00:00:00Z");
    await s.rows.service.create(s.ctx(), { collectionId: s.collectionId, props, importTimes: { createdAt: past, updatedAt: past } });
    await s.rows.service.create(s.ctx(), { collectionId: s.collectionId, props, silent: true });
    await s.rows.service.patch(s.ctx(), { rowId: s.rowId, props, importUpdatedAt: past });
    expect(s.assigned()).toHaveLength(1);
  });
});
