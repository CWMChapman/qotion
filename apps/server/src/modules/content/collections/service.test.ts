import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CollectionId, PageId } from "@tn/core/contracts";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { seedCollection, seedLinkedView } from "../../../../test/harness/seed-database.ts";
import { scopedRead } from "../../../db/scoped.ts";
import { assertEveryMethodIsOp } from "../../workspaces/index.ts";
import {
  createTestCollections,
  expectErrCode,
  seedCollectionsWorld,
  toPageId,
  userCtx,
} from "./test-helpers.ts";

const db = getTestDb();
const colTest = createTestCollections(db);

type World = Awaited<ReturnType<typeof seedCollectionsWorld>>;
let world: World;

beforeAll(async () => {
  world = await seedCollectionsWorld(db);
});

afterAll(async () => {
  await closeTestDb();
});

describe("collections service create, get, patch", () => {
  it("assertEveryMethodIsOp passes on collection service", () => {
    assertEveryMethodIsOp(colTest.service);
  });

  it("create full-page under a team -> 1 title Name, 1 Table view with visible=[titleId], activity row", async () => {
    const ctx = userCtx(world.workspaceId, world.ownerId);
    const bundle = await colTest.service.create(ctx, {
      parent: { type: "team", teamId: world.teamId },
      inline: false,
      title: "Roadmap",
    });

    expect(bundle.collection.title).toBe("Roadmap");
    expect(bundle.collection.isInline).toBe(false);
    expect(bundle.collection.parentPageId).toBeNull();
    expect(bundle.properties).toHaveLength(1);
    const titleProp = bundle.properties[0];
    expect(titleProp?.def.type).toBe("title");
    expect(titleProp?.def.name).toBe("Name");
    expect(bundle.views).toHaveLength(1);
    expect(bundle.views[0]?.config.name).toBe("Table");
    expect(bundle.views[0]?.config.visible).toEqual([titleProp?.def.id]);

    const act = await db.pool.query(
      `SELECT verb, target_type, team_id FROM activity WHERE target_id = $1 AND verb = 'collection.create'`,
      [bundle.collection.id],
    );
    expect(act.rows).toHaveLength(1);
    expect(act.rows[0]?.team_id).toBe(world.teamId);

    const colRow = await db.pool.query(
      `SELECT orphaned_at FROM collections WHERE workspace_id = $1 AND id = $2`,
      [world.workspaceId, bundle.collection.id],
    );
    expect(colRow.rows[0]?.orphaned_at).toBeNull();
  });

  it("create inline under a page -> sets orphaned_at and enqueues sweep-orphan-inline", async () => {
    const host = await colTest.pages.create(userCtx(world.workspaceId, world.ownerId), {
      teamId: world.teamId,
      parentPageId: null,
      afterId: null,
      title: "Host",
    });
    const beforeCount = colTest.enqueued.length;
    const bundle = await colTest.service.create(userCtx(world.workspaceId, world.ownerId), {
      parent: { type: "page", pageId: host.page.id },
      inline: true,
      title: "Inline Tasks",
    });

    expect(bundle.collection.isInline).toBe(true);
    expect(bundle.collection.parentPageId).toBe(host.page.id);

    const colRow = await db.pool.query(
      `SELECT orphaned_at FROM collections WHERE workspace_id = $1 AND id = $2`,
      [world.workspaceId, bundle.collection.id],
    );
    expect(colRow.rows[0]?.orphaned_at).toEqual(FIXED_NOW);

    const queued = colTest.enqueued.slice(beforeCount);
    expect(queued).toHaveLength(1);
    expect(queued[0]?.name).toBe("sweep-orphan-inline");
    expect(queued[0]?.payload).toMatchObject({
      v: 1,
      workspaceId: world.workspaceId,
      hostPageId: host.page.id,
      collections: [{ id: bundle.collection.id, orphanedAt: FIXED_NOW.toISOString() }],
      views: [],
    });
    expect(queued[0]?.opts?.startAfter).toEqual(new Date(FIXED_NOW.getTime() + 3_600_000));
  });

  it("duplicate for a block -> the inline copy is unclaimed and swept; a plain duplicate is not", async () => {
    const ctx = () => userCtx(world.workspaceId, world.ownerId);
    const host = await colTest.pages.create(ctx(), { teamId: world.teamId, parentPageId: null, afterId: null, title: "Dup host" });
    const source = await colTest.service.create(ctx(), { parent: { type: "page", pageId: host.page.id }, inline: true, title: "Tasks" });
    const orphanedAt = async (id: CollectionId): Promise<unknown> =>
      (await db.pool.query(`SELECT orphaned_at FROM collections WHERE id = $1`, [id])).rows[0]?.orphaned_at;
    const before = colTest.enqueued.length;
    const sweeps = () => colTest.enqueued.slice(before).filter((job) => job.name === "sweep-orphan-inline");

    const plain = await colTest.service.duplicate(ctx(), { collectionId: source.collection.id });
    expect(await orphanedAt(plain.collection.id)).toBeNull();
    expect(sweeps()).toHaveLength(0);

    const copy = await colTest.service.duplicate(ctx(), { collectionId: source.collection.id, forBlock: true });
    expect(copy.collection).toMatchObject({ isInline: true, parentPageId: host.page.id });
    expect(await orphanedAt(copy.collection.id)).toEqual(FIXED_NOW);
    expect(sweeps().map((job) => job.payload)).toMatchObject([{ hostPageId: host.page.id, collections: [{ id: copy.collection.id }] }]);
  });

  it("get on a normal page -> NOT_FOUND", async () => {
    const ctx = userCtx(world.workspaceId, world.ownerId);
    const normal = await colTest.pages.create(ctx, {
      teamId: world.teamId,
      parentPageId: null,
      afterId: null,
      title: "Normal Page",
    });
    await expectErrCode(
      () => colTest.service.get(ctx, { collectionId: CollectionId.parse(normal.page.id) }),
      "NOT_FOUND",
    );
  });

  it("patch updates description, bumps version, and writes collection.update activity", async () => {
    const ctx = userCtx(world.workspaceId, world.ownerId);
    const created = await colTest.service.create(ctx, {
      parent: { type: "team", teamId: world.teamId },
      inline: false,
      title: "Patchable",
    });
    const updated = await colTest.service.patch(userCtx(world.workspaceId, world.ownerId), {
      collectionId: created.collection.id,
      description: "Team tasks",
    });
    expect(updated.description).toBe("Team tasks");
    expect(updated.version).toBe(2);
    expect(updated.descriptionHidden).toBe(false);

    const hidden = await colTest.service.patch(userCtx(world.workspaceId, world.ownerId), { collectionId: created.collection.id, descriptionHidden: true });
    expect(hidden).toMatchObject({ description: "Team tasks", descriptionHidden: true, version: 3 });
    const got = await colTest.service.get(ctx, { collectionId: created.collection.id });
    expect(got.collection.descriptionHidden).toBe(true);
    const events = await db.pool.query(
      `SELECT to_jsonb(activity) AS row FROM activity WHERE workspace_id = $1 AND target_id = $2 AND verb = 'collection.update'`,
      [world.workspaceId, created.collection.id],
    );
    expect(JSON.stringify(events.rows)).toContain('"descriptionHidden":true');
  });
});

