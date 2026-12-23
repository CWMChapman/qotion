import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { PageId, TeamId, UserId, WorkspaceId, storedPageCreated, storedPageMoved } from "@tn/core/contracts";
import { FIXED_NOW } from "../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../test/harness/db.ts";
import { installEpoch, maxSeq, readActivityBySeq, readActivitySince, readSeqAt } from "./activity-replay.ts";
import { nextSeq } from "./counters.ts";
import { runInTx } from "./tx.ts";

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

async function insertRow(opts: {
  workspaceId: WorkspaceId;
  userId: UserId;
  teamId: TeamId | null;
  fromTeamId?: TeamId | null;
  event: Record<string, unknown> | null;
}): Promise<number> {
  const db = getTestDb();
  return runInTx(db.pool, async (tx) => {
    const seq = await nextSeq(tx, opts.workspaceId);
    await tx.client.query(
      `INSERT INTO activity (id, seq, workspace_id, team_id, from_team_id, actor_id, actor_kind, client_mutation_id, verb, target_type, target_id, event, request_id, at)
       VALUES ($1, $2, $3, $4, $5, $6, 'user', $7, 'page.created', 'page', $8, $9, 'req-1', $10)`,
      [
        randomUUID(),
        seq,
        opts.workspaceId,
        opts.teamId,
        opts.fromTeamId ?? null,
        opts.userId,
        randomUUID(),
        randomUUID(),
        opts.event === null ? null : JSON.stringify(opts.event),
        FIXED_NOW,
      ],
    );
    return seq;
  });
}

describe("activity-replay", () => {
  afterAll(async () => {
    await closeTestDb();
  });

  it("installEpoch returns the singleton epoch", async () => {
    const epoch = await installEpoch(getTestDb());
    expect(epoch.length).toBeGreaterThan(0);
  });

  it("maxSeq returns 0 for an empty workspace and tracks committed seqs", async () => {
    const db = getTestDb();
    const { workspaceId, userId } = await seedWorkspace();
    expect(await maxSeq(db, workspaceId)).toBe(0);

    const teamId = TeamId.parse(randomUUID());
    const pageId = PageId.parse(randomUUID());
    const seq = await insertRow({
      workspaceId,
      userId,
      teamId,
      event: storedPageCreated(teamId, {
        pageId,
        parentType: "team",
        parentPageId: null,
        title: "Hello",
        position: "a0",
        version: 1,
      }),
    });
    expect(seq).toBe(1);
    expect(await maxSeq(db, workspaceId)).toBe(1);
  });

  it("readActivitySince filters by workspace, seq, non-null event, and teamIds/fromTeamId/null teamId", async () => {
    const db = getTestDb();
    const { workspaceId, userId } = await seedWorkspace();
    const otherWs = await seedWorkspace();
    const teamA = TeamId.parse(randomUUID());
    const teamB = TeamId.parse(randomUUID());
    const pageId = PageId.parse(randomUUID());

    // seq 1: teamA
    const s1 = await insertRow({
      workspaceId,
      userId,
      teamId: teamA,
      event: storedPageCreated(teamA, {
        pageId,
        parentType: "team",
        parentPageId: null,
        title: "In A",
        position: "a0",
        version: 1,
      }),
    });
    // seq 2: teamB (not visible)
    await insertRow({
      workspaceId,
      userId,
      teamId: teamB,
      event: storedPageCreated(teamB, {
        pageId,
        parentType: "team",
        parentPageId: null,
        title: "In B",
        position: "a0",
        version: 1,
      }),
    });
    // seq 3: null event (skipped)
    await insertRow({ workspaceId, userId, teamId: teamA, event: null });
    // seq 4: moved from teamA to teamB (fromTeamId matches teamA)
    const s4 = await insertRow({
      workspaceId,
      userId,
      teamId: teamB,
      fromTeamId: teamA,
      event: storedPageMoved(teamB, {
        pageId,
        fromTeamId: teamA,
        parentType: "team",
        parentPageId: null,
        position: "a1",
        version: 2,
        movedIds: [pageId],
      }),
    });
    // seq 5: null teamId (returned by SQL, dropped by projectEvent)
    const s5 = await insertRow({
      workspaceId,
      userId,
      teamId: null,
      event: { v: 1, event: "page.updated", pageId, version: 3, changed: { title: "X" } },
    });
    // other workspace (isolated)
    await insertRow({
      workspaceId: otherWs.workspaceId,
      userId: otherWs.userId,
      teamId: teamA,
      event: storedPageCreated(teamA, {
        pageId,
        parentType: "team",
        parentPageId: null,
        title: "Other WS",
        position: "a0",
        version: 1,
      }),
    });

    const rows = await readActivitySince(db, { workspaceId, since: 0, teamIds: [teamA], limit: 100 });
    expect(rows.map((r) => r.seq)).toEqual([s1, s4, s5]);

    const after1 = await readActivitySince(db, { workspaceId, since: s1, teamIds: [teamA], limit: 1 });
    expect(after1.map((r) => r.seq)).toEqual([s4]);

    const emptyTeams = await readActivitySince(db, { workspaceId, since: 0, teamIds: [], limit: 100 });
    expect(emptyTeams.map((r) => r.seq)).toEqual([s5]);
  });

  it("readActivityBySeq and readSeqAt return matching rows or null", async () => {
    const db = getTestDb();
    const { workspaceId, userId } = await seedWorkspace();
    const teamA = TeamId.parse(randomUUID());
    const pageId = PageId.parse(randomUUID());

    const s1 = await insertRow({ workspaceId, userId, teamId: teamA, event: null });
    const s2 = await insertRow({
      workspaceId,
      userId,
      teamId: teamA,
      event: storedPageCreated(teamA, {
        pageId,
        parentType: "team",
        parentPageId: null,
        title: "T",
        position: "a0",
        version: 1,
      }),
    });

    expect(await readActivityBySeq(db, workspaceId, s1)).toBeNull();
    expect(await readActivityBySeq(db, workspaceId, 999)).toBeNull();
    const row = await readActivityBySeq(db, workspaceId, s2);
    expect(row?.seq).toBe(s2);
    expect(await readSeqAt(db, workspaceId, s1)).toEqual(FIXED_NOW);
    expect(await readSeqAt(db, workspaceId, 999)).toBeNull();
  });
});
