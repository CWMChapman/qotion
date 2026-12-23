import { TeamChangedDiffV1, TeamId, type UserId, type WorkspaceId } from "@tn/core/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import type { ServiceCtx } from "../../../db/ctx.ts";
import { newId } from "../../../ids.ts";
import { seedUser } from "../../identity/test-helpers.ts";
import { assertEveryMethodIsOp } from "../op.ts";
import { createTestWorkspaces, seedMember, seedTeam, seedTeamMember, seedWorkspace, userCtx } from "../test-helpers.ts";
import { createTeamService } from "./service.ts";

const db = getTestDb();

afterAll(async () => {
  await closeTestDb();
});

function createHarness(opts: { throwOnHook?: boolean } = {}) {
  const accessEvents: Array<{ userId: UserId; workspaceId: WorkspaceId }> = [];
  const loggedErrors: unknown[] = [];
  const w = createTestWorkspaces(db);

  w.hooks.onAccessChanged(async (event) => {
    accessEvents.push(event);
    if (opts.throwOnHook === true) throw new Error("hook boom");
  });

  const service = createTeamService({
    orm: db.orm,
    write: w.write,
    access: w.access,
    hooks: w.hooks,
    log: { error: (obj) => loggedErrors.push(obj) },
    newId,
  });

  return { service, access: w.access, accessEvents, reportedErrors: w.reportedErrors, loggedErrors };
}

function agentCtx(userId: UserId, workspaceId: WorkspaceId): ServiceCtx {
  return {
    actor: { kind: "agent", userId, clientId: "agent-client", scope: "read_write" },
    accountIndex: 0,
    sessionId: "test-session",
    requestId: newId(),
    clientMutationId: newId(),
    now: FIXED_NOW,
    workspaceId,
  };
}

