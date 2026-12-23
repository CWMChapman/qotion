import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PageId, SweepOrphanInlineV1 } from "@tn/core/contracts";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { runQueuedJobs } from "../../../../test/harness/jobs.ts";
import { seedCollection, seedLinkedView } from "../../../../test/harness/seed-database.ts";
import { systemCtx } from "../../../db/ctx.ts";
import { scoped, scopedRead } from "../../../db/scoped.ts";
import { runInTx } from "../../../db/tx.ts";
import { newId } from "../../../ids.ts";
import { loadEnv } from "../../../env.ts";
import { pages } from "../pages/tables.ts";
import { seedPagesWorld } from "../pages/test-helpers.ts";
import { collections } from "../schema/tables.ts";
import { eq, inArray } from "drizzle-orm";
import { deriveEmbedsHandler } from "./derive.ts";
import { insertEmbed, setSweptFromTrashedPage } from "./repo.ts";
import { sweepOrphanInlineHandler } from "./sweep.ts";
import { createEmbedsTestEnv } from "./test-helpers.ts";

const db = getTestDb();
let currentNow = FIXED_NOW;
const env = createEmbedsTestEnv(db, { now: () => currentNow, graceSeconds: 0 });
let world: Awaited<ReturnType<typeof seedPagesWorld>>;

beforeAll(async () => {
  world = await seedPagesWorld(db);
  await env.start();
});

afterAll(async () => {
  await env.stop();
  await closeTestDb();
});

async function pageRow(pageId: PageId) {
  const [row] = await db.orm.select().from(pages).where(eq(pages.id, pageId));
  return row ?? null;
}

