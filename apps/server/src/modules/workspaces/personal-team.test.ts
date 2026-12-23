import { and, eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { FIXED_NOW } from "../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../test/harness/db.ts";
import { newId } from "../../ids.ts";
import { getUsersByIds } from "../identity/index.ts";
import { seedUser } from "../identity/test-helpers.ts";
import { ensurePersonalTeam } from "./personal-team.ts";
import { teamMembers, teams } from "./tables.ts";
import { createTeamGate } from "./team-gate.ts";
import { createTeamMembershipService } from "./teams/membership/service.ts";
import { createTeamService } from "./teams/service.ts";
import { createTestWorkspaces, seedMember, seedWorkspace, userCtx } from "./test-helpers.ts";

const db = getTestDb();

afterAll(async () => {
  await closeTestDb();
});

function createHarness() {
  const tw = createTestWorkspaces(db);
  const teamService = createTeamService({
    orm: db.orm,
    write: tw.write,
    access: tw.access,
    hooks: tw.hooks,
    log: { error: () => undefined },
    newId,
  });
  const membershipService = createTeamMembershipService({
    orm: db.orm,
    write: tw.write,
    gate: createTeamGate(tw.access),
    hooks: tw.hooks,
    users: { getUsersByIds: (ids) => getUsersByIds(db, ids) },
  });
  return { ...tw, teamService, membershipService };
}

function personalDeps(tw: ReturnType<typeof createTestWorkspaces>) {
  return { orm: db.orm, write: tw.write, newId, now: () => FIXED_NOW };
}

describe("ensurePersonalTeam", () => {
  it("is idempotent and handles concurrent calls safely", async () => {
    const h = createHarness();
    const ws = await seedWorkspace(db);
    const member = await seedMember(db, { workspaceId: ws.workspaceId, role: "member" });

    const [a, b] = await Promise.all([
      ensurePersonalTeam(personalDeps(h), ws.workspaceId, member.userId),
      ensurePersonalTeam(personalDeps(h), ws.workspaceId, member.userId),
    ]);
    const c = await ensurePersonalTeam(personalDeps(h), ws.workspaceId, member.userId);

    expect(a).toBe(b);
    expect(c).toBe(a);

    const rows = await db.orm
      .select()
      .from(teams)
      .where(and(eq(teams.workspaceId, ws.workspaceId), eq(teams.kind, "personal"), eq(teams.ownerUserId, member.userId)));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: a,
      name: "Private",
      visibility: "private",
      kind: "personal",
      isDefault: false,
    });

    const members = await db.orm
      .select()
      .from(teamMembers)
      .where(and(eq(teamMembers.workspaceId, ws.workspaceId), eq(teamMembers.teamId, a)));
    expect(members).toHaveLength(1);
    expect(members[0]?.userId).toBe(member.userId);
    expect(members[0]?.role).toBe("owner");
  });

  it("rejects renaming, visibility change, and membership mutations on personal teams", async () => {
    const h = createHarness();
    const ws = await seedWorkspace(db);
    const owner = await seedUser(db, { email: `pt-owner-${newId().slice(-8)}@example.test`, name: "Owner" });
    await h.service.addMember(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
      userId: owner.id,
      role: "member",
    });
    const other = await seedMember(db, { workspaceId: ws.workspaceId, role: "admin" });

    const personalId = await ensurePersonalTeam(personalDeps(h), ws.workspaceId, owner.id);

    const ownerCtx = userCtx({ userId: owner.id, workspaceId: ws.workspaceId });
    const wsOwnerCtx = userCtx({ userId: ws.userId, workspaceId: ws.workspaceId });
    const adminCtx = userCtx({ userId: other.userId, workspaceId: ws.workspaceId });

    // Owner cannot rename, change visibility, add/remove/demote members, or join/approve/deny
    await expect(h.teamService.update(ownerCtx, { teamId: personalId, name: "Hacked" })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(h.teamService.update(ownerCtx, { teamId: personalId, visibility: "open" })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(
      h.membershipService.addMember(ownerCtx, { teamId: personalId, userId: other.userId, role: "member" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      h.membershipService.setMemberRole(ownerCtx, { teamId: personalId, userId: owner.id, role: "member" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      h.membershipService.removeMember(ownerCtx, { teamId: personalId, userId: owner.id }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(h.membershipService.join(ownerCtx, { teamId: personalId })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(h.membershipService.listRequests(ownerCtx, { teamId: personalId })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(
      h.membershipService.approve(ownerCtx, { teamId: personalId, userId: other.userId }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      h.membershipService.deny(ownerCtx, { teamId: personalId, userId: other.userId }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    // Other workspace members (even workspace owner and admin) get NOT_FOUND (private team hidden)
    await expect(h.teamService.update(wsOwnerCtx, { teamId: personalId, name: "Steal" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(
      h.membershipService.addMember(adminCtx, { teamId: personalId, userId: other.userId, role: "member" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
