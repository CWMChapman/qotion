import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CollectionId,
  PageId,
  PropertyId,
  RowId,
  TeamId,
  UserId,
  storedRowCreated,
  storedRowUpdated,
} from "@tn/core/contracts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { seedCollection, seedRows } from "../../../../test/harness/seed-database.ts";
import { scoped, scopedRead } from "../../../db/scoped.ts";
import { runInTx } from "../../../db/tx.ts";
import { pageDocs } from "../docs/tables.ts";
import { seedUser } from "../../identity/test-helpers.ts";
import { seedTeam, seedTeamMember, userCtx } from "../../workspaces/test-helpers.ts";
import { moveSubtree, readDbTeamForShare } from "./repo.ts";
import { purgeExpiredTrash, TRASH_RETENTION_MS } from "./purge-job.ts";
import { pages } from "./tables.ts";
import { createTestPages, seedPagesWorld } from "./test-helpers.ts";
import * as Y from "yjs";

const db = getTestDb();
const t = createTestPages(db);
const { service } = t;

type World = Awaited<ReturnType<typeof seedPagesWorld>>;
let world: World;
let privateTeamId: TeamId;
let readerId: UserId;

beforeAll(async () => {
  world = await seedPagesWorld(db);
  privateTeamId = await seedTeam(db, { workspaceId: world.workspaceId, name: "Private", visibility: "private" });
  await seedTeamMember(db, { workspaceId: world.workspaceId, teamId: privateTeamId, userId: world.ownerId, role: "owner" });
  const reader = await seedUser(db, { email: `reader-${randomUUID()}@example.test`, name: "Reader" });
  readerId = reader.id;
  await db.pool.query(
    `INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member') ON CONFLICT DO NOTHING`,
    [world.workspaceId, readerId],
  );
});

afterAll(async () => {
  await closeTestDb();
});

const DAY_MS = 24 * 60 * 60 * 1000;
const owner = (now: Date = FIXED_NOW) => userCtx({ userId: world.ownerId, workspaceId: world.workspaceId, now });
const purgeDeps = () => ({ pool: db.pool, now: () => FIXED_NOW, hooks: t.hooks });

async function pageRow(id: string) {
  const res = await db.pool.query<{
    id: string;
    team_id: string;
    parent_type: string;
    parent_page_id: string | null;
    collection_id: string | null;
    trashed_at: Date | null;
    trashed_root_id: string | null;
  }>(
    `SELECT id, team_id, parent_type, parent_page_id, collection_id, trashed_at, trashed_root_id
       FROM pages WHERE id = $1`,
    [id],
  );
  return res.rows[0];
}

async function seedRowActivity(o: {
  targetId: RowId;
  collectionId: CollectionId;
  teamId: TeamId;
  titleId: PropertyId;
}) {
  const { targetId, collectionId, teamId, titleId } = o;
  const created = storedRowCreated(teamId, {
    collectionId,
    rowId: targetId,
    version: 1,
    row: {
      id: targetId,
      collectionId,
      title: "Secret Row",
      props: { [titleId]: [{ text: "Secret Row" }] },
      position: "a0",
      version: 1,
      createdAt: FIXED_NOW.toISOString(),
      createdBy: world.ownerId,
      updatedAt: FIXED_NOW.toISOString(),
      updatedBy: world.ownerId,
    },
  });
  const updated = storedRowUpdated(teamId, {
    collectionId,
    rowId: targetId,
    version: 2,
    changed: { [titleId]: [{ text: "Secret Row 2" }] },
  });
  for (const [idx, ev] of [created, updated].entries()) {
    await db.pool.query(
      `INSERT INTO activity
         (id, seq, workspace_id, team_id, actor_id, actor_kind, client_mutation_id, verb, target_type, target_id, event, diff, request_id, at)
       VALUES ($1, $2, $3, $4, $5, 'user', $6, $7, 'row', $8, $9::jsonb, $10::jsonb, $11, $12)`,
      [
        randomUUID(),
        Math.floor(Math.random() * 1_000_000_000) + idx + 1,
        world.workspaceId,
        teamId,
        world.ownerId,
        randomUUID(),
        idx === 0 ? "row.create" : "row.update",
        targetId,
        JSON.stringify(ev),
        JSON.stringify({ v: 1, changed: [titleId] }),
        randomUUID(),
        FIXED_NOW,
      ],
    );
  }
}