describe("embeds/derive + sweep", () => {
  it("adds owned embed, sweeps removed linked view, and sweeps + auto-restores inline DB", async () => {
    currentNow = FIXED_NOW;
    const hostId = await env.seedHostPage(db.orm, {
      workspaceId: world.workspaceId,
      teamId: world.teamId,
      createdBy: world.ownerId,
      title: "Host",
    });

    const sr = scopedRead(db.orm, world.workspaceId);
    const inlineDb = await seedCollection(sr, {
      teamId: world.teamId,
      parentPageId: hostId,
      inline: true,
      createdBy: world.ownerId,
    });
    const fullDb = await seedCollection(sr, { teamId: world.teamId, createdBy: world.ownerId });
    const linkedViewId = await seedLinkedView(sr, {
      collectionId: fullDb.collection,
      hostPageId: hostId,
      createdBy: world.ownerId,
    });

    await env.setBlocksAndDerive(world.workspaceId, hostId, [
      { collectionId: inlineDb.collection, viewId: inlineDb.viewId },
      { collectionId: fullDb.collection, viewId: linkedViewId },
    ]);

    const embeds = await env.getEmbeds(world.workspaceId, hostId);
    expect(embeds).toHaveLength(2);
    expect(embeds.every((e) => e.kind === "owned")).toBe(true);

    // Remove linked pointer -> sweep deletes the linked view
    await env.setBlocksAndDerive(world.workspaceId, hostId, [
      { collectionId: inlineDb.collection, viewId: inlineDb.viewId },
    ]);
    await env.runSweeps();
    expect(await env.getViewRow(world.workspaceId, linkedViewId)).toBeNull();

    // Remove inline pointer -> sweep trashes DB page with swept_at = trashed_at
    await env.setBlocksAndDerive(world.workspaceId, hostId, []);
    await env.runSweeps();
    const trashedPage = await pageRow(PageId.parse(inlineDb.collection));
    const trashedCol = await env.getCollectionRow(world.workspaceId, inlineDb.collection);
    expect(trashedPage?.trashedAt).toEqual(FIXED_NOW);
    expect(trashedCol?.sweptAt).toEqual(trashedPage?.trashedAt);

    // Re-add inline pointer -> auto-restored, orphaned_at & swept_at null
    await env.setBlocksAndDerive(world.workspaceId, hostId, [
      { collectionId: inlineDb.collection, viewId: inlineDb.viewId },
    ]);
    const restoredPage = await pageRow(PageId.parse(inlineDb.collection));
    const restoredCol = await env.getCollectionRow(world.workspaceId, inlineDb.collection);
    expect(restoredPage?.trashedAt).toBeNull();
    expect(restoredCol?.orphanedAt).toBeNull();
    expect(restoredCol?.sweptAt).toBeNull();
  });

  it("race: block deleted before its embed was derived still orphans + trashes the inline DB; a present block keeps it", async () => {
    currentNow = FIXED_NOW;
    const hostId = await env.seedHostPage(db.orm, {
      workspaceId: world.workspaceId,
      teamId: world.teamId,
      createdBy: world.ownerId,
    });
    const sr = scopedRead(db.orm, world.workspaceId);
    const gone = await seedCollection(sr, { teamId: world.teamId, parentPageId: hostId, inline: true, createdBy: world.ownerId });
    const kept = await seedCollection(sr, { teamId: world.teamId, parentPageId: hostId, inline: true, createdBy: world.ownerId });
    const createdAt = new Date(FIXED_NOW.getTime() - 7000);
    // created via the API: orphaned_at = creation time, no page_embeds row yet (derive has not run)
    await db.orm.update(collections).set({ orphanedAt: createdAt }).where(inArray(collections.id, [gone.collection, kept.collection]));
    expect(await env.getEmbeds(world.workspaceId, hostId)).toHaveLength(0);

    // first derive runs only now, against a doc where `gone` is already deleted and `kept` still present
    await env.setBlocksAndDerive(world.workspaceId, hostId, [{ collectionId: kept.collection, viewId: kept.viewId }]);
    await env.runSweeps();

    const gonePage = await pageRow(PageId.parse(gone.collection));
    expect(gonePage?.trashedAt).toEqual(FIXED_NOW);
    expect((await env.getCollectionRow(world.workspaceId, gone.collection))?.sweptAt).toEqual(FIXED_NOW);
    const keptPage = await pageRow(PageId.parse(kept.collection));
    expect(keptPage?.trashedAt).toBeNull();
    expect((await env.getCollectionRow(world.workspaceId, kept.collection))?.orphanedAt).toBeNull();
  });

  it("a removed inline DB is trashed after a short delay; a removed linked view waits the whole grace period", async () => {
    currentNow = FIXED_NOW;
    const hostId = await env.seedHostPage(db.orm, { workspaceId: world.workspaceId, teamId: world.teamId, createdBy: world.ownerId });
    const sr = scopedRead(db.orm, world.workspaceId);
    const inlineDb = await seedCollection(sr, { teamId: world.teamId, parentPageId: hostId, inline: true, createdBy: world.ownerId });
    const fullDb = await seedCollection(sr, { teamId: world.teamId, createdBy: world.ownerId });
    const linkedViewId = await seedLinkedView(sr, { collectionId: fullDb.collection, hostPageId: hostId, createdBy: world.ownerId });
    await env.setBlocksAndDerive(world.workspaceId, hostId, [
      { collectionId: inlineDb.collection, viewId: inlineDb.viewId },
      { collectionId: fullDb.collection, viewId: linkedViewId },
    ]);
    // Both blocks removed; derived with a one-minute grace period.
    await db.pool.query("DELETE FROM blocks WHERE page_id = $1", [hostId]);
    const queued: Array<{ payload: unknown; startAfter: Date | undefined }> = [];
    const derive = deriveEmbedsHandler({
      pool: db.pool,
      jobs: { enqueue: async (...[, , payload, opts]) => void queued.push({ payload, startAfter: opts?.startAfter }) },
      pages: env.service,
      now: () => FIXED_NOW,
      newId,
      graceSeconds: 60,
      trashDelaySeconds: 2,
    });
    await derive({ v: 1, workspaceId: world.workspaceId, pageId: hostId }, { jobId: "j1" });
    const after = (seconds: number) => new Date(FIXED_NOW.getTime() + seconds * 1000);
    expect(queued).toMatchObject([
      { payload: { collections: [{ id: inlineDb.collection }], views: [] }, startAfter: after(2) },
      { payload: { collections: [], views: [{ id: linkedViewId }] }, startAfter: after(60) },
    ]);
  });

  it("an undo derived while the sweep is trashing the inline DB still restores it", async () => {
    currentNow = FIXED_NOW;
    const hostId = await env.seedHostPage(db.orm, { workspaceId: world.workspaceId, teamId: world.teamId, createdBy: world.ownerId });
    const inlineDb = await seedCollection(scopedRead(db.orm, world.workspaceId), {
      teamId: world.teamId,
      parentPageId: hostId,
      inline: true,
      createdBy: world.ownerId,
    });
    await db.orm.update(collections).set({ orphanedAt: FIXED_NOW }).where(eq(collections.id, inlineDb.collection));
    const sweep = sweepOrphanInlineHandler({
      pool: db.pool,
      write: env.write,
      pages: {
        // The block comes back between the sweep's check and the trash.
        trash: Object.assign(async (...[ctx, input]: Parameters<typeof env.service.trash>) => {
          await runInTx(db.pool, (tx) =>
            insertEmbed(scoped(tx, world.workspaceId), {
              pageId: hostId,
              collectionId: inlineDb.collection,
              viewId: inlineDb.viewId,
              kind: "owned",
            }),
          );
          return env.service.trash(ctx, input);
        }, env.service.trash),
        restore: env.service.restore,
      },
      now: () => FIXED_NOW,
      newId,
    });
    const orphanedAt = FIXED_NOW.toISOString();
    await sweep(
      { v: 1, workspaceId: world.workspaceId, hostPageId: hostId, collections: [{ id: inlineDb.collection, orphanedAt }], views: [] },
      { jobId: "j2" },
    );
    expect((await pageRow(PageId.parse(inlineDb.collection)))?.trashedAt).toBeNull();
    const row = await env.getCollectionRow(world.workspaceId, inlineDb.collection);
    expect([row?.sweptAt, row?.orphanedAt]).toEqual([null, null]);
  });

  it("an undo derived while the sweep is still marking the inline DB swept restores it", async () => {
    currentNow = FIXED_NOW;
    const hostId = await env.seedHostPage(db.orm, { workspaceId: world.workspaceId, teamId: world.teamId, createdBy: world.ownerId });
    const inlineDb = await seedCollection(scopedRead(db.orm, world.workspaceId), {
      teamId: world.teamId,
      parentPageId: hostId,
      inline: true,
      createdBy: world.ownerId,
    });
    await db.orm.update(collections).set({ orphanedAt: FIXED_NOW }).where(eq(collections.id, inlineDb.collection));
    await env.service.trash(systemCtx({ workspaceId: world.workspaceId, requestId: "j3", now: FIXED_NOW, newId }), {
      pageId: PageId.parse(inlineDb.collection),
    });

    // The sweep's marking tx stays open until the derive of the undo is waiting on it.
    let derived: Promise<void> | undefined;
    await runInTx(db.pool, async (tx) => {
      await setSweptFromTrashedPage(scoped(tx, world.workspaceId), inlineDb.collection);
      derived = env.setBlocksAndDerive(world.workspaceId, hostId, [{ collectionId: inlineDb.collection, viewId: inlineDb.viewId }]);
      await expect
        .poll(async () => (await db.pool.query("SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'")).rowCount)
        .toBeGreaterThan(0);
    });
    await derived;

    expect((await pageRow(PageId.parse(inlineDb.collection)))?.trashedAt).toBeNull();
    const row = await env.getCollectionRow(world.workspaceId, inlineDb.collection);
    expect([row?.sweptAt, row?.orphanedAt]).toEqual([null, null]);
  });

  it("sweeps an unclaimed inline DB after INLINE_DB_UNCLAIMED_SECONDS (fixed clock)", async () => {
    const unclaimedSeconds = loadEnv().inlineDbUnclaimedSeconds;
    expect(unclaimedSeconds).toBe(3600);

    const createdAt = new Date("2025-01-01T00:00:00.000Z");
    const hostId = await env.seedHostPage(db.orm, {
      workspaceId: world.workspaceId,
      teamId: world.teamId,
      createdBy: world.ownerId,
    });
    const inlineDb = await seedCollection(scopedRead(db.orm, world.workspaceId), {
      teamId: world.teamId,
      parentPageId: hostId,
      inline: true,
      createdBy: world.ownerId,
    });

    await db.orm
      .update(collections)
      .set({ orphanedAt: createdAt })
      .where(eq(collections.id, inlineDb.collection));

    const sweepAt = new Date(createdAt.getTime() + unclaimedSeconds * 1000);
    currentNow = sweepAt;
    await runInTx(db.pool, async (tx) => {
      await env.jobs.enqueue(
        tx,
        "sweep-orphan-inline",
        SweepOrphanInlineV1.parse({
          v: 1,
          workspaceId: world.workspaceId,
          hostPageId: hostId,
          collections: [{ id: inlineDb.collection, orphanedAt: createdAt.toISOString() }],
          views: [],
        }),
        { startAfter: sweepAt },
      );
    });

    await runQueuedJobs(env.jobs, ["sweep-orphan-inline"]);
    const p = await pageRow(PageId.parse(inlineDb.collection));
    expect(p?.trashedAt).toEqual(sweepAt);
  });

  it("no-ops when sweep payload orphanedAt does not match current orphaned_at (stale sweep)", async () => {
    currentNow = FIXED_NOW;
    const hostId = await env.seedHostPage(db.orm, {
      workspaceId: world.workspaceId,
      teamId: world.teamId,
      createdBy: world.ownerId,
    });
    const inlineDb = await seedCollection(scopedRead(db.orm, world.workspaceId), {
      teamId: world.teamId,
      parentPageId: hostId,
      inline: true,
      createdBy: world.ownerId,
    });

    await db.orm
      .update(collections)
      .set({ orphanedAt: new Date("2025-02-01T00:00:00.000Z") })
      .where(eq(collections.id, inlineDb.collection));

    await runInTx(db.pool, async (tx) => {
      await env.jobs.enqueue(
        tx,
        "sweep-orphan-inline",
        SweepOrphanInlineV1.parse({
          v: 1,
          workspaceId: world.workspaceId,
          hostPageId: hostId,
          collections: [{ id: inlineDb.collection, orphanedAt: "2025-01-01T00:00:00.000Z" }],
          views: [],
        }),
      );
    });
    await env.runSweeps();

    const p = await pageRow(PageId.parse(inlineDb.collection));
    expect(p?.trashedAt).toBeNull();
  });

  it("records system actor activity rows, rejects systemCtx on move, and enforces systemCtx import boundaries", async () => {
    currentNow = FIXED_NOW;
    const hostId = await env.seedHostPage(db.orm, {
      workspaceId: world.workspaceId,
      teamId: world.teamId,
      createdBy: world.ownerId,
    });
    const sr = scopedRead(db.orm, world.workspaceId);
    const inlineDb = await seedCollection(sr, {
      teamId: world.teamId,
      parentPageId: hostId,
      inline: true,
      createdBy: world.ownerId,
    });
    const fullDb = await seedCollection(sr, { teamId: world.teamId, createdBy: world.ownerId });
    const linkedViewId = await seedLinkedView(sr, {
      collectionId: fullDb.collection,
      hostPageId: hostId,
      createdBy: world.ownerId,
    });

    await env.setBlocksAndDerive(world.workspaceId, hostId, [
      { collectionId: inlineDb.collection, viewId: inlineDb.viewId },
      { collectionId: fullDb.collection, viewId: linkedViewId },
    ]);
    await env.setBlocksAndDerive(world.workspaceId, hostId, []);
    await env.runSweeps();
    await env.setBlocksAndDerive(world.workspaceId, hostId, [
      { collectionId: inlineDb.collection, viewId: inlineDb.viewId },
    ]);

    const actRes = await db.pool.query<{
      verb: string;
      target_id: string;
      actor_kind: string;
      actor_id: string;
      diff: { v?: number; reason?: string } | null;
      event: { event?: string } | null;
    }>(
      `SELECT verb, target_id, actor_kind, actor_id, diff, event FROM activity
       WHERE workspace_id = $1 AND target_id IN ($2, $3) ORDER BY seq ASC`,
      [world.workspaceId, inlineDb.collection, linkedViewId],
    );

    const viewDel = actRes.rows.find((r) => r.target_id === linkedViewId && r.verb === "view.delete");
    expect(viewDel).toMatchObject({
      actor_kind: "system",
      actor_id: "system",
      diff: { v: 1, reason: "embed_sweep" },
      event: { event: "view.deleted" },
    });

    const dbTrash = actRes.rows.find((r) => r.target_id === inlineDb.collection && r.verb === "page.trashed");
    expect(dbTrash).toMatchObject({ actor_kind: "system", actor_id: "system", event: { event: "page.trashed" } });

    const dbRestore = actRes.rows.find((r) => r.target_id === inlineDb.collection && r.verb === "page.restored");
    expect(dbRestore).toMatchObject({ actor_kind: "system", actor_id: "system", event: { event: "page.restored" } });

    // Page move rejects systemCtx (default-deny)
    const sys = systemCtx({ workspaceId: world.workspaceId, requestId: "req-1", now: FIXED_NOW, newId });
    await expect(
      env.service.move(sys, { pageId: hostId, teamId: world.teamId, parentPageId: null, afterId: null }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    // Grep check: systemCtx under modules/content/** only in embeds/job-ctx.ts (or pages/**) and never under http/**
    const srcDir = path.resolve(import.meta.dirname, "../../..");
    const walk = (dir: string, acc: string[] = []): string[] => {
      if (!fs.existsSync(dir)) return acc;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full, acc);
        else if (entry.isFile() && entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts")) {
          if (fs.readFileSync(full, "utf8").includes("systemCtx")) acc.push(path.relative(srcDir, full));
        }
      }
      return acc;
    };
    const contentHits = walk(path.join(srcDir, "modules/content"));
    for (const hit of contentHits) {
      expect(hit === "modules/content/embeds/job-ctx.ts" || hit.startsWith("modules/content/pages/")).toBe(true);
    }
    expect(walk(path.join(srcDir, "http"))).toEqual([]);
  });
});
