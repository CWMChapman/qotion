import type { PageId, TeamId, UserId, WorkspaceId } from "@tn/core/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { seedPage } from "../../../../test/harness/content.ts";
import { systemCtx } from "../../../db/ctx.ts";
import { newId } from "../../../ids.ts";
import { seedDocState } from "../docs/seed.ts";
import { assertEveryMethodIsOp } from "../../workspaces/index.ts";
import { seedTeam, seedTeamMember, seedWorkspace, userCtx } from "../../workspaces/test-helpers.ts";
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

const asOwner = (w: World = world, clientMutationId?: string) =>
  userCtx({ userId: w.ownerId, workspaceId: w.workspaceId, ...(clientMutationId === undefined ? {} : { clientMutationId }) });
const asMember = () => userCtx({ userId: world.memberId, workspaceId: world.workspaceId });
const sysCtx = (workspaceId: WorkspaceId = world.workspaceId) =>
  systemCtx({ workspaceId, requestId: "req-system", now: FIXED_NOW, newId });

async function createPage(teamId: TeamId, parentPageId: PageId | null = null, title = "P"): Promise<PageId> {
  const { page } = await service.create(asOwner(), { teamId, parentPageId, afterId: null, title });
  return page.id;
}

async function row<T>(sql: string, params: unknown[]): Promise<T[]> {
  return (await db.pool.query(sql, params)).rows;
}

