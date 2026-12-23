import type { PageId, TeamId } from "@tn/core/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { userCtx } from "../../workspaces/test-helpers.ts";
import { purgeExpiredTrash, TRASH_RETENTION_MS } from "./purge-job.ts";
import { createTestPages, seedPagesWorld } from "./test-helpers.ts";

const db = getTestDb();
const t = createTestPages(db);
const { service } = t;

type World = Awaited<ReturnType<typeof seedPagesWorld>>;
let world: World;

beforeAll(async () => {
  world = await seedPagesWorld(db);
});

afterAll(async () => {
  await closeTestDb();
});

const DAY_MS = 24 * 60 * 60 * 1000;
const owner = (now: Date = FIXED_NOW) => userCtx({ userId: world.ownerId, workspaceId: world.workspaceId, now });
const purgeDeps = () => ({ pool: db.pool, now: () => FIXED_NOW, hooks: t.hooks });

async function create(parentPageId: PageId | null = null, teamId: TeamId = world.teamId, title = "P"): Promise<PageId> {
  const { page } = await service.create(owner(), { teamId, parentPageId, afterId: null, title });
  return page.id;
}

type PageDbRow = {
  id: string;
  trashed_at: Date | null;
  trashed_root_id: string | null;
  parent_page_id: string | null;
  parent_type: string;
  team_id: string;
};

async function pageRow(id: PageId): Promise<PageDbRow | undefined> {
  const res = await db.pool.query<PageDbRow>(
    `SELECT id, trashed_at, trashed_root_id, parent_page_id, parent_type, team_id FROM pages WHERE id = $1`,
    [id],
  );
  return res.rows[0];
}