describe("pages/rows-cascade", () => {
  it("trash, restore, move team cascade, and listTree exclusion", async () => {
    const s = scopedRead(db.orm, world.workspaceId);
    const seeded = await seedCollection(s, { teamId: world.teamId, createdBy: world.ownerId });
    const rowIds = await seedRows(s, seeded.collection, 2);
    const dbPageId = PageId.parse(seeded.collection);

    // listTree excludes rows
    const tree = await service.getTree(owner(), undefined);
    const treeIds = new Set(tree.pages.map((p) => p.id));
    expect(treeIds.has(dbPageId)).toBe(true);
    for (const r of rowIds) expect(treeIds.has(PageId.parse(r))).toBe(false);

    // trash DB page -> rows trashed in same group
    const { trashedIds } = await service.trash(owner(), { pageId: dbPageId });
    expect(new Set(trashedIds)).toEqual(new Set([dbPageId, ...rowIds]));
    for (const r of rowIds) {
      expect((await pageRow(r))?.trashed_root_id).toBe(dbPageId);
    }

    // restore DB page -> rows back
    const restored = await service.restore(owner(), { pageId: dbPageId });
    expect(new Set(restored.restoredIds)).toEqual(new Set([dbPageId, ...rowIds]));
    for (const r of rowIds) {
      expect((await pageRow(r))?.trashed_at).toBeNull();
    }

    // move DB page open team -> private team -> every row's team_id = private team
    await service.move(owner(), { pageId: dbPageId, teamId: privateTeamId, parentPageId: null, afterId: null });
    expect((await pageRow(dbPageId))?.team_id).toBe(privateTeamId);
    for (const r of rowIds) {
      expect((await pageRow(r))?.team_id).toBe(privateTeamId);
    }
  });

  it("purge and deleteForever delete younger trashed rows with their collection without detaching", async () => {
    const s = scopedRead(db.orm, world.workspaceId);
    const seeded = await seedCollection(s, { teamId: world.teamId, createdBy: world.ownerId });
    const [rowId] = await seedRows(s, seeded.collection, 1);
    const dbPageId = PageId.parse(seeded.collection);

    // Trash row R at t0 + 10 days (younger), then trash DB page D at t0 - 31 days (expired)
    const expiredAt = new Date(FIXED_NOW.getTime() - TRASH_RETENTION_MS - DAY_MS);
    const youngerAt = new Date(FIXED_NOW.getTime() - DAY_MS);
    await service.trash(owner(youngerAt), { pageId: PageId.parse(rowId!) });
    await service.trash(owner(expiredAt), { pageId: dbPageId });

    const purged = await purgeExpiredTrash(purgeDeps(), { now: FIXED_NOW });
    expect(purged).toContain(dbPageId);
    expect(purged).toContain(PageId.parse(rowId!));
    expect(await pageRow(dbPageId)).toBeUndefined();
    expect(await pageRow(rowId!)).toBeUndefined();
    const colRes = await db.pool.query(`SELECT id FROM collections WHERE id = $1`, [seeded.collection]);
    expect(colRes.rows).toHaveLength(0);
  });

  it("restore row rules: 409 PAGE_TRASHED when DB trashed, original when live, FORBIDDEN for non-writer", async () => {
    const closedTeam = await seedTeam(db, { workspaceId: world.workspaceId, name: "Closed", visibility: "closed" });
    await seedTeamMember(db, { workspaceId: world.workspaceId, teamId: closedTeam, userId: world.ownerId, role: "owner" });

    const s = scopedRead(db.orm, world.workspaceId);
    const seeded = await seedCollection(s, { teamId: closedTeam, createdBy: world.ownerId });
    const [rowId] = await seedRows(s, seeded.collection, 1);
    const dbPageId = PageId.parse(seeded.collection);
    const rowPageId = PageId.parse(rowId!);

    // Trash row, then trash DB
    await service.trash(owner(), { pageId: rowPageId });
    await service.trash(owner(), { pageId: dbPageId });

    // Restore row while DB is trashed -> 409 PAGE_TRASHED (PARENT_TRASHED)
    await expect(service.restore(owner(), { pageId: rowPageId })).rejects.toMatchObject({
      code: "PAGE_TRASHED",
      details: { reason: "PARENT_TRASHED" },
    });
    expect((await pageRow(rowPageId))?.trashed_at).not.toBeNull();

    // Restore DB -> both DB and row are live? Wait: row was in its own trash group, so row stays trashed!
    await service.restore(owner(), { pageId: dbPageId });
    expect((await pageRow(dbPageId))?.trashed_at).toBeNull();
    expect((await pageRow(rowPageId))?.trashed_at).not.toBeNull();

    // Non-writer (read-only agent) -> FORBIDDEN
    const readOnlyCtx = {
      ...owner(),
      actor: { kind: "agent" as const, userId: world.ownerId, scope: "read" as const, clientId: "test-agent" },
    };
    await expect(service.restore(readOnlyCtx, { pageId: rowPageId })).rejects.toMatchObject({ code: "FORBIDDEN" });

    // Owner restores row while DB is live -> back in collection
    const res = await service.restore(owner(), { pageId: rowPageId });
    expect(res.restoredTo).toBe("original");
    const r = await pageRow(rowPageId);
    expect(r?.trashed_at).toBeNull();
    expect(r?.parent_type).toBe("collection");
    expect(r?.collection_id).toBe(seeded.collection);
    expect(r?.team_id).toBe(closedTeam);
  });

  it("redacts changed and row from stored row.created/row.updated activity on deleteForever and purge", async () => {
    const s = scopedRead(db.orm, world.workspaceId);
    const seeded = await seedCollection(s, { teamId: world.teamId, createdBy: world.ownerId });
    const [r1, r2, otherRow] = await seedRows(s, seeded.collection, 3);
    const otherDb = await seedCollection(s, { teamId: world.teamId, createdBy: world.ownerId });
    const [untouchedRow] = await seedRows(s, otherDb.collection, 1);

    await seedRowActivity({ targetId: r1!, collectionId: seeded.collection, teamId: world.teamId, titleId: seeded.titleId });
    await seedRowActivity({ targetId: r2!, collectionId: seeded.collection, teamId: world.teamId, titleId: seeded.titleId });
    await seedRowActivity({ targetId: otherRow!, collectionId: seeded.collection, teamId: world.teamId, titleId: seeded.titleId });
    await seedRowActivity({ targetId: untouchedRow!, collectionId: otherDb.collection, teamId: world.teamId, titleId: otherDb.titleId });

    // Delete single row r1 forever
    await service.trash(owner(), { pageId: PageId.parse(r1!) });
    await service.deleteForever(owner(), { pageId: PageId.parse(r1!) });

    const r1Events = await db.pool.query<{ event: Record<string, unknown> }>(
      `SELECT event FROM activity WHERE workspace_id = $1 AND target_id = $2 AND verb IN ('row.create', 'row.update')`,
      [world.workspaceId, r1],
    );
    expect(r1Events.rows).toHaveLength(2);
    for (const row of r1Events.rows) {
      expect(row.event["row"]).toBeUndefined();
      expect(row.event["changed"]).toBeUndefined();
      if (row.event["event"] === "row.updated") {
        expect(row.event["changedIds"]).toEqual([seeded.titleId]);
      }
    }

    // Purge whole DB D (r2 + otherRow)
    const expiredAt = new Date(FIXED_NOW.getTime() - TRASH_RETENTION_MS - DAY_MS);
    await service.trash(owner(expiredAt), { pageId: PageId.parse(seeded.collection) });
    await purgeExpiredTrash(purgeDeps(), { now: FIXED_NOW });

    for (const deletedId of [r2!, otherRow!]) {
      const evs = await db.pool.query<{ event: Record<string, unknown> }>(
        `SELECT event FROM activity WHERE workspace_id = $1 AND target_id = $2`,
        [world.workspaceId, deletedId],
      );
      for (const row of evs.rows) {
        expect(row.event["row"]).toBeUndefined();
        expect(row.event["changed"]).toBeUndefined();
      }
    }

    // Untouched row's activity still has row/changed
    const untouched = await db.pool.query<{ event: Record<string, unknown> }>(
      `SELECT event FROM activity WHERE workspace_id = $1 AND target_id = $2`,
      [world.workspaceId, untouchedRow],
    );
    expect(untouched.rows.some((r) => r.event["row"] !== undefined)).toBe(true);
    expect(untouched.rows.some((r) => r.event["changed"] !== undefined)).toBe(true);
  });

  it("forbids moving a row or moving a page under a row, and never updates collection_id", async () => {
    const s = scopedRead(db.orm, world.workspaceId);
    const seeded = await seedCollection(s, { teamId: world.teamId, createdBy: world.ownerId });
    const [rowId] = await seedRows(s, seeded.collection, 1);
    const { page: normalPage } = await service.create(owner(), {
      teamId: world.teamId,
      parentPageId: null,
      afterId: null,
      title: "Normal",
    });

    await expect(
      service.move(owner(), {
        pageId: PageId.parse(rowId!),
        teamId: world.teamId,
        parentPageId: null,
        afterId: null,
      }),
    ).rejects.toMatchObject({ code: "INVALID_PARENT" });

    await expect(
      service.move(owner(), {
        pageId: normalPage.id,
        teamId: world.teamId,
        parentPageId: PageId.parse(rowId!),
        afterId: null,
      }),
    ).rejects.toMatchObject({ code: "INVALID_PARENT" });

    // Grep test over modules/content/** ensuring no code path updates collection_id after insert
    const contentDir = path.resolve(import.meta.dirname, "..");
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.isFile() && entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts")) {
          const text = fs.readFileSync(full, "utf8");
          // Drizzle `.set({ ... collectionId ... })` object literal. `[^}$]` stops at the first `}` or `${`,
          // so a collectionId mentioned inside a later SQL template (e.g. a sweptAt subquery) does not count.
          // Known gap: `onConflictDoUpdate({ set: {...} })` clauses are not covered by this pattern.
          if (/\.set\(\{[^}$]*\bcollectionId\s*[:,}]/.test(text) || /SET[^;]*collection_id\s*=/.test(text)) {
            offenders.push(path.relative(contentDir, full));
          }
        }
      }
    };
    walk(contentDir);
    expect(offenders).toEqual([]);
  });

  it("maintains tree and row invariants across the database", async () => {
    const badParentTeam = await db.pool.query(
      `SELECT c.id FROM pages c JOIN pages p ON p.workspace_id = c.workspace_id AND p.id = c.parent_page_id
        WHERE c.workspace_id = $1 AND c.team_id <> p.team_id`,
      [world.workspaceId],
    );
    expect(badParentTeam.rows).toHaveLength(0);

    const badRowTeam = await db.pool.query(
      `SELECT r.id FROM pages r JOIN pages d ON d.workspace_id = r.workspace_id AND d.id = r.collection_id
        WHERE r.workspace_id = $1 AND r.team_id <> d.team_id`,
      [world.workspaceId],
    );
    expect(badRowTeam.rows).toHaveLength(0);

    const badRowTrash = await db.pool.query(
      `SELECT r.id FROM pages r JOIN pages d ON d.workspace_id = r.workspace_id AND d.id = r.collection_id
        WHERE r.workspace_id = $1 AND r.parent_type = 'collection'
          AND NOT (d.trashed_at IS NULL OR (r.trashed_root_id IS NOT NULL AND r.trashed_root_id = d.trashed_root_id))`,
      [world.workspaceId],
    );
    expect(badRowTrash.rows).toHaveLength(0);
  });

  it("concurrency: row create reading DB team FOR SHARE racing moveSubtree keeps row team_id = DB team_id", async () => {
    const s = scopedRead(db.orm, world.workspaceId);
    const seeded = await seedCollection(s, { teamId: world.teamId, createdBy: world.ownerId });
    const dbPageId = PageId.parse(seeded.collection);
    const newRowId = RowId.parse(randomUUID());

    const rowCreate = runInTx(db.pool, async (tx) => {
      const sc = scoped(tx, world.workspaceId);
      const dbTeam = await readDbTeamForShare(sc, seeded.collection);
      if (dbTeam === null) throw new Error("DB missing");
      await sc.tx.orm.insert(pages).values({
        id: newRowId,
        workspaceId: world.workspaceId,
        teamId: dbTeam,
        parentType: "collection",
        parentPageId: null,
        collectionId: seeded.collection,
        title: "Raced row",
        position: "a0",
        createdBy: world.ownerId,
        updatedBy: world.ownerId,
      });
      await sc.tx.orm.insert(pageDocs).values({
        pageId: PageId.parse(newRowId),
        workspaceId: world.workspaceId,
        ydoc: Buffer.from(Y.encodeStateAsUpdate(new Y.Doc())),
      });
    });

    const moveDb = runInTx(db.pool, async (tx) => {
      const sc = scoped(tx, world.workspaceId);
      await moveSubtree(sc, {
        rootId: dbPageId,
        ids: [dbPageId],
        teamId: privateTeamId,
        placement: { parentType: "team", parentPageId: null, position: "z0" },
        updatedBy: world.ownerId,
        at: FIXED_NOW,
      });
    });

    await Promise.all([rowCreate, moveDb]);
    const finalDb = await pageRow(dbPageId);
    const finalRow = await pageRow(newRowId);
    expect(finalRow?.team_id).toBe(finalDb?.team_id);
  });
});
