import {
  CommentId,
  MentionId,
  NotificationId,
  PageId,
  TeamId,
  ThreadId,
  UserId,
  WorkspaceId,
  type NotificationPayload,
} from "@tn/core/contracts";
import { keyBetween } from "@tn/core/domain";
import { afterAll, describe, expect, it } from "vitest";
import { FIXED_NOW } from "../harness/clock.ts";
import { closeTestDb, getTestDb } from "../harness/db.ts";
import { newId } from "../../src/ids.ts";
import { createPagesHooks, createTeamDeleteHandler } from "../../src/modules/content/index.ts";
import { deleteTeamNotices } from "../../src/modules/notifications/index.ts";
import {
  createTestWorkspaces,
  seedMember,
  seedTeam,
  seedTeamMember,
  seedWorkspace,
  userCtx,
} from "../../src/modules/workspaces/test-helpers.ts";
import { createTeamService, ensurePersonalTeam } from "../../src/modules/workspaces/index.ts";

const db = getTestDb();
const w = createTestWorkspaces(db);
const pagesHooks = createPagesHooks({ reportError: () => undefined });
const accessEvents: Array<{ userId: string; workspaceId: WorkspaceId }> = [];
w.hooks.onAccessChanged(async (event) => {
  accessEvents.push(event);
});
w.hooks.onTeamDeleting(createTeamDeleteHandler());
w.hooks.onTeamDeleting(deleteTeamNotices());
w.hooks.onTeamDeleted((pageIds) => pagesHooks.emitPagesAccessChanged(pageIds));

const service = createTeamService({
  orm: db.orm,
  write: w.write,
  access: w.access,
  hooks: w.hooks,
  log: { error: () => undefined },
  newId,
});

interface TeamPages {
  root1: PageId;
  root2: PageId;
  trashed: PageId;
  dbPage: PageId;
  row: PageId;
}

async function insertPageRow(o: {
  workspaceId: WorkspaceId;
  teamId: TeamId;
  id: PageId;
  parentType: "team" | "collection" | "template";
  collectionId?: string;
  title: string;
  position: string;
  createdBy: UserId;
  trashedRootId?: PageId;
}): Promise<void> {
  const trashed = o.trashedRootId !== undefined;
  await db.pool.query(
    `INSERT INTO pages (id, workspace_id, team_id, parent_type, parent_page_id, collection_id, title, position,
      created_by, updated_by, created_at, updated_at, trashed_at, trashed_by, trashed_root_id)
     VALUES ($1,$2,$3,$4,NULL,$5,$6,$7,$8,$8,$9,$9,$10,$11,$12)`,
    [
      o.id,
      o.workspaceId,
      o.teamId,
      o.parentType,
      o.collectionId ?? null,
      o.title,
      o.position,
      o.createdBy,
      FIXED_NOW,
      trashed ? FIXED_NOW : null,
      trashed ? o.createdBy : null,
      o.trashedRootId ?? null,
    ],
  );
}

async function seedTeamPages(workspaceId: WorkspaceId, teamId: TeamId, ownerId: UserId): Promise<TeamPages> {
  const root1 = PageId.parse(newId());
  const root2 = PageId.parse(newId());
  const trashed = PageId.parse(newId());
  const dbPage = PageId.parse(newId());
  const row = PageId.parse(newId());
  const first = keyBetween(null, null);
  const second = keyBetween(first, null);
  await insertPageRow({ workspaceId, teamId, id: root1, parentType: "team", title: "One", position: first, createdBy: ownerId });
  await insertPageRow({ workspaceId, teamId, id: root2, parentType: "team", title: "Two", position: second, createdBy: ownerId });
  await insertPageRow({ workspaceId, teamId, id: trashed, parentType: "team", title: "Old", position: second, createdBy: ownerId, trashedRootId: trashed });
  await insertPageRow({ workspaceId, teamId, id: dbPage, parentType: "team", title: "Database", position: second, createdBy: ownerId });
  await db.pool.query(`INSERT INTO collections (workspace_id, id, created_by, created_at, updated_at) VALUES ($1,$2,$3,$4,$4)`, [
    workspaceId,
    dbPage,
    ownerId,
    FIXED_NOW,
  ]);
  await insertPageRow({ workspaceId, teamId, id: row, parentType: "collection", collectionId: dbPage, title: "Row", position: first, createdBy: ownerId });
  return { root1, root2, trashed, dbPage, row };
}

