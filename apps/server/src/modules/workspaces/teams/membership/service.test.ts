import { parseActivityDiff, type TeamId, type UserId, type WorkspaceId } from "@tn/core/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { FIXED_NOW } from "../../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../../test/harness/db.ts";
import type { ServiceCtx } from "../../../../db/ctx.ts";
import { newId } from "../../../../ids.ts";
import { seedUser } from "../../../identity/test-helpers.ts";
import { getUsersByIds } from "../../../identity/index.ts";
import { assertEveryMethodIsOp } from "../../op.ts";
import { createTeamGate } from "../../team-gate.ts";
import { createTestWorkspaces, seedMember, seedTeam, seedTeamMember, seedWorkspace, userCtx } from "../../test-helpers.ts";
import { createTeamMembershipService } from "./service.ts";

const db = getTestDb();

function setupMembership() {
  const tw = createTestWorkspaces(db);
  const accessEvents: { userId: UserId; workspaceId: WorkspaceId }[] = [];
  tw.hooks.onAccessChanged(async (e) => {
    accessEvents.push(e);
  });
  const service = createTeamMembershipService({
    orm: db.orm,
    write: tw.write,
    gate: createTeamGate(tw.access),
    hooks: tw.hooks,
    users: { getUsersByIds: (ids) => getUsersByIds(db, ids) },
  });
  return { ...tw, service, accessEvents };
}

function agentCtx(userId: UserId, workspaceId: WorkspaceId): ServiceCtx {
  return {
    actor: { kind: "agent", userId, clientId: "mcp-1", scope: "read_write" },
    accountIndex: null,
    sessionId: null,
    requestId: newId(),
    clientMutationId: newId(),
    now: FIXED_NOW,
    workspaceId,
  };
}