describe("trash and restore", () => {
  it("trashing a parent trashes its children with the same root", async () => {
    const parent = await create();
    const child = await create(parent);
    const grandchild = await create(child);
    const { trashedIds } = await service.trash(owner(), { pageId: parent });
    expect(new Set(trashedIds)).toEqual(new Set([parent, child, grandchild]));
    for (const id of [parent, child, grandchild]) expect((await pageRow(id))?.trashed_root_id).toBe(parent);
    expect(t.hookCalls.at(-1)).toEqual(trashedIds);
  });

  it("trashing an already trashed page is PAGE_TRASHED", async () => {
    const page = await create();
    await service.trash(owner(), { pageId: page });
    await expect(service.trash(owner(), { pageId: page })).rejects.toMatchObject({ code: "PAGE_TRASHED" });
  });

  it("restoring a group root returns the whole group to its original place", async () => {
    const parent = await create();
    const child = await create(parent);
    await service.trash(owner(), { pageId: parent });
    const restored = await service.restore(owner(), { pageId: parent });
    expect(restored.restoredTo).toBe("original");
    expect(new Set(restored.restoredIds)).toEqual(new Set([parent, child]));
    expect(restored.page.trashedAt).toBeNull();
    expect((await pageRow(child))?.trashed_at).toBeNull();
    expect((await pageRow(child))?.parent_page_id).toBe(parent);
  });

  it("restoring a child whose parent is trashed lands at the team root, with its own subtree only", async () => {
    const parent = await create();
    const child = await create(parent);
    const grandchild = await create(child);
    const sibling = await create(parent);
    await service.trash(owner(), { pageId: parent });
    const restored = await service.restore(owner(), { pageId: child });
    expect(restored.restoredTo).toBe("team-root");
    expect(new Set(restored.restoredIds)).toEqual(new Set([child, grandchild]));
    expect(restored.page).toMatchObject({ parentType: "team", parentPageId: null, trashedAt: null });
    expect((await pageRow(child))?.trashed_root_id).toBeNull();
    expect((await pageRow(sibling))?.trashed_root_id).toBe(parent);
    expect((await pageRow(grandchild))?.parent_page_id).toBe(child);
  });

  it("a nested group trashed first keeps its own group when its parent is trashed, and restores on its own", async () => {
    const parent = await create();
    const child = await create(parent);
    const other = await create(parent);
    await service.trash(owner(), { pageId: child });
    await service.trash(owner(), { pageId: parent });
    expect((await pageRow(child))?.trashed_root_id).toBe(child);
    expect((await pageRow(other))?.trashed_root_id).toBe(parent);

    const restoredChild = await service.restore(owner(), { pageId: child });
    expect(restoredChild.restoredTo).toBe("team-root");
    const restoredParent = await service.restore(owner(), { pageId: parent });
    expect(restoredParent.restoredTo).toBe("original");
    expect(new Set(restoredParent.restoredIds)).toEqual(new Set([parent, other]));
  });

  it("restoring a live page is NOT_TRASHED, and a replayed restore returns the same result", async () => {
    const page = await create();
    await expect(service.restore(owner(), { pageId: page })).rejects.toMatchObject({ code: "NOT_TRASHED" });
    await service.trash(owner(), { pageId: page });
    const ctx = () => userCtx({ userId: world.ownerId, workspaceId: world.workspaceId, clientMutationId: "mutation-restore-1" });
    const first = await service.restore(ctx(), { pageId: page });
    const second = await service.restore(ctx(), { pageId: page });
    expect(second).toEqual(first);
  });

  it("lists group roots newest first with parent titles, pages through a cursor, and hides private teams", async () => {
    const parent = await create(null, world.teamId, "Parent");
    const a = await create(parent, world.teamId, "A");
    const b = await create(null, world.teamId, "B");
    const hidden = await create(null, world.privateTeamId, "Hidden");
    await service.trash(owner(new Date(FIXED_NOW.getTime() + 1_000)), { pageId: a });
    await service.trash(owner(new Date(FIXED_NOW.getTime() + 2_000)), { pageId: b });
    await service.trash(owner(), { pageId: hidden });

    const first = await service.listTrash(owner(), { limit: 1 });
    expect(first.items.map((i) => i.id)).toEqual([b]);
    expect(first.nextCursor).not.toBeNull();
    const second = await service.listTrash(owner(), { limit: 1, cursor: first.nextCursor ?? "" });
    expect(second.items[0]).toMatchObject({ id: a, title: "A", parentTitle: "Parent", teamId: world.teamId });

    const all = await service.listTrash(owner(), {});
    expect(all.items.map((i) => i.id)).toContain(hidden);
    const asMember = await service.listTrash(userCtx({ userId: world.memberId, workspaceId: world.workspaceId }), {});
    expect(asMember.items.map((i) => i.id)).not.toContain(hidden);
    await expect(service.listTrash(owner(), { cursor: "not-a-cursor" })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  });
});

describe("trash list of database rows", () => {
  it("labels a trashed row with its database title", async () => {
    const database = await create(null, world.teamId, "Event Planner");
    const row = await create(null, world.teamId, "A row");
    await db.pool.query(`INSERT INTO collections (id, workspace_id, created_by) VALUES ($1, $2, $3)`, [database, world.workspaceId, world.ownerId]);
    await db.pool.query(`UPDATE pages SET parent_type = 'collection', collection_id = $1 WHERE id = $2`, [database, row]);
    await service.trash(owner(new Date(FIXED_NOW.getTime() + 60_000)), { pageId: row });
    const { items } = await service.listTrash(owner(), { limit: 50 });
    expect(items.find((i) => i.id === row)?.parentTitle).toBe("Event Planner");
  });

  it("marks a trashed database, and only a database", async () => {
    const database = await create(null, world.teamId, "Roadmap");
    const page = await create(null, world.teamId, "Plain");
    await db.pool.query(`INSERT INTO collections (id, workspace_id, created_by) VALUES ($1, $2, $3)`, [database, world.workspaceId, world.ownerId]);
    await service.trash(owner(), { pageId: database });
    await service.trash(owner(), { pageId: page });
    const { items } = await service.listTrash(owner(), { limit: 50 });
    expect(items.find((i) => i.id === database)?.isDatabase).toBe(true);
    expect(items.find((i) => i.id === page)).not.toHaveProperty("isDatabase");
  });
});

describe("delete forever", () => {
  it("a live page is NOT_TRASHED", async () => {
    const page = await create();
    await expect(service.deleteForever(owner(), { pageId: page })).rejects.toMatchObject({ code: "NOT_TRASHED" });
  });

  it("trash child C then parent P, delete P: both gone, one page.deleted event with both ids", async () => {
    const parent = await create(null, world.teamId, "Secret title");
    const child = await create(parent, world.teamId, "Child secret");
    await service.trash(owner(), { pageId: child });
    await service.trash(owner(), { pageId: parent });
    const { deletedIds } = await service.deleteForever(owner(), { pageId: parent });
    expect(new Set(deletedIds)).toEqual(new Set([parent, child]));
    expect(await pageRow(parent)).toBeUndefined();
    expect(await pageRow(child)).toBeUndefined();
    const res = await db.pool.query<{ event: { pageIds: string[] } }>(
      `SELECT event FROM activity WHERE verb = 'page.deleted' AND target_id = $1`,
      [parent],
    );
    expect(res.rows).toHaveLength(1);
    expect(new Set(res.rows[0]?.event.pageIds)).toEqual(new Set([parent, child]));
    expect(new Set(t.hookCalls.at(-1))).toEqual(new Set([parent, child]));
  });

  it("deleting a non-root trashed page removes only its own subtree", async () => {
    const parent = await create();
    const child = await create(parent);
    const leaf = await create(child);
    await service.trash(owner(), { pageId: parent });
    const { deletedIds } = await service.deleteForever(owner(), { pageId: child });
    expect(new Set(deletedIds)).toEqual(new Set([child, leaf]));
    expect(await pageRow(parent)).toBeDefined();
  });

  it("redacts titles from the activity of deleted pages", async () => {
    const page = await create(null, world.teamId, "Quarterly secret");
    await service.patch(owner(), { pageId: page, title: "Renamed secret" });
    await service.trash(owner(), { pageId: page });
    await service.deleteForever(owner(), { pageId: page });
    const res = await db.pool.query<{ event: Record<string, unknown> }>(
      `SELECT event FROM activity WHERE target_id = $1 AND verb IN ('page.created', 'page.updated')`,
      [page],
    );
    expect(res.rows).toHaveLength(2);
    for (const { event } of res.rows) {
      expect(event).not.toHaveProperty("title");
      expect(event.changed ?? {}).not.toHaveProperty("title");
    }
  });
});

describe("purge", () => {
  const at = (daysAgo: number) => new Date(FIXED_NOW.getTime() - daysAgo * DAY_MS);

  it("removes only groups older than 30 days", async () => {
    const old = await create();
    const oldChild = await create(old);
    const fresh = await create();
    await service.trash(owner(at(31)), { pageId: old });
    await service.trash(owner(at(29)), { pageId: fresh });
    const hooksBefore = t.hookCalls.length;
    const purged = await purgeExpiredTrash(purgeDeps(), { now: FIXED_NOW });
    // The purge job is database-wide and test files share one database; other files (rows-cascade) leave
    // their own expired groups behind, so assert on this test's pages only.
    const mine = [old, oldChild, fresh];
    expect(new Set(purged.filter((id) => mine.includes(id)))).toEqual(new Set([old, oldChild]));
    expect(await pageRow(old)).toBeUndefined();
    expect(await pageRow(fresh)).toBeDefined();
    expect(new Set(t.hookCalls.slice(hooksBefore).flat().filter((id) => mine.includes(id)))).toEqual(
      new Set([old, oldChild]),
    );
    expect(TRASH_RETENTION_MS).toBe(30 * DAY_MS);
  });

  it("a nested younger group survives its parent's purge, detached to the team root", async () => {
    const parent = await create();
    const child = await create(parent);
    const grandchild = await create(child);
    await service.trash(owner(at(10)), { pageId: child });
    await service.trash(owner(at(40)), { pageId: parent });
    const purged = await purgeExpiredTrash(purgeDeps(), { now: FIXED_NOW });
    expect(purged).toEqual([parent]);
    expect(await pageRow(parent)).toBeUndefined();
    expect(await pageRow(child)).toMatchObject({ parent_page_id: null, parent_type: "team", trashed_root_id: child });
    expect(await pageRow(grandchild)).toMatchObject({ parent_page_id: child, trashed_root_id: child });
    const restored = await service.restore(owner(), { pageId: child });
    expect(restored.restoredTo).toBe("original");
    expect(restored.page.parentType).toBe("team");
  });

  it("an expired nested group is purged with its parent group", async () => {
    const parent = await create();
    const child = await create(parent);
    await service.trash(owner(at(35)), { pageId: child });
    await service.trash(owner(at(34)), { pageId: parent });
    await purgeExpiredTrash(purgeDeps(), { now: FIXED_NOW });
    expect(await pageRow(parent)).toBeUndefined();
    expect(await pageRow(child)).toBeUndefined();
  });

  it("keeps the invariant: no page has a team different from its parent's", async () => {
    const res = await db.pool.query<{ n: string }>(
      `SELECT count(*) AS n FROM pages c JOIN pages p ON p.workspace_id = c.workspace_id AND p.id = c.parent_page_id
        WHERE c.workspace_id = $1 AND c.team_id <> p.team_id`,
      [world.workspaceId],
    );
    expect(Number(res.rows[0]?.n)).toBe(0);
  });
});