describe("collections service security & bundle authorization", () => {
  it("create under a private team's page as non-member -> NOT_FOUND", async () => {
    const ownerCtx = userCtx(world.workspaceId, world.ownerId);
    const privPage = await colTest.pages.create(ownerCtx, {
      teamId: world.privateTeamId,
      parentPageId: null,
      afterId: null,
      title: "Secret Page",
    });
    const memberCtx = userCtx(world.workspaceId, world.memberId);
    await expectErrCode(
      () =>
        colTest.service.create(memberCtx, {
          parent: { type: "page", pageId: privPage.page.id },
          inline: true,
          title: "Nope",
        }),
      "NOT_FOUND",
    );
  });

  it("list excludes private-team, closed-team-not-joined and other-workspace DBs; q='%_%' matches literally", async () => {
    const openDb = await colTest.service.create(userCtx(world.workspaceId, world.ownerId), {
      parent: { type: "team", teamId: world.teamId },
      inline: false,
      title: "100%_%done",
    });
    await colTest.service.create(userCtx(world.workspaceId, world.ownerId), {
      parent: { type: "team", teamId: world.teamId },
      inline: false,
      title: "anything_else",
    });
    const privDb = await colTest.service.create(userCtx(world.workspaceId, world.ownerId), {
      parent: { type: "team", teamId: world.privateTeamId },
      inline: false,
      title: "Secret DB",
    });
    const closedDb = await colTest.service.create(userCtx(world.workspaceId, world.ownerId), {
      parent: { type: "team", teamId: world.closedTeamId },
      inline: false,
      title: "Closed DB",
    });
    const otherDb = await colTest.service.create(userCtx(world.otherWorkspaceId, world.otherOwnerId), {
      parent: { type: "team", teamId: world.otherTeamId },
      inline: false,
      title: "Foreign DB",
    });

    const memberRes = await colTest.service.list(userCtx(world.workspaceId, world.memberId), { limit: 50 });
    const memberIds = memberRes.items.map((i) => i.id);
    expect(memberIds).toContain(openDb.collection.id);
    expect(memberIds).not.toContain(privDb.collection.id);
    expect(memberIds).not.toContain(closedDb.collection.id);
    expect(memberIds).not.toContain(otherDb.collection.id);

    const literal = await colTest.service.list(userCtx(world.workspaceId, world.memberId), {
      q: "%_%",
      limit: 50,
    });
    expect(literal.items.map((i) => i.id)).toEqual([openDb.collection.id]);
  });

  it("get viewId checks ownership & host page read; no viewId returns own views only", async () => {
    const memberCtx = userCtx(world.workspaceId, world.memberId);
    const readDb = scopedRead(db.orm, world.workspaceId);

    const db1 = await seedCollection(readDb, {
      teamId: world.teamId,
      title: "Shared DB",
      createdBy: world.ownerId,
    });
    const db2 = await seedCollection(readDb, {
      teamId: world.teamId,
      title: "Other DB",
      createdBy: world.ownerId,
    });

    const openHost = await colTest.pages.create(userCtx(world.workspaceId, world.ownerId), {
      teamId: world.teamId,
      parentPageId: null,
      afterId: null,
      title: "Open Host",
    });
    const privHost = await colTest.pages.create(userCtx(world.workspaceId, world.ownerId), {
      teamId: world.privateTeamId,
      parentPageId: null,
      afterId: null,
      title: "Private Host",
    });

    const openLinkedViewId = await seedLinkedView(readDb, {
      collectionId: db1.collection,
      hostPageId: openHost.page.id,
      name: "Open Linked",
      createdBy: world.ownerId,
    });
    const privLinkedViewId = await seedLinkedView(readDb, {
      collectionId: db1.collection,
      hostPageId: privHost.page.id,
      name: "Private Linked",
      createdBy: world.ownerId,
    });

    // No viewId -> own views only
    const ownBundle = await colTest.service.get(memberCtx, { collectionId: db1.collection });
    expect(ownBundle.views.map((v) => v.config.id)).toEqual([db1.viewId]);

    // Linked viewId on readable host -> returns siblings of that host
    const openLinkedBundle = await colTest.service.get(memberCtx, {
      collectionId: db1.collection,
      viewId: openLinkedViewId,
    });
    expect(openLinkedBundle.views.map((v) => v.config.id)).toEqual([openLinkedViewId]);

    // Linked viewId on unreadable private host -> NOT_FOUND
    await expectErrCode(
      () => colTest.service.get(memberCtx, { collectionId: db1.collection, viewId: privLinkedViewId }),
      "NOT_FOUND",
    );

    // viewId belonging to another collection -> NOT_FOUND
    await expectErrCode(
      () => colTest.service.get(memberCtx, { collectionId: db1.collection, viewId: db2.viewId }),
      "NOT_FOUND",
    );
  });

  it("getSchema returns null for private-team non-member and schema for readable collection", async () => {
    const ownerCtx = userCtx(world.workspaceId, world.ownerId);
    const memberCtx = userCtx(world.workspaceId, world.memberId);
    const privDb = await colTest.service.create(ownerCtx, {
      parent: { type: "team", teamId: world.privateTeamId },
      inline: false,
      title: "Private Schema DB",
    });

    expect(await colTest.service.getSchema(memberCtx, privDb.collection.id)).toBeNull();
    const readable = await colTest.service.getSchema(ownerCtx, privDb.collection.id);
    expect(readable?.version).toBe(1);
    expect(readable?.properties).toHaveLength(1);
  });
});

describe("collections service trash & purge", () => {
  it("trash DB page -> get 404; purge -> collection row gone", async () => {
    const ownerCtx = userCtx(world.workspaceId, world.ownerId);
    const created = await colTest.service.create(ownerCtx, {
      parent: { type: "team", teamId: world.teamId },
      inline: false,
      title: "Trashable DB",
    });
    const dbPageId: PageId = toPageId(created.collection.id);

    await colTest.pages.trash(userCtx(world.workspaceId, world.ownerId), { pageId: dbPageId });
    await expectErrCode(
      () => colTest.service.get(userCtx(world.workspaceId, world.ownerId), { collectionId: created.collection.id }),
      "NOT_FOUND",
    );

    await colTest.pages.deleteForever(userCtx(world.workspaceId, world.ownerId), { pageId: dbPageId });
    const colRows = await db.pool.query(
      `SELECT id FROM collections WHERE workspace_id = $1 AND id = $2`,
      [world.workspaceId, created.collection.id],
    );
    expect(colRows.rows).toHaveLength(0);
  });
});