describe("teamMembershipService", () => {
  afterAll(async () => {
    await closeTestDb();
  });

  it("assertEveryMethodIsOp passes", () => {
    const { service } = setupMembership();
    expect(() => assertEveryMethodIsOp(service)).not.toThrow();
  });

  it("open join → member; replay is idempotent", async () => {
    const { service, accessEvents } = setupMembership();
    const ws = await seedWorkspace(db);
    const openTeam = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Open", visibility: "open" });
    const member = await seedMember(db, { workspaceId: ws.workspaceId });

    const ctx = userCtx({ userId: member.userId, workspaceId: ws.workspaceId });
    await expect(service.join(ctx, { teamId: openTeam })).resolves.toEqual({ status: "joined" });
    await expect(service.join(ctx, { teamId: openTeam })).resolves.toEqual({ status: "joined" });

    const listed = await service.listMembers(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
      teamId: openTeam,
    });
    expect(listed.members.map((m) => [m.userId, m.role])).toEqual([[member.userId, "member"]]);
    expect(accessEvents[0]).toEqual({ userId: member.userId, workspaceId: ws.workspaceId });
  });

  it("closed join → request; approve → member + request row gone; deny → no rows", async () => {
    const { service, accessEvents } = setupMembership();
    const ws = await seedWorkspace(db);
    const closedTeam = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Closed", visibility: "closed" });
    const reqA = await seedMember(db, { workspaceId: ws.workspaceId });
    const reqB = await seedMember(db, { workspaceId: ws.workspaceId });

    await expect(service.join(userCtx({ userId: reqA.userId, workspaceId: ws.workspaceId }), { teamId: closedTeam })).resolves.toEqual({
      status: "requested",
    });
    await expect(service.join(userCtx({ userId: reqB.userId, workspaceId: ws.workspaceId }), { teamId: closedTeam })).resolves.toEqual({
      status: "requested",
    });

    const pending = await service.listRequests(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
      teamId: closedTeam,
    });
    expect(pending.requests.map((r) => r.userId)).toEqual([reqA.userId, reqB.userId]);

    await service.approve(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
      teamId: closedTeam,
      userId: reqA.userId,
    });
    expect(accessEvents).toEqual([{ userId: reqA.userId, workspaceId: ws.workspaceId }]);
    await service.deny(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
      teamId: closedTeam,
      userId: reqB.userId,
    });
    expect(accessEvents.at(-1)).toEqual({ userId: reqB.userId, workspaceId: ws.workspaceId });

    const afterReqs = await service.listRequests(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
      teamId: closedTeam,
    });
    expect(afterReqs.requests).toEqual([]);
    const members = await service.listMembers(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
      teamId: closedTeam,
    });
    expect(members.members.map((m) => m.userId)).toEqual([reqA.userId]);
  });

  it("private join → 404; ws admin not in private team: add self → 404, list members → 404, approve → 404", async () => {
    const { service } = setupMembership();
    const ws = await seedWorkspace(db);
    const privTeam = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Secret", visibility: "private" });
    await seedTeamMember(db, { workspaceId: ws.workspaceId, teamId: privTeam, userId: ws.userId, role: "owner" });
    const admin = await seedMember(db, { workspaceId: ws.workspaceId, role: "admin" });
    const requester = await seedMember(db, { workspaceId: ws.workspaceId });
    const adminCtx = userCtx({ userId: admin.userId, workspaceId: ws.workspaceId });

    await expect(service.join(adminCtx, { teamId: privTeam })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      service.addMember(adminCtx, { teamId: privTeam, userId: admin.userId, role: "member" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(service.listMembers(adminCtx, { teamId: privTeam })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(service.approve(adminCtx, { teamId: privTeam, userId: requester.userId })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("last team owner removal → 409 for team owner, allowed for ws owner/admin", async () => {
    const { service } = setupMembership();
    const ws = await seedWorkspace(db);
    const team = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Core", visibility: "open" });
    const teamOwner = await seedMember(db, { workspaceId: ws.workspaceId, role: "member" });
    await seedTeamMember(db, { workspaceId: ws.workspaceId, teamId: team, userId: teamOwner.userId, role: "owner" });

    const teamOwnerCtx = userCtx({ userId: teamOwner.userId, workspaceId: ws.workspaceId });
    await expect(service.removeMember(teamOwnerCtx, { teamId: team, userId: teamOwner.userId })).rejects.toMatchObject({
      code: "LAST_OWNER",
    });
    await expect(
      service.setMemberRole(teamOwnerCtx, { teamId: team, userId: teamOwner.userId, role: "member" }),
    ).rejects.toMatchObject({ code: "LAST_OWNER" });

    await expect(
      service.removeMember(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
        teamId: team,
        userId: teamOwner.userId,
      }),
    ).resolves.toBeUndefined();
  });

  it("remove member → emitAccessChanged after commit; target not a ws member → 404", async () => {
    const { service, accessEvents } = setupMembership();
    const ws = await seedWorkspace(db);
    const team = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Eng", visibility: "open" });
    const m1 = await seedMember(db, { workspaceId: ws.workspaceId });
    const outsider = await seedUser(db, { email: `out-${newId().slice(-8)}@example.test`, name: "Outsider" });

    await expect(
      service.addMember(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
        teamId: team,
        userId: outsider.id,
        role: "member",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    await service.addMember(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
      teamId: team,
      userId: m1.userId,
      role: "member",
    });
    await service.removeMember(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
      teamId: team,
      userId: m1.userId,
    });
    // Once for the add, once for the removal.
    const changed = { userId: m1.userId, workspaceId: ws.workspaceId };
    expect(accessEvents).toEqual([changed, changed]);
  });

  it("agent → 403 on all 8 methods", async () => {
    const { service } = setupMembership();
    const ws = await seedWorkspace(db);
    const openTeam = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Open", visibility: "open" });
    const m1 = await seedMember(db, { workspaceId: ws.workspaceId });

    const calls: (() => Promise<unknown>)[] = [
      () => service.listMembers(agentCtx(ws.userId, ws.workspaceId), { teamId: openTeam }),
      () => service.addMember(agentCtx(ws.userId, ws.workspaceId), { teamId: openTeam, userId: m1.userId, role: "member" }),
      () => service.setMemberRole(agentCtx(ws.userId, ws.workspaceId), { teamId: openTeam, userId: m1.userId, role: "owner" }),
      () => service.removeMember(agentCtx(ws.userId, ws.workspaceId), { teamId: openTeam, userId: ws.userId }),
      () => service.join(agentCtx(ws.userId, ws.workspaceId), { teamId: openTeam }),
      () => service.listRequests(agentCtx(ws.userId, ws.workspaceId), { teamId: openTeam }),
      () => service.approve(agentCtx(ws.userId, ws.workspaceId), { teamId: openTeam, userId: m1.userId }),
      () => service.deny(agentCtx(ws.userId, ws.workspaceId), { teamId: openTeam, userId: m1.userId }),
    ];
    for (const call of calls) {
      await expect(call()).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
  });

  it("all produced activity diffs parse via parseActivityDiff", async () => {
    const { service } = setupMembership();
    const ws = await seedWorkspace(db);
    const openTeam = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Open", visibility: "open" });
    const closedTeam = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Closed", visibility: "closed" });
    const m1 = await seedMember(db, { workspaceId: ws.workspaceId });
    const m2 = await seedMember(db, { workspaceId: ws.workspaceId });
    const m3 = await seedMember(db, { workspaceId: ws.workspaceId });
    const ownerCall = () => userCtx({ userId: ws.userId, workspaceId: ws.workspaceId });

    await service.addMember(ownerCall(), { teamId: openTeam, userId: ws.userId, role: "owner" });
    await service.addMember(ownerCall(), { teamId: openTeam, userId: m1.userId, role: "member" });
    await service.setMemberRole(ownerCall(), { teamId: openTeam, userId: m1.userId, role: "owner" });
    await service.removeMember(userCtx({ userId: m1.userId, workspaceId: ws.workspaceId }), {
      teamId: openTeam,
      userId: m1.userId,
    });
    await service.join(userCtx({ userId: m2.userId, workspaceId: ws.workspaceId }), { teamId: openTeam });
    await service.removeMember(ownerCall(), { teamId: openTeam, userId: m2.userId });
    await service.join(userCtx({ userId: m2.userId, workspaceId: ws.workspaceId }), { teamId: closedTeam });
    await service.join(userCtx({ userId: m3.userId, workspaceId: ws.workspaceId }), { teamId: closedTeam });
    await service.approve(ownerCall(), { teamId: closedTeam, userId: m2.userId });
    await service.deny(ownerCall(), { teamId: closedTeam, userId: m3.userId });

    const res = await db.pool.query<{ verb: string; diff: unknown; team_id: TeamId }>(
      `SELECT verb, diff, team_id FROM activity WHERE workspace_id = $1 ORDER BY seq ASC`,
      [ws.workspaceId],
    );
    expect(res.rows).toHaveLength(10);
    for (const row of res.rows) {
      expect(() => parseActivityDiff(row.verb, row.diff)).not.toThrow();
      expect(row.team_id).toBeTruthy();
    }
  });
});