describe("create", () => {
  it("writes the page, its seeded body, the activity row with team_id and stored event, then publishes on the bus", async () => {
    const before = t.messages.length;
    const { page } = await service.create(asOwner(), { teamId: world.teamId, parentPageId: null, afterId: null, title: "Roadmap" });

    expect(page).toMatchObject({ title: "Roadmap", teamId: world.teamId, parentType: "team", parentPageId: null, version: 1 });
    const [doc] = await row<{ ydoc: Buffer }>(`SELECT ydoc FROM page_docs WHERE page_id = $1`, [page.id]);
    expect(new Uint8Array(doc?.ydoc ?? [])).toEqual(new Uint8Array(seedDocState()));

    const [act] = await row<{ verb: string; team_id: string; seq: number; event: Record<string, unknown>; actor_kind: string }>(
      `SELECT verb, team_id, seq, event, actor_kind FROM activity WHERE target_id = $1`,
      [page.id],
    );
    expect(act).toMatchObject({ verb: "page.created", team_id: world.teamId, actor_kind: "user" });
    expect(act?.event).toMatchObject({ v: 1, event: "page.created", teamId: world.teamId, pageId: page.id, title: "Roadmap" });

    const published = t.messages.slice(before);
    expect(published).toHaveLength(1);
    expect(published[0]).toMatchObject({ seq: Number(act?.seq), teamId: world.teamId, targetId: page.id, verb: "page.created", event: null });
  });

  it("orders siblings by afterId: first, after a page, between two", async () => {
    const a = await createPage(world.teamId);
    const b = await service.create(asOwner(), { teamId: world.teamId, parentPageId: null, afterId: a });
    const first = await service.create(asOwner(), { teamId: world.teamId, parentPageId: null, afterId: null });
    const mid = await service.create(asOwner(), { teamId: world.teamId, parentPageId: null, afterId: a });
    const tree = await service.getTree(asOwner(), undefined);
    const order = tree.pages.filter((p) => [a, b.page.id, first.page.id, mid.page.id].includes(p.id)).map((p) => p.id);
    expect(order.indexOf(first.page.id)).toBeLessThan(order.indexOf(a));
    expect(order).toEqual([...order].sort((x, y) => positionOf(tree, x).localeCompare(positionOf(tree, y), "en")));
    expect(order.indexOf(a)).toBeLessThan(order.indexOf(mid.page.id));
    expect(order.indexOf(mid.page.id)).toBeLessThan(order.indexOf(b.page.id));
  });

  it("replays the same clientMutationId as one row and the same page", async () => {
    const input = { teamId: world.teamId, parentPageId: null, afterId: null, title: "Once" };
    const first = await service.create(asOwner(world, "mutation-create-1"), input);
    const second = await service.create(asOwner(world, "mutation-create-1"), input);
    expect(second.page.id).toBe(first.page.id);
    const rows = await row(`SELECT id FROM pages WHERE workspace_id = $1 AND title = 'Once'`, [world.workspaceId]);
    expect(rows).toHaveLength(1);
    expect(await row(`SELECT 1 FROM activity WHERE client_mutation_id = 'mutation-create-1' AND workspace_id = $1`, [world.workspaceId])).toHaveLength(1);
  });

  it("reusing a mutation id for another write is IDEMPOTENCY_CONFLICT", async () => {
    const page = await createPage(world.teamId);
    await service.create(asOwner(world, "mutation-conflict"), { teamId: world.teamId, parentPageId: null, afterId: null });
    await expect(service.patch(asOwner(world, "mutation-conflict"), { pageId: page, title: "x" })).rejects.toMatchObject({
      code: "IDEMPOTENCY_CONFLICT",
    });
  });

  it("a team that differs from the parent's team is INVALID_PARENT", async () => {
    const parent = await createPage(world.teamId);
    await expect(
      service.create(asOwner(), { teamId: world.privateTeamId, parentPageId: parent, afterId: null }),
    ).rejects.toMatchObject({ code: "INVALID_PARENT" });
  });

  it("a trashed parent is INVALID_PARENT", async () => {
    const parent = await createPage(world.teamId);
    await service.trash(asOwner(), { pageId: parent });
    await expect(
      service.create(asOwner(), { teamId: world.teamId, parentPageId: parent, afterId: null }),
    ).rejects.toMatchObject({ code: "INVALID_PARENT" });
  });

  it("a parent in another workspace is 404", async () => {
    const other = await seedWorkspace(db);
    const foreign = await seedPage(db.orm, { workspaceId: other.workspaceId, teamId: other.teamId, createdBy: other.userId });
    await expect(
      service.create(asOwner(), { teamId: world.teamId, parentPageId: foreign, afterId: null }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("a private team the caller is not in is 404, for create and get", async () => {
    await expect(
      service.create(asMember(), { teamId: world.privateTeamId, parentPageId: null, afterId: null }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    const secret = await createPage(world.privateTeamId);
    await expect(service.get(asMember(), { pageId: secret })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const child = await createPage(world.privateTeamId, secret);
    await expect(
      service.create(asMember(), { teamId: world.privateTeamId, parentPageId: child, afterId: null }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("an afterId the caller cannot see, or that is not a sibling, is 404", async () => {
    const secret = await createPage(world.privateTeamId);
    await expect(
      service.create(asMember(), { teamId: world.teamId, parentPageId: null, afterId: secret }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    const parent = await createPage(world.teamId);
    const elsewhere = await createPage(world.teamId);
    await expect(
      service.create(asOwner(), { teamId: world.teamId, parentPageId: parent, afterId: elsewhere }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

function positionOf(tree: Awaited<ReturnType<typeof service.getTree>>, id: PageId): string {
  return tree.pages.find((p) => p.id === id)?.position ?? "";
}

describe("get, getTree, patch", () => {
  it("get returns the breadcrumbs root first (ending with the page) and canEdit", async () => {
    const root = await createPage(world.teamId, null, "Root");
    const child = await createPage(world.teamId, root, "Child");
    const detail = await service.get(asOwner(), { pageId: child });
    expect(detail.breadcrumbs).toEqual([
      { id: root, title: "Root" },
      { id: child, title: "Child" },
    ]);
    expect(detail.canEdit).toBe(true);
  });

  it("the tree omits pages and teams of a private team the caller is not in", async () => {
    const secret = await createPage(world.privateTeamId, null, "Hidden");
    const open = await createPage(world.teamId, null, "Shown");
    const asMemberTree = await service.getTree(asMember(), undefined);
    expect(asMemberTree.pages.map((p) => p.id)).toContain(open);
    expect(asMemberTree.pages.map((p) => p.id)).not.toContain(secret);
    expect(asMemberTree.teams.map((tm) => tm.id)).not.toContain(world.privateTeamId);
    const ownerTree = await service.getTree(asOwner(), undefined);
    expect(ownerTree.pages.map((p) => p.id)).toContain(secret);
    expect(ownerTree.teams.map((tm) => tm.id)).toContain(world.privateTeamId);
  });

  it("the tree has no pages or team ref of an open team the caller has not joined; a member's tree does", async () => {
    const openTeam = await seedTeam(db, { workspaceId: world.workspaceId, name: "Open unjoined", visibility: "open" });
    await seedTeamMember(db, { workspaceId: world.workspaceId, teamId: openTeam, userId: world.ownerId, role: "owner" });
    const pageId = await createPage(openTeam, null, "Open page");

    const outsider = await service.getTree(asMember(), undefined);
    expect(outsider.pages.map((p) => p.id)).not.toContain(pageId);
    expect(outsider.teams.map((tm) => tm.id)).not.toContain(openTeam);
    await expect(service.get(asMember(), { pageId })).resolves.toMatchObject({ page: { id: pageId } });
    const joined = await service.getTree(asOwner(), undefined);
    expect(joined.pages.map((p) => p.id)).toContain(pageId);
    expect(joined.teams.map((tm) => tm.id)).toContain(openTeam);
  });

  it("patch bumps the version, stores page.updated, and rejects a stale If-Match or a trashed page", async () => {
    const id = await createPage(world.teamId, null, "Old");
    const { page } = await service.patch(asOwner(), { pageId: id, title: "New", icon: "x" });
    expect(page).toMatchObject({ title: "New", icon: "x", version: 2 });
    await expect(service.patch(asOwner(), { pageId: id, title: "Z", ifMatch: 1 })).rejects.toMatchObject({ code: "STALE_VERSION" });
    const ok = await service.patch(asOwner(), { pageId: id, title: "Z", ifMatch: 2 });
    expect(ok.page.version).toBe(3);
    const [act] = await row<{ event: Record<string, unknown> }>(
      `SELECT event FROM activity WHERE target_id = $1 AND verb = 'page.updated' ORDER BY seq DESC LIMIT 1`,
      [id],
    );
    expect(act?.event).toMatchObject({ event: "page.updated", version: 3, changed: { title: "Z" } });
    await service.trash(asOwner(), { pageId: id });
    await expect(service.patch(asOwner(), { pageId: id, title: "Q" })).rejects.toMatchObject({ code: "PAGE_TRASHED" });
  });
});

describe("move", () => {
  it("a cycle is INVALID_PARENT", async () => {
    const a = await createPage(world.teamId);
    const b = await createPage(world.teamId, a);
    await expect(
      service.move(asOwner(), { pageId: a, teamId: world.teamId, parentPageId: b, afterId: null }),
    ).rejects.toMatchObject({ code: "INVALID_PARENT" });
    await expect(
      service.move(asOwner(), { pageId: a, teamId: world.teamId, parentPageId: a, afterId: null }),
    ).rejects.toMatchObject({ code: "INVALID_PARENT" });
  });

  it("a database, full-page or inline, refuses a moved page as INVALID_PARENT", async () => {
    const database = await createPage(world.teamId);
    await db.pool.query(`INSERT INTO collections (id, workspace_id, created_by) VALUES ($1, $2, $3)`, [database, world.workspaceId, world.ownerId]);
    const page = await createPage(world.teamId);
    await expect(
      service.move(asOwner(), { pageId: page, teamId: world.teamId, parentPageId: database, afterId: null }),
    ).rejects.toMatchObject({ code: "INVALID_PARENT" });
  });

  it("moving a parent into a team restamps every descendant and stores fromTeamId", async () => {
    const parent = await createPage(world.teamId);
    const child = await createPage(world.teamId, parent);
    const grandchild = await createPage(world.teamId, child);
    const { page, movedIds } = await service.move(asOwner(), {
      pageId: parent,
      teamId: world.privateTeamId,
      parentPageId: null,
      afterId: null,
    });
    expect(page.teamId).toBe(world.privateTeamId);
    expect(new Set(movedIds)).toEqual(new Set([parent, child, grandchild]));
    const rows = await row<{ team_id: string }>(`SELECT team_id FROM pages WHERE id = ANY($1)`, [[parent, child, grandchild]]);
    expect(rows.map((r) => r.team_id)).toEqual([world.privateTeamId, world.privateTeamId, world.privateTeamId]);
    const [act] = await row<{ team_id: string; from_team_id: string; event: Record<string, unknown> }>(
      `SELECT team_id, from_team_id, event FROM activity WHERE target_id = $1 AND verb = 'page.moved'`,
      [parent],
    );
    expect(act).toMatchObject({ team_id: world.privateTeamId, from_team_id: world.teamId });
    expect(act?.event).toMatchObject({ event: "page.moved", teamId: world.privateTeamId, fromTeamId: world.teamId });
    expect(t.hookCalls.at(-1)).toEqual(movedIds);
  });

  it("moving into a destination team the caller cannot see is 404", async () => {
    const page = await createPage(world.teamId);
    await expect(
      service.move(asMember(), { pageId: page, teamId: world.privateTeamId, parentPageId: null, afterId: null }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("moving a trashed page is PAGE_TRASHED and moving after itself is 404", async () => {
    const page = await createPage(world.teamId);
    await expect(
      service.move(asOwner(), { pageId: page, teamId: world.teamId, parentPageId: null, afterId: page }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await service.trash(asOwner(), { pageId: page });
    await expect(
      service.move(asOwner(), { pageId: page, teamId: world.teamId, parentPageId: null, afterId: null }),
    ).rejects.toMatchObject({ code: "PAGE_TRASHED" });
  });

  it("a replayed move returns the same moved ids", async () => {
    const parent = await createPage(world.teamId);
    const child = await createPage(world.teamId, parent);
    const input = { pageId: parent, teamId: world.teamId, parentPageId: null, afterId: null };
    const first = await service.move(asOwner(world, "mutation-move-1"), input);
    const second = await service.move(asOwner(world, "mutation-move-1"), input);
    expect(second.movedIds).toEqual(first.movedIds);
    expect(first.movedIds).toContain(child);
  });
});

describe("permissions and the system ctx", () => {
  it("every service method is an op", () => {
    expect(() => assertEveryMethodIsOp(service)).not.toThrow();
  });

  it("a system ctx is refused by create, patch, move, deleteForever, get, getTree and listTrash", async () => {
    const page = await createPage(world.teamId);
    const s = sysCtx();
    const forbidden = { code: "FORBIDDEN" };
    await expect(service.create(s, { teamId: world.teamId, parentPageId: null, afterId: null })).rejects.toMatchObject(forbidden);
    await expect(service.patch(s, { pageId: page, title: "x" })).rejects.toMatchObject(forbidden);
    await expect(
      service.move(s, { pageId: page, teamId: world.teamId, parentPageId: null, afterId: null }),
    ).rejects.toMatchObject(forbidden);
    await expect(service.deleteForever(s, { pageId: page })).rejects.toMatchObject(forbidden);
    await expect(service.get(s, { pageId: page })).rejects.toMatchObject(forbidden);
    await expect(service.getTree(s, undefined)).rejects.toMatchObject(forbidden);
    await expect(service.listTrash(s, {})).rejects.toMatchObject(forbidden);
    const [unchanged] = await row<{ version: number }>(`SELECT version FROM pages WHERE id = $1`, [page]);
    expect(unchanged?.version).toBe(1);
  });

  it("trash and restore accept a system ctx in its workspace: system activity, the page's team, hook fired", async () => {
    const parent = await createPage(world.privateTeamId);
    const child = await createPage(world.privateTeamId, parent);
    const hooksBefore = t.hookCalls.length;

    const trashed = await service.trash(sysCtx(), { pageId: parent });
    expect(new Set(trashed.trashedIds)).toEqual(new Set([parent, child]));
    const [trashAct] = await row<{ actor_kind: string; actor_id: string; team_id: string; event: Record<string, unknown> }>(
      `SELECT actor_kind, actor_id, team_id, event FROM activity WHERE target_id = $1 AND verb = 'page.trashed'`,
      [parent],
    );
    expect(trashAct).toMatchObject({ actor_kind: "system", actor_id: "system", team_id: world.privateTeamId });
    expect(trashAct?.event).toMatchObject({ event: "page.trashed", teamId: world.privateTeamId });
    const [trashedRow] = await row<{ trashed_by: string | null }>(`SELECT trashed_by FROM pages WHERE id = $1`, [parent]);
    expect(trashedRow?.trashed_by).toBeNull();

    const restored = await service.restore(sysCtx(), { pageId: parent });
    expect(restored.restoredTo).toBe("original");
    expect(new Set(restored.restoredIds)).toEqual(new Set([parent, child]));
    const [restoreAct] = await row<{ actor_kind: string; team_id: string }>(
      `SELECT actor_kind, team_id FROM activity WHERE target_id = $1 AND verb = 'page.restored'`,
      [parent],
    );
    expect(restoreAct).toMatchObject({ actor_kind: "system", team_id: world.privateTeamId });
    expect(t.hookCalls.slice(hooksBefore)).toHaveLength(2);
  });

  it("trash and restore with a system ctx of another workspace are 404", async () => {
    const page = await createPage(world.teamId);
    const other = await seedWorkspace(db);
    await expect(service.trash(sysCtx(other.workspaceId), { pageId: page })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await service.trash(asOwner(), { pageId: page });
    await expect(service.restore(sysCtx(other.workspaceId), { pageId: page })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("a member without delete rights gets FORBIDDEN on deleteForever, a non-member 404", async () => {
    const page = await createPage(world.teamId);
    await service.trash(asOwner(), { pageId: page });
    await expect(service.deleteForever(asMember(), { pageId: page })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const stranger: UserId = world.memberId;
    const other = await seedWorkspace(db);
    await expect(
      service.deleteForever(userCtx({ userId: stranger, workspaceId: other.workspaceId }), { pageId: page }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
