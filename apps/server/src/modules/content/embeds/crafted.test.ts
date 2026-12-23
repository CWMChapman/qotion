import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PageId } from "@tn/core/contracts";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { scopedRead } from "../../../db/scoped.ts";
import { seedCollection, seedLinkedView } from "../../../../test/harness/seed-database.ts";
import { seedWorkspace, userCtx } from "../../workspaces/test-helpers.ts";
import { pages } from "../pages/tables.ts";
import { seedPagesWorld } from "../pages/test-helpers.ts";
import { collections } from "../schema/tables.ts";
import { createEmbedsTestEnv } from "./test-helpers.ts";

const db = getTestDb();
const env = createEmbedsTestEnv(db, { graceSeconds: 0, usePgBoss: false });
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

describe("embeds: destructive and crafted cases", () => {
  it("keeps Q's linked view, full-page DB, and another page's inline DB untouched when pointer on P is removed", async () => {
    const p = await env.seedHostPage(db.orm, { workspaceId: world.workspaceId, teamId: world.teamId, createdBy: world.ownerId });
    const q = await env.seedHostPage(db.orm, { workspaceId: world.workspaceId, teamId: world.teamId, createdBy: world.ownerId });
    const sr = scopedRead(db.orm, world.workspaceId);

    const fullDb = await seedCollection(sr, { teamId: world.teamId, createdBy: world.ownerId });
    const qLinkedView = await seedLinkedView(sr, { collectionId: fullDb.collection, hostPageId: q, createdBy: world.ownerId });
    const qInlineDb = await seedCollection(sr, { teamId: world.teamId, parentPageId: q, inline: true, createdBy: world.ownerId });

    await env.setBlocksAndDerive(world.workspaceId, p, [
      { collectionId: fullDb.collection, viewId: qLinkedView },
      { collectionId: fullDb.collection, viewId: fullDb.viewId },
      { collectionId: qInlineDb.collection, viewId: qInlineDb.viewId },
    ]);

    const embedsBefore = await env.getEmbeds(world.workspaceId, p);
    expect(embedsBefore.map((e) => ({ viewId: e.viewId, kind: e.kind }))).toEqual([
      { viewId: fullDb.viewId, kind: "reference" },
    ]);

    await env.setBlocksAndDerive(world.workspaceId, p, []);
    await env.runSweeps();

    expect(await env.getViewRow(world.workspaceId, qLinkedView)).not.toBeNull();
    expect((await pageRow(PageId.parse(fullDb.collection)))?.trashedAt).toBeNull();
    expect((await pageRow(PageId.parse(qInlineDb.collection)))?.trashedAt).toBeNull();
  });

  it("blocks crafted pointers on P' from restoring/un-orphaning P's inline DB ", async () => {
    const p = await env.seedHostPage(db.orm, { workspaceId: world.workspaceId, teamId: world.teamId, createdBy: world.ownerId });
    const pPrime = await env.seedHostPage(db.orm, { workspaceId: world.workspaceId, teamId: world.teamId, createdBy: world.ownerId });
    const sr = scopedRead(db.orm, world.workspaceId);
    const inlineDb = await seedCollection(sr, { teamId: world.teamId, parentPageId: p, inline: true, createdBy: world.ownerId });

    // P embeds then removes -> orphaned
    await env.setBlocksAndDerive(world.workspaceId, p, [{ collectionId: inlineDb.collection, viewId: inlineDb.viewId }]);
    await env.setBlocksAndDerive(world.workspaceId, p, []);
    const orphanedBefore = (await env.getCollectionRow(world.workspaceId, inlineDb.collection))?.orphanedAt;
    expect(orphanedBefore).toEqual(FIXED_NOW);

    // Crafted pointer on P' while orphaned -> no row, orphaned_at unchanged
    await env.setBlocksAndDerive(world.workspaceId, pPrime, [{ collectionId: inlineDb.collection, viewId: inlineDb.viewId }]);
    expect(await env.getEmbeds(world.workspaceId, pPrime)).toEqual([]);
    expect((await env.getCollectionRow(world.workspaceId, inlineDb.collection))?.orphanedAt).toEqual(orphanedBefore);

    // Sweep trashes it -> crafted pointer on P' still cannot restore it
    await env.runSweeps();
    expect((await pageRow(PageId.parse(inlineDb.collection)))?.trashedAt).toEqual(FIXED_NOW);
    await env.setBlocksAndDerive(world.workspaceId, pPrime, [{ collectionId: inlineDb.collection, viewId: inlineDb.viewId }]);
    expect((await pageRow(PageId.parse(inlineDb.collection)))?.trashedAt).toEqual(FIXED_NOW);
  });

  it("skips pointer to a private-team full-page DB from an open-team page and foreign-workspace collections", async () => {
    const openPage = await env.seedHostPage(db.orm, { workspaceId: world.workspaceId, teamId: world.teamId, createdBy: world.ownerId });
    const privateDb = await seedCollection(scopedRead(db.orm, world.workspaceId), {
      teamId: world.privateTeamId,
      createdBy: world.ownerId,
    });

    const foreign = await seedWorkspace(db);
    const foreignDb = await seedCollection(scopedRead(db.orm, foreign.workspaceId), {
      teamId: foreign.teamId,
      createdBy: foreign.userId,
    });

    await env.setBlocksAndDerive(world.workspaceId, openPage, [
      { collectionId: privateDb.collection, viewId: privateDb.viewId },
      { collectionId: foreignDb.collection, viewId: foreignDb.viewId },
    ]);
    expect(await env.getEmbeds(world.workspaceId, openPage)).toEqual([]);
  });

  it("does not auto-restore a user-trashed inline DB, and clears orphaned_at on manual restore", async () => {
    const hostId = await env.seedHostPage(db.orm, { workspaceId: world.workspaceId, teamId: world.teamId, createdBy: world.ownerId });
    const inlineDb = await seedCollection(scopedRead(db.orm, world.workspaceId), {
      teamId: world.teamId,
      parentPageId: hostId,
      inline: true,
      createdBy: world.ownerId,
    });

    const ownerTrash = userCtx({ userId: world.ownerId, workspaceId: world.workspaceId, now: FIXED_NOW });
    await env.service.trash(ownerTrash, { pageId: PageId.parse(inlineDb.collection) });

    // Re-derive on host -> user-trashed (swept_at is null) must NOT auto-restore
    await env.setBlocksAndDerive(world.workspaceId, hostId, [{ collectionId: inlineDb.collection, viewId: inlineDb.viewId }]);
    expect((await pageRow(PageId.parse(inlineDb.collection)))?.trashedAt).toEqual(FIXED_NOW);

    // Set orphaned_at, then manually restore via the pages service -> hook clears orphaned_at
    await db.orm.update(collections).set({ orphanedAt: FIXED_NOW }).where(eq(collections.id, inlineDb.collection));
    expect((await env.getCollectionRow(world.workspaceId, inlineDb.collection))?.orphanedAt).toEqual(FIXED_NOW);
    const ownerRestore = userCtx({ userId: world.ownerId, workspaceId: world.workspaceId, now: FIXED_NOW });
    await env.service.restore(ownerRestore, { pageId: PageId.parse(inlineDb.collection) });
    expect((await env.getCollectionRow(world.workspaceId, inlineDb.collection))?.orphanedAt).toBeNull();
  });

  it("clears orphaned_at and does not trash if inline DB page moved to another parent during grace", async () => {
    const p1 = await env.seedHostPage(db.orm, { workspaceId: world.workspaceId, teamId: world.teamId, createdBy: world.ownerId });
    const p2 = await env.seedHostPage(db.orm, { workspaceId: world.workspaceId, teamId: world.teamId, createdBy: world.ownerId });
    const inlineDb = await seedCollection(scopedRead(db.orm, world.workspaceId), {
      teamId: world.teamId,
      parentPageId: p1,
      inline: true,
      createdBy: world.ownerId,
    });

    await env.setBlocksAndDerive(world.workspaceId, p1, [{ collectionId: inlineDb.collection, viewId: inlineDb.viewId }]);
    await env.setBlocksAndDerive(world.workspaceId, p1, []);

    const owner = userCtx({ userId: world.ownerId, workspaceId: world.workspaceId, now: FIXED_NOW });
    await env.service.move(owner, { pageId: PageId.parse(inlineDb.collection), teamId: world.teamId, parentPageId: p2, afterId: null });

    await env.runSweeps();
    expect((await pageRow(PageId.parse(inlineDb.collection)))?.trashedAt).toBeNull();
    expect((await env.getCollectionRow(world.workspaceId, inlineDb.collection))?.orphanedAt).toBeNull();
  });
});
