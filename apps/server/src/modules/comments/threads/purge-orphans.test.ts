import { MentionId, type CommentBody } from "@tn/core/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { seedPage } from "../../../../test/harness/content.ts";
import { runInTx } from "../../../db/tx.ts";
import { newId } from "../../../ids.ts";
import { userCtx } from "../../workspaces/test-helpers.ts";
import { insertMentions, tombstone } from "../mentions/repo.ts";
import { commentsPurgeOrphansJob } from "./purge-orphans.ts";
import { createTestComments, seedCommentsWorld } from "./test-helpers.ts";

const db = getTestDb();
const t = createTestComments(db);

let world: Awaited<ReturnType<typeof seedCommentsWorld>>;

beforeAll(async () => {
  world = await seedCommentsWorld(db);
});

afterAll(async () => {
  await closeTestDb();
});

const body: CommentBody = { v: 1, spans: [{ type: "text", text: "Orphan check" }] };

describe("commentsPurgeOrphansJob", () => {
  it("removes threads of hard-deleted pages while keeping live pages, and purges >24h tombstones", async () => {
    const livePage = await seedPage(db.orm, { workspaceId: world.workspaceId, teamId: world.teamId, createdBy: world.ownerId });
    const deadPage = await seedPage(db.orm, { workspaceId: world.workspaceId, teamId: world.teamId, createdBy: world.ownerId });

    const ctx1 = userCtx({ userId: world.ownerId, workspaceId: world.workspaceId, clientMutationId: newId() });
    const ctx2 = userCtx({ userId: world.ownerId, workspaceId: world.workspaceId, clientMutationId: newId() });
    const { thread: liveThread } = await t.service.createThread(ctx1, { pageId: livePage, body });
    const { thread: deadThread } = await t.service.createThread(ctx2, { pageId: deadPage, body });

    // Hard-delete deadPage directly in DB
    await db.pool.query(`DELETE FROM pages WHERE id = $1`, [deadPage]);

    // Insert 25h-old and 1h-old body-mention tombstones on livePage
    const oldTombId = MentionId.parse(newId());
    const freshTombId = MentionId.parse(newId());
    const oldAt = new Date(FIXED_NOW.getTime() - 25 * 60 * 60 * 1000);
    const freshAt = new Date(FIXED_NOW.getTime() - 1 * 60 * 60 * 1000);

    await runInTx(db.pool, async (tx) => {
      await insertMentions(tx, [
        {
          id: oldTombId,
          workspaceId: world.workspaceId,
          pageId: livePage,
          userId: world.ownerId,
          createdBy: world.ownerId,
          sourceKey: "body:old-b",
          commentId: null,
          createdAt: oldAt,
        },
        {
          id: freshTombId,
          workspaceId: world.workspaceId,
          pageId: livePage,
          userId: world.memberId,
          createdBy: world.ownerId,
          sourceKey: "body:fresh-b",
          commentId: null,
          createdAt: freshAt,
        },
      ]);
      await tombstone(tx, [oldTombId], oldAt);
      await tombstone(tx, [freshTombId], freshAt);
    });

    const job = commentsPurgeOrphansJob({
      pool: db.pool,
      orm: db.orm,
      pages: t.pages,
      now: () => FIXED_NOW,
    });
    await job();

    const liveRows = (await db.pool.query(`SELECT id FROM comment_threads WHERE id = $1`, [liveThread.id])).rows;
    const deadRows = (await db.pool.query(`SELECT id FROM comment_threads WHERE id = $1`, [deadThread.id])).rows;
    expect(liveRows).toHaveLength(1);
    expect(deadRows).toHaveLength(0);

    const oldMention = (await db.pool.query(`SELECT id FROM mentions WHERE id = $1`, [oldTombId])).rows;
    const freshMention = (await db.pool.query(`SELECT id FROM mentions WHERE id = $1`, [freshTombId])).rows;
    expect(oldMention).toHaveLength(0);
    expect(freshMention).toHaveLength(1);
  });
});

describe("body mentions of hard-deleted pages without threads", () => {
  it("deletes their mention rows and keeps those of live pages", async () => {
    const livePage = await seedPage(db.orm, { workspaceId: world.workspaceId, teamId: world.teamId, createdBy: world.ownerId });
    const deadPage = await seedPage(db.orm, { workspaceId: world.workspaceId, teamId: world.teamId, createdBy: world.ownerId });
    const liveId = MentionId.parse(newId());
    const deadId = MentionId.parse(newId());
    const row = (id: MentionId, pageId: typeof livePage) => ({
      id,
      workspaceId: world.workspaceId,
      pageId,
      userId: world.memberId,
      createdBy: world.ownerId,
      sourceKey: "body:b1",
      commentId: null,
      createdAt: FIXED_NOW,
    });
    await runInTx(db.pool, (tx) => insertMentions(tx, [row(liveId, livePage), row(deadId, deadPage)]));
    await db.pool.query(`DELETE FROM pages WHERE id = $1`, [deadPage]);

    await commentsPurgeOrphansJob({ pool: db.pool, orm: db.orm, pages: t.pages, now: () => FIXED_NOW })();

    expect((await db.pool.query(`SELECT id FROM mentions WHERE id = $1`, [deadId])).rows).toHaveLength(0);
    expect((await db.pool.query(`SELECT id FROM mentions WHERE id = $1`, [liveId])).rows).toHaveLength(1);
  });
});

