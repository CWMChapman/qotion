import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { UserId, WorkspaceId } from "@tn/core/contracts";
import { FIXED_NOW } from "../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../test/harness/db.ts";
import { getActivityById, recentActorIds } from "./activity-actors.ts";
import { nextSeq } from "./counters.ts";
import { runInTx } from "./tx.ts";

const DAY_MS = 86_400_000;

async function seedWorkspace(): Promise<{ workspaceId: WorkspaceId; userId: UserId }> {
  const userId = UserId.parse(randomUUID());
  const workspaceId = WorkspaceId.parse(randomUUID());
  const pool = getTestDb().pool;
  await pool.query(`INSERT INTO "user" (id, name, email, email_verified) VALUES ($1, 'U', $2, true)`, [
    userId,
    `${userId}@test.local`,
  ]);
  await pool.query(`INSERT INTO workspaces (id, slug, name, kind, created_by) VALUES ($1, $2, 'WS', 'shared', $3)`, [
    workspaceId,
    `ws-${workspaceId}`,
    userId,
  ]);
  return { workspaceId, userId };
}

interface RowOpts {
  workspaceId: WorkspaceId;
  actorId: string;
  actorKind?: "user" | "agent" | "system";
  targetId: string;
  at: Date;
  diff?: unknown;
  event?: unknown;
}

async function insertRow(o: RowOpts): Promise<string> {
  const id = randomUUID();
  await runInTx(getTestDb().pool, async (tx) => {
    const seq = await nextSeq(tx, o.workspaceId);
    await tx.client.query(
      `INSERT INTO activity (id, seq, workspace_id, actor_id, actor_kind, client_mutation_id, verb, target_type, target_id, diff, event, request_id, at)
       VALUES ($1, $2, $3, $4, $5, $6, 'row.update', 'page', $7, $8, $9, 'req-1', $10)`,
      [
        id,
        seq,
        o.workspaceId,
        o.actorId,
        o.actorKind ?? "user",
        randomUUID(),
        o.targetId,
        o.diff === undefined ? null : JSON.stringify(o.diff),
        o.event === undefined ? null : JSON.stringify(o.event),
        o.at,
      ],
    );
  });
  return id;
}

describe("activity-actors", () => {
  afterAll(async () => {
    await closeTestDb();
  });

  it("recentActorIds returns distinct user/agent actors within the window, scoped to the workspace and target", async () => {
    const a = await seedWorkspace();
    const b = await seedWorkspace();
    const extra = await seedWorkspace();
    const target = randomUUID();
    const since = new Date(FIXED_NOW.getTime() - 30 * DAY_MS);
    const base = { workspaceId: a.workspaceId, targetId: target };
    await insertRow({ ...base, actorId: a.userId, at: FIXED_NOW });
    await insertRow({ ...base, actorId: a.userId, at: new Date(FIXED_NOW.getTime() - DAY_MS) });
    await insertRow({ ...base, actorId: extra.userId, actorKind: "agent", at: FIXED_NOW });
    await insertRow({ ...base, actorId: "system", actorKind: "system", at: FIXED_NOW });
    // Older than the window, so its actor is excluded.
    const old = await seedWorkspace();
    await insertRow({ ...base, actorId: old.userId, at: new Date(since.getTime() - DAY_MS) });
    // Another target, and another workspace with the same target id.
    await insertRow({ workspaceId: a.workspaceId, targetId: randomUUID(), actorId: old.userId, at: FIXED_NOW });
    await insertRow({ workspaceId: b.workspaceId, targetId: target, actorId: b.userId, at: FIXED_NOW });

    const ids = await recentActorIds(getTestDb(), { workspaceId: a.workspaceId, targetId: target, since });
    expect([...ids].sort()).toEqual([a.userId, extra.userId].sort());
  });

  it("getActivityById returns diff and event, and null across workspaces", async () => {
    const a = await seedWorkspace();
    const b = await seedWorkspace();
    const diff = { v: 1, changed: ["p1"] };
    const event = { v: 1, event: "row.updated", changedIds: ["p1"] };
    const id = await insertRow({ workspaceId: a.workspaceId, actorId: a.userId, targetId: randomUUID(), at: FIXED_NOW, diff, event });

    const found = await getActivityById(getTestDb(), { workspaceId: a.workspaceId, activityId: id });
    expect(found).toMatchObject({ id, verb: "row.update", actorId: a.userId, actorKind: "user", teamId: null, diff, event });
    expect(await getActivityById(getTestDb(), { workspaceId: b.workspaceId, activityId: id })).toBeNull();
  });
});
