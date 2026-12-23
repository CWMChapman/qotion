import { InvitationId, type UserId, type WorkspaceId } from "@tn/core/contracts";
import { and, eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { AppError } from "../../../errors.ts";
import { newId } from "../../../ids.ts";
import { getUsersByIds } from "../../identity/index.ts";
import { assertEveryMethodIsOp } from "../op.ts";
import { membership } from "../repo.ts";
import { invitations, teamJoinRequests, teamMembers } from "../tables.ts";
import {
  createTestWorkspaces,
  seedMember,
  seedTeam,
  seedTeamMember,
  seedWorkspace,
  userCtx,
} from "../test-helpers.ts";
import { createMemberService, listMemberIds } from "./public.ts";

const db = getTestDb();
const w = createTestWorkspaces(db);
const memberService = createMemberService({
  orm: db.orm,
  write: w.write,
  newId,
  users: { getUsersByIds: (ids) => getUsersByIds(db, ids) },
  hooks: w.hooks,
  access: w.access,
  log: { error: () => undefined },
});

async function seedPendingInvite(input: {
  workspaceId: WorkspaceId;
  invitedBy: UserId;
  role?: "admin" | "member";
}): Promise<InvitationId> {
  const id = InvitationId.parse(newId());
  const expiresAt = new Date(FIXED_NOW.getTime() + 7 * 24 * 60 * 60 * 1000);
  await db.orm.insert(invitations).values({
    id,
    workspaceId: input.workspaceId,
    email: `invitee-${id.slice(-8)}@example.test`,
    role: input.role ?? "member",
    mode: "strict",
    nonce: `nonce-${id}`,
    tokenHash: `hash-${id}`,
    invitedBy: input.invitedBy,
    createdAt: FIXED_NOW,
    expiresAt,
  });
  return id;
}

afterAll(async () => {
  await closeTestDb();
});

describe("memberService", () => {
  it("every method isOp", () => {
    assertEveryMethodIsOp(memberService);
  });

  it("list returns members with profiles; agent actor is denied 403", async () => {
    const ws = await seedWorkspace(db);
    const { userId: m1 } = await seedMember(db, { workspaceId: ws.workspaceId, role: "member" });

    const res = await memberService.list(userCtx({ userId: m1, workspaceId: ws.workspaceId }), undefined);
    expect(res.members.map((m) => m.userId).sort()).toEqual([ws.userId, m1].sort());

    await expect(
      memberService.list(
        {
          ...userCtx({ userId: m1, workspaceId: ws.workspaceId }),
          actor: { kind: "agent", userId: m1, clientId: "mcp-1", scope: "read_write" },
        },
        undefined,
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("role matrix: admin→owner denied, member denied, owner demotes self only with another owner", async () => {
    const ws = await seedWorkspace(db);
    const { userId: adminId } = await seedMember(db, { workspaceId: ws.workspaceId, role: "admin" });
    const { userId: memberId } = await seedMember(db, { workspaceId: ws.workspaceId, role: "member" });

    await expect(
      memberService.setRole(userCtx({ userId: adminId, workspaceId: ws.workspaceId }), { userId: memberId, role: "owner" }),
    ).rejects.toMatchObject({ code: "ROLE_NOT_ALLOWED" });

    await expect(
      memberService.setRole(userCtx({ userId: adminId, workspaceId: ws.workspaceId }), { userId: ws.userId, role: "admin" }),
    ).rejects.toMatchObject({ code: "ROLE_NOT_ALLOWED" });

    await expect(
      memberService.setRole(userCtx({ userId: memberId, workspaceId: ws.workspaceId }), { userId: adminId, role: "member" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    const promoted = await memberService.setRole(userCtx({ userId: adminId, workspaceId: ws.workspaceId }), {
      userId: memberId,
      role: "admin",
    });
    expect(promoted.member.role).toBe("admin");

    await expect(
      memberService.setRole(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), { userId: ws.userId, role: "admin" }),
    ).rejects.toMatchObject({ code: "LAST_OWNER" });

    await memberService.setRole(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
      userId: memberId,
      role: "owner",
    });
    const demotedSelf = await memberService.setRole(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
      userId: ws.userId,
      role: "admin",
    });
    expect(demotedSelf.member.role).toBe("admin");
  });

  it("two concurrent 'demote other owner' → one succeeds, one fails with LAST_OWNER", async () => {
    const ws = await seedWorkspace(db);
    const { userId: owner2 } = await seedMember(db, { workspaceId: ws.workspaceId, role: "owner" });

    const results = await Promise.allSettled([
      memberService.setRole(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), { userId: owner2, role: "admin" }),
      memberService.setRole(userCtx({ userId: owner2, workspaceId: ws.workspaceId }), { userId: ws.userId, role: "admin" }),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toBeInstanceOf(AppError);
    expect((rejected[0]?.reason as AppError).code).toBe("LAST_OWNER");

    const list = await memberService.list(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), undefined);
    expect(list.members.filter((m) => m.role === "owner")).toHaveLength(1);
  });

  it("removal deletes team memberships and join requests in that workspace only", async () => {
    const ws1 = await seedWorkspace(db);
    const ws2 = await seedWorkspace(db);
    const { userId: target } = await seedMember(db, { workspaceId: ws1.workspaceId, role: "member" });
    await seedMember(db, { workspaceId: ws2.workspaceId, userId: target, role: "member" });

    const closedTeam = await seedTeam(db, { workspaceId: ws1.workspaceId, name: "Closed", visibility: "closed" });
    await db.orm.insert(teamJoinRequests).values({
      workspaceId: ws1.workspaceId,
      teamId: closedTeam,
      userId: target,
      createdAt: FIXED_NOW,
    });
    const ws2Team = await seedTeam(db, { workspaceId: ws2.workspaceId, name: "Design", visibility: "open" });
    await seedTeamMember(db, { workspaceId: ws2.workspaceId, teamId: ws2Team, userId: target, role: "member" });

    await memberService.remove(userCtx({ userId: ws1.userId, workspaceId: ws1.workspaceId }), { userId: target });

    expect(await membership({ orm: db.orm }, ws1.workspaceId, target)).toBeNull();
    expect(
      await db.orm
        .select()
        .from(teamMembers)
        .where(and(eq(teamMembers.workspaceId, ws1.workspaceId), eq(teamMembers.userId, target))),
    ).toHaveLength(0);
    expect(
      await db.orm
        .select()
        .from(teamJoinRequests)
        .where(and(eq(teamJoinRequests.workspaceId, ws1.workspaceId), eq(teamJoinRequests.userId, target))),
    ).toHaveLength(0);

    expect(await membership({ orm: db.orm }, ws2.workspaceId, target)).not.toBeNull();
    expect(
      await db.orm
        .select()
        .from(teamMembers)
        .where(and(eq(teamMembers.workspaceId, ws2.workspaceId), eq(teamMembers.userId, target))),
    ).toHaveLength(2);
  });

  it("demotion to member and removal revoke that user's pending invites (others untouched)", async () => {
    const ws = await seedWorkspace(db);
    const otherWs = await seedWorkspace(db);
    const { userId: admin1 } = await seedMember(db, { workspaceId: ws.workspaceId, role: "admin" });
    const { userId: admin2 } = await seedMember(db, { workspaceId: ws.workspaceId, role: "admin" });
    await seedMember(db, { workspaceId: otherWs.workspaceId, userId: admin1, role: "admin" });

    const inv1 = await seedPendingInvite({ workspaceId: ws.workspaceId, invitedBy: admin1 });
    const invOtherUser = await seedPendingInvite({ workspaceId: ws.workspaceId, invitedBy: ws.userId });
    const invOtherWs = await seedPendingInvite({ workspaceId: otherWs.workspaceId, invitedBy: admin1 });

    await memberService.setRole(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
      userId: admin1,
      role: "member",
    });

    const [row1] = await db.orm.select().from(invitations).where(eq(invitations.id, inv1));
    const [rowOtherUser] = await db.orm.select().from(invitations).where(eq(invitations.id, invOtherUser));
    const [rowOtherWs] = await db.orm.select().from(invitations).where(eq(invitations.id, invOtherWs));
    expect(row1?.revokedAt).toEqual(FIXED_NOW);
    expect(rowOtherUser?.revokedAt).toBeNull();
    expect(rowOtherWs?.revokedAt).toBeNull();

    const inv2 = await seedPendingInvite({ workspaceId: ws.workspaceId, invitedBy: admin2 });
    await memberService.remove(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), { userId: admin2 });
    const [row2] = await db.orm.select().from(invitations).where(eq(invitations.id, inv2));
    expect(row2?.revokedAt).toEqual(FIXED_NOW);

    const revokedActivities = await db.pool.query<{ verb: string; target_id: string; diff: { reason: string } }>(
      `SELECT verb, target_id, diff FROM activity WHERE workspace_id = $1 AND verb = 'invitation.revoked'`,
      [ws.workspaceId],
    );
    expect(revokedActivities.rows).toEqual(
      expect.arrayContaining([
        { verb: "invitation.revoked", target_id: inv1, diff: { v: 1, invitationId: inv1, reason: "inviter_demoted" } },
        { verb: "invitation.revoked", target_id: inv2, diff: { v: 1, invitationId: inv2, reason: "inviter_removed" } },
      ]),
    );
  });

  it("fires onAccessChanged (userId, workspaceId) after commit", async () => {
    const ws = await seedWorkspace(db);
    const { userId: memberId } = await seedMember(db, { workspaceId: ws.workspaceId, role: "member" });
    const events: Array<{ userId: UserId; workspaceId: WorkspaceId; roleInDb: string | null }> = [];
    w.hooks.onAccessChanged(async (e) => {
      if (e.workspaceId !== ws.workspaceId) return;
      const m = await membership({ orm: db.orm }, e.workspaceId, e.userId);
      events.push({ ...e, roleInDb: m?.role ?? null });
    });

    await memberService.setRole(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
      userId: memberId,
      role: "admin",
    });
    await memberService.remove(userCtx({ userId: memberId, workspaceId: ws.workspaceId }), { userId: memberId });

    expect(events).toEqual([
      { userId: memberId, workspaceId: ws.workspaceId, roleInDb: "admin" },
      { userId: memberId, workspaceId: ws.workspaceId, roleInDb: null },
    ]);
  });

  it("listMemberIds returns exactly that workspace's member ids", async () => {
    const ws1 = await seedWorkspace(db);
    const ws2 = await seedWorkspace(db);
    const { userId: m1 } = await seedMember(db, { workspaceId: ws1.workspaceId, role: "member" });
    await seedMember(db, { workspaceId: ws2.workspaceId, role: "member" });

    const ids = await listMemberIds({ orm: db.orm }, ws1.workspaceId);
    expect(ids.sort()).toEqual([ws1.userId, m1].sort());
  });
});