describe("team service", () => {
  it("every exported method is an op", () => {
    const { service } = createHarness();
    assertEveryMethodIsOp(service);
  });

  it("list hides private teams from non-members including ws owner and admin, shows to team member", async () => {
    const { service } = createHarness();
    const ws = await seedWorkspace(db);
    const admin = await seedMember(db, { workspaceId: ws.workspaceId, role: "admin" });
    const member = await seedMember(db, { workspaceId: ws.workspaceId, role: "member" });

    const closedId = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Design", visibility: "closed" });
    const privateId = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Exec", visibility: "private" });
    await seedTeamMember(db, { workspaceId: ws.workspaceId, teamId: privateId, userId: member.userId, role: "owner" });

    await db.pool.query(
      `INSERT INTO team_join_requests (workspace_id, team_id, user_id, created_at) VALUES ($1, $2, $3, $4)`,
      [ws.workspaceId, closedId, member.userId, FIXED_NOW],
    );

    const ownerList = await service.list(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), undefined);
    expect(ownerList.teams.map((t) => t.name)).toEqual(["General", "Design"]);

    const adminList = await service.list(userCtx({ userId: admin.userId, workspaceId: ws.workspaceId }), undefined);
    expect(adminList.teams.map((t) => t.name)).toEqual(["General", "Design"]);

    const memberList = await service.list(userCtx({ userId: member.userId, workspaceId: ws.workspaceId }), undefined);
    expect(memberList.teams.map((t) => ({ name: t.name, myRole: t.myRole, requested: t.requested, count: t.memberCount }))).toEqual([
      { name: "General", myRole: "member", requested: false, count: 3 },
      { name: "Design", myRole: null, requested: true, count: 0 },
      { name: "Exec", myRole: "owner", requested: false, count: 1 },
    ]);
  });

  it("create makes creator team owner, writes valid team.created diff, and replays idempotently", async () => {
    const { service } = createHarness();
    const ws = await seedWorkspace(db);
    const member = await seedMember(db, { workspaceId: ws.workspaceId, role: "member" });
    const ctx = userCtx({ userId: member.userId, workspaceId: ws.workspaceId });

    const created = await service.create(ctx, { name: "Platform", icon: "🚀", visibility: "closed" });
    expect(created.team).toMatchObject({
      name: "Platform",
      icon: "🚀",
      visibility: "closed",
      memberCount: 1,
      myRole: "owner",
      requested: false,
    });

    const replayed = await service.create(ctx, { name: "Platform", icon: "🚀", visibility: "closed" });
    expect(replayed.team.id).toBe(created.team.id);

    const teamRows = await db.pool.query<{ is_default: boolean }>(
      `SELECT is_default FROM teams WHERE id = $1`,
      [created.team.id],
    );
    expect(teamRows.rows).toEqual([{ is_default: false }]);

    const act = await db.pool.query<{ verb: string; diff: unknown }>(
      `SELECT verb, diff FROM activity WHERE workspace_id = $1 AND target_id = $2`,
      [ws.workspaceId, created.team.id],
    );
    expect(act.rows).toHaveLength(1);
    expect(act.rows[0]?.verb).toBe("team.created");
    const parsed = TeamChangedDiffV1.parse(act.rows[0]?.diff);
    expect(parsed).toEqual({
      v: 1,
      teamId: created.team.id,
      changed: ["name", "icon", "visibility"],
      visibility: "closed",
    });
  });

  it("update private team by non-member ws owner or admin → 404; member cannot update (403) unless team owner", async () => {
    const { service } = createHarness();
    const ws = await seedWorkspace(db);
    const admin = await seedMember(db, { workspaceId: ws.workspaceId, role: "admin" });
    const teamOwner = await seedMember(db, { workspaceId: ws.workspaceId, role: "member" });
    const teamMember = await seedMember(db, { workspaceId: ws.workspaceId, role: "member" });

    const privateId = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Vault", visibility: "private" });
    await seedTeamMember(db, { workspaceId: ws.workspaceId, teamId: privateId, userId: teamOwner.userId, role: "owner" });
    await seedTeamMember(db, { workspaceId: ws.workspaceId, teamId: privateId, userId: teamMember.userId, role: "member" });

    await expect(
      service.update(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), { teamId: privateId, name: "Nope" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    await expect(
      service.update(userCtx({ userId: admin.userId, workspaceId: ws.workspaceId }), { teamId: privateId, name: "Nope" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    await expect(
      service.update(userCtx({ userId: teamMember.userId, workspaceId: ws.workspaceId }), { teamId: privateId, name: "Nope" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    const updated = await service.update(userCtx({ userId: teamOwner.userId, workspaceId: ws.workspaceId }), {
      teamId: privateId,
      name: "Vault 2",
      icon: null,
    });
    expect(updated.team).toMatchObject({ id: privateId, name: "Vault 2", icon: null });
  });

  it("open→private calls emitAccessChanged for exactly non-team members after commit even if hook throws", async () => {
    const { service, accessEvents, reportedErrors } = createHarness({ throwOnHook: true });
    const ws = await seedWorkspace(db);
    const inTeam = await seedMember(db, { workspaceId: ws.workspaceId, role: "member" });
    const nonMember1 = await seedMember(db, { workspaceId: ws.workspaceId, role: "member" });
    const nonMember2 = await seedMember(db, { workspaceId: ws.workspaceId, role: "admin" });

    const openId = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Open", visibility: "open" });
    await seedTeamMember(db, { workspaceId: ws.workspaceId, teamId: openId, userId: ws.userId, role: "owner" });
    await seedTeamMember(db, { workspaceId: ws.workspaceId, teamId: openId, userId: inTeam.userId, role: "member" });

    const res = await service.update(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
      teamId: openId,
      visibility: "private",
    });
    expect(res.team.visibility).toBe("private");

    const notifiedUsers = accessEvents.map((e) => e.userId).sort();
    expect(notifiedUsers).toEqual([nonMember1.userId, nonMember2.userId].sort());
    expect(accessEvents.every((e) => e.workspaceId === ws.workspaceId)).toBe(true);
    expect(reportedErrors).toHaveLength(2);

    const dbRow = await db.pool.query<{ visibility: string }>(`SELECT visibility FROM teams WHERE id = $1`, [openId]);
    expect(dbRow.rows).toEqual([{ visibility: "private" }]);

    const act = await db.pool.query<{ diff: unknown }>(
      `SELECT diff FROM activity WHERE workspace_id = $1 AND target_id = $2 AND verb = 'team.updated'`,
      [ws.workspaceId, openId],
    );
    expect(TeamChangedDiffV1.parse(act.rows[0]?.diff)).toEqual({
      v: 1,
      teamId: openId,
      changed: ["visibility"],
      visibility: "private",
    });
  });

  it("create → emitAccessChanged for the creator, so open tabs see the new team", async () => {
    const { service, accessEvents } = createHarness();
    const ws = await seedWorkspace(db);
    await service.create(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), { name: "New", visibility: "open" });
    expect(accessEvents).toEqual([{ userId: ws.userId, workspaceId: ws.workspaceId }]);
  });

  it("widening private→open does not emit accessChanged; agent cannot create or update (403)", async () => {
    const { service, accessEvents } = createHarness();
    const ws = await seedWorkspace(db);
    await seedMember(db, { workspaceId: ws.workspaceId, role: "member" });
    const privId = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Priv", visibility: "private" });
    await seedTeamMember(db, { workspaceId: ws.workspaceId, teamId: privId, userId: ws.userId, role: "owner" });

    await service.update(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
      teamId: privId,
      visibility: "open",
    });
    expect(accessEvents).toHaveLength(0);

    await expect(
      service.create(agentCtx(ws.userId, ws.workspaceId), { name: "BotTeam", visibility: "open" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    await expect(
      service.update(agentCtx(ws.userId, ws.workspaceId), { teamId: privId, name: "BotEdit" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    const outsider = await seedUser(db, { email: `out-${newId().slice(-12)}@example.test`, name: "Out" });
    await expect(
      service.list(userCtx({ userId: outsider.id, workspaceId: ws.workspaceId }), undefined),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      service.update(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
        teamId: TeamId.parse(newId()),
        name: "Missing",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
