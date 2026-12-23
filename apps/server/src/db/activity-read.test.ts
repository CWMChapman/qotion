import { randomUUID } from "node:crypto";
import type { PageId, UserId, WorkspaceId } from "@tn/core/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeTestDb, getTestDb } from "../../test/harness/db.ts";
import { seedWorkspace } from "../modules/workspaces/test-helpers.ts";
import { listActivityForTarget } from "./activity-read.ts";
import type { Db } from "./client.ts";
import { activity } from "./tables.ts";

const db = getTestDb();

afterAll(async () => {
  await closeTestDb();
});

type Seed = {
  workspaceId: WorkspaceId;
  userId: UserId;
};

type Entry = {
  seq: number;
  verb: string;
  targetType: "page" | "row" | "team";
  targetId: string;
  actorId?: string;
  actorKind?: "user" | "agent" | "system";
  actorClientId?: string | null;
};

async function seedActivity(database: Db, workspaceId: WorkspaceId, entries: Entry[]): Promise<void> {
  for (const entry of entries) {
    await database.orm.insert(activity).values({
      id: randomUUID(),
      seq: entry.seq,
      workspaceId,
      actorId: entry.actorId ?? "system",
      actorKind: entry.actorKind ?? "system",
      actorClientId: entry.actorClientId ?? null,
      clientMutationId: randomUUID(),
      verb: entry.verb,
      targetType: entry.targetType,
      targetId: entry.targetId,
      requestId: randomUUID(),
    });
  }
}

async function seedTwoWorkspaces(): Promise<{ mine: Seed; other: Seed }> {
  const mine = await seedWorkspace(db);
  const other = await seedWorkspace(db);
  return {
    mine: { workspaceId: mine.workspaceId, userId: mine.userId },
    other: { workspaceId: other.workspaceId, userId: other.userId },
  };
}

describe("listActivityForTarget", () => {
  let seeds: { mine: Seed; other: Seed };
  const pageA = randomUUID() as PageId;
  const pageB = randomUUID() as PageId;

  beforeAll(async () => {
    seeds = await seedTwoWorkspaces();
    await seedActivity(db, seeds.mine.workspaceId, [
      { seq: 1, verb: "page.created", targetType: "page", targetId: pageA },
      { seq: 2, verb: "page.updated", targetType: "page", targetId: pageB },
      { seq: 3, verb: "row.create", targetType: "row", targetId: pageA, actorKind: "user", actorId: seeds.mine.userId },
      { seq: 4, verb: "page.updated", targetType: "page", targetId: pageA, actorKind: "agent", actorId: seeds.mine.userId, actorClientId: "pat:abc" },
      { seq: 5, verb: "team.updated", targetType: "team", targetId: pageA },
    ]);
    await seedActivity(db, seeds.other.workspaceId, [
      { seq: 1, verb: "page.created", targetType: "page", targetId: pageA },
    ]);
  });

  it.each([
    ["page and row entries of one target, newest first; the team entry is excluded", ["page", "row"], [4, 3, 1]],
    ["only row entries when asked", ["row"], [3]],
    ["only team entries when asked", ["team"], [5]],
  ] as const)("%s", async (_name, targetTypes, seqs) => {
    const rows = await listActivityForTarget(db, {
      workspaceId: seeds.mine.workspaceId,
      targetId: pageA,
      targetTypes,
      limit: 10,
    });
    expect(rows.map((row) => row.seq)).toEqual(seqs);
  });

  it("returns the actor fields as stored, including the agent client id", async () => {
    const rows = await listActivityForTarget(db, {
      workspaceId: seeds.mine.workspaceId,
      targetTypes: ["page", "row"],
      targetId: pageA,
      limit: 10,
    });
    expect(rows[0]).toMatchObject({ seq: 4, actorKind: "agent", actorId: seeds.mine.userId, actorClientId: "pat:abc" });
    expect(rows[2]).toMatchObject({ seq: 1, actorKind: "system", actorId: "system", actorClientId: null });
  });

  it("pages with `before` (exclusive) and `limit`", async () => {
    const first = await listActivityForTarget(db, {
      workspaceId: seeds.mine.workspaceId,
      targetTypes: ["page", "row"],
      targetId: pageA,
      limit: 2,
    });
    expect(first.map((row) => row.seq)).toEqual([4, 3]);
    const next = await listActivityForTarget(db, {
      workspaceId: seeds.mine.workspaceId,
      targetTypes: ["page", "row"],
      targetId: pageA,
      before: 3,
      limit: 2,
    });
    expect(next.map((row) => row.seq)).toEqual([1]);
  });

  it("never returns another workspace's entries for the same target id", async () => {
    const rows = await listActivityForTarget(db, {
      workspaceId: seeds.other.workspaceId,
      targetTypes: ["page", "row"],
      targetId: pageB,
      limit: 10,
    });
    expect(rows).toEqual([]);
  });
});