async function seedNotice(o: {
  workspaceId: WorkspaceId;
  teamId: TeamId;
  ownerId: UserId;
  pageId: PageId | null;
}): Promise<NotificationId> {
  const { workspaceId, teamId, ownerId, pageId } = o;
  const id = NotificationId.parse(newId());
  const payload: NotificationPayload =
    pageId === null
      ? { v: 1, type: "team_added", teamId, actorId: ownerId }
      : {
          v: 1,
          type: "mention",
          pageId,
          blockId: null,
          commentId: CommentId.parse(newId()),
          threadId: ThreadId.parse(newId()),
          mentionId: MentionId.parse(newId()),
          actorId: ownerId,
        };
  await db.pool.query(
    `INSERT INTO notifications (id, workspace_id, user_id, page_id, team_id, type, payload, dedupe_key, created_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [id, workspaceId, ownerId, pageId, teamId, payload.type, JSON.stringify(payload), `notice:${id}`, FIXED_NOW],
  );
  return id;
}

async function teamIdOfPage(pageId: PageId): Promise<{ teamId: string; trashedRootId: string | null }> {
  const row = await db.pool.query<{ team_id: string; trashed_root_id: string | null }>(
    `SELECT team_id, trashed_root_id FROM pages WHERE id = $1`,
    [pageId],
  );
  return { teamId: row.rows[0]?.team_id ?? "", trashedRootId: row.rows[0]?.trashed_root_id ?? null };
}

afterAll(async () => {
  await closeTestDb();
});

describe("teamspace delete", () => {
  it("move: live roots append to the target, rows and trashed pages move too", async () => {
    const ws = await seedWorkspace(db);
    const source = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Source", visibility: "open" });
    const target = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Target", visibility: "open" });
    await seedTeamMember(db, { workspaceId: ws.workspaceId, teamId: source, userId: ws.userId, role: "owner" });
    await seedTeamMember(db, { workspaceId: ws.workspaceId, teamId: target, userId: ws.userId, role: "member" });
    const seeded = await seedTeamPages(ws.workspaceId, source, ws.userId);
    const targetRoot = PageId.parse(newId());
    await insertPageRow({ workspaceId: ws.workspaceId, teamId: target, id: targetRoot, parentType: "team", title: "Existing", position: keyBetween(null, null), createdBy: ws.userId });

    accessEvents.length = 0;
    await service.remove(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
      teamId: source,
      pages: "move",
      targetTeamId: target,
    });

    for (const pageId of [seeded.root1, seeded.root2, seeded.trashed, seeded.dbPage, seeded.row]) {
      expect((await teamIdOfPage(pageId)).teamId).toBe(target);
    }
    expect((await teamIdOfPage(seeded.trashed)).trashedRootId).toBe(seeded.trashed);
    const order = await db.pool.query<{ id: string }>(
      `SELECT id FROM pages WHERE workspace_id = $1 AND team_id = $2 AND parent_type = 'team'
        AND trashed_at IS NULL ORDER BY position, id`,
      [ws.workspaceId, target],
    );
    expect(order.rows.map((row) => row.id)).toEqual([targetRoot, seeded.root1, seeded.root2, seeded.dbPage]);
    expect(accessEvents.map((event) => event.userId)).toContain(ws.userId);
  });

  it("trash: pages go to the actor's Trash; a former team member loses access; team notices go", async () => {
    const ws = await seedWorkspace(db);
    const source = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Trash me", visibility: "open" });
    await seedTeamMember(db, { workspaceId: ws.workspaceId, teamId: source, userId: ws.userId, role: "owner" });
    const former = await seedMember(db, { workspaceId: ws.workspaceId, role: "member" });
    await seedTeamMember(db, { workspaceId: ws.workspaceId, teamId: source, userId: former.userId, role: "member" });
    const seeded = await seedTeamPages(ws.workspaceId, source, ws.userId);
    const teamNotice = await seedNotice({ workspaceId: ws.workspaceId, teamId: source, ownerId: ws.userId, pageId: null });
    const pageNotice = await seedNotice({ workspaceId: ws.workspaceId, teamId: source, ownerId: ws.userId, pageId: seeded.root1 });

    await service.remove(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
      teamId: source,
      pages: "trash",
    });

    const personal = await db.pool.query<{ id: string }>(
      `SELECT id FROM teams WHERE workspace_id = $1 AND kind = 'personal' AND owner_user_id = $2`,
      [ws.workspaceId, ws.userId],
    );
    const personalTeamId = TeamId.parse(personal.rows[0]?.id ?? "");
    for (const pageId of [seeded.root1, seeded.root2, seeded.dbPage]) {
      expect((await teamIdOfPage(pageId)).teamId).toBe(personalTeamId);
    }
    expect((await teamIdOfPage(seeded.root1)).trashedRootId).toBe(seeded.root1);

    const formerTeams = await w.access.readablePageTeamIds({ userId: former.userId, workspaceId: ws.workspaceId });
    expect(formerTeams).not.toContain(personalTeamId);
    const actorTeams = await w.access.readablePageTeamIds({ userId: ws.userId, workspaceId: ws.workspaceId });
    expect(actorTeams).toContain(personalTeamId);

    const gone = await db.pool.query(`SELECT 1 FROM notifications WHERE id = $1`, [teamNotice]);
    expect(gone.rows).toEqual([]);
    const kept = await db.pool.query(`SELECT 1 FROM notifications WHERE id = $1`, [pageNotice]);
    expect(kept.rows).toHaveLength(1);
  });

  it("403 for the default team and for a personal team", async () => {
    const ws = await seedWorkspace(db);
    await expect(
      service.remove(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
        teamId: ws.teamId,
        pages: "trash",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    const personalTeamId = await ensurePersonalTeam(
      { orm: db.orm, write: w.write, newId, now: () => FIXED_NOW },
      ws.workspaceId,
      ws.userId,
    );
    await expect(
      service.remove(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
        teamId: personalTeamId,
        pages: "trash",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("404 for a private team the caller cannot read", async () => {
    const ws = await seedWorkspace(db);
    const privateTeam = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Secret", visibility: "private" });
    await expect(
      service.remove(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
        teamId: privateTeam,
        pages: "trash",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("404 when moving into another member's personal team; 400 into the caller's own", async () => {
    const ws = await seedWorkspace(db);
    const source = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Source", visibility: "open" });
    await seedTeamMember(db, { workspaceId: ws.workspaceId, teamId: source, userId: ws.userId, role: "owner" });
    const other = await seedMember(db, { workspaceId: ws.workspaceId, role: "member" });
    const ensureDeps = { orm: db.orm, write: w.write, newId, now: () => FIXED_NOW };
    const othersPersonal = await ensurePersonalTeam(ensureDeps, ws.workspaceId, other.userId);
    const ownPersonal = await ensurePersonalTeam(ensureDeps, ws.workspaceId, ws.userId);
    const ctx = userCtx({ userId: ws.userId, workspaceId: ws.workspaceId });
    await expect(
      service.remove(ctx, { teamId: source, pages: "move", targetTeamId: othersPersonal }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      service.remove(ctx, { teamId: source, pages: "move", targetTeamId: ownPersonal }),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  });
});
