import { InvitationCreatedDiffV1, type UserId } from "@tn/core/contracts";
import { and, eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { activity } from "../../../db/tables.ts";
import type { ActorCtx } from "../../../db/ctx.ts";
import { newId } from "../../../ids.ts";
import { user as userTable } from "../../identity/tables.ts";
import { seedUser } from "../../identity/test-helpers.ts";
import { getUsersByIds } from "../../identity/index.ts";
import { assertEveryMethodIsOp } from "../op.ts";
import { membership } from "../repo.ts";
import { invitations, teamMembers, teams, workspaceMembers } from "../tables.ts";
import { createTestWorkspaces, seedMember, seedTeam, seedTeamMember, seedWorkspace, userCtx } from "../test-helpers.ts";
import { createInvitationService, hasPendingInviteForEmail } from "./public.ts";

const db = getTestDb();
const w = createTestWorkspaces(db);
const enqueued: Array<{ name: string; payload: unknown }> = [];
const nowState = { value: FIXED_NOW };

const service = createInvitationService({
  db,
  write: w.write,
  jobs: {
    ...w.write.jobs,
    enqueue: async (_tx, name, payload) => {
      enqueued.push({ name, payload });
    },
  },
  env: { inviteSecret: "test-secret-for-service-tests-0123", appUrl: "http://localhost:4346" },
  identity: { getUsersByIds: (conn, ids) => getUsersByIds(conn, ids) },
  access: w.access,
  now: () => nowState.value,
  newId,
  log: { info: () => undefined, warn: () => undefined, error: () => undefined },
});

const actorCtx = (userId: UserId, now = FIXED_NOW, clientMutationId = newId()): ActorCtx => ({
  actor: { kind: "user", userId },
  accountIndex: 0,
  sessionId: "sess",
  requestId: newId(),
  clientMutationId,
  now,
});

const tokenFrom = (link: string) => link.split("/invite/")[1] ?? "";

afterAll(async () => {
  await closeTestDb();
});

describe("invitationService", () => {
  it("every public method isOp", () => {
    const ops = {
      create: service.create,
      list: service.list,
      link: service.link,
      revoke: service.revoke,
      preview: service.preview,
      accept: service.accept,
    };
    assertEveryMethodIsOp(ops);
  });

  it("token absent from DB, diff and job payload; idempotent replay preserves emailSent", async () => {
    enqueued.length = 0;
    const ws = await seedWorkspace(db);
    const key = newId();
    const first = await service.create(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId, clientMutationId: key }), {
      email: "Grace@Example.COM",
      role: "member",
      mode: "strict",
      teamIds: [ws.teamId],
    });
    const token = tokenFrom(first.link);
    expect(first.emailSent).toBe(true);
    expect(first.invitation.email).toBe("grace@example.com");

    const [row] = await db.orm.select().from(invitations).where(eq(invitations.id, first.invitation.id));
    expect(JSON.stringify(row)).not.toContain(token);
    expect(JSON.stringify(enqueued.at(-1))).not.toContain(token);

    const [act] = await db.orm.select().from(activity).where(eq(activity.targetId, first.invitation.id));
    expect(JSON.stringify(act?.diff)).not.toContain(token);
    expect(JSON.stringify(act?.diff)).not.toContain("grace@example.com");
    const parsedDiff = InvitationCreatedDiffV1.parse(act?.diff);
    expect(parsedDiff.emailHint).toBe("g***@example.com");

    const replay = await service.create(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId, clientMutationId: key }), {
      email: "Grace@Example.COM",
      role: "member",
      mode: "strict",
      teamIds: [ws.teamId],
    });
    expect(replay.invitation.id).toBe(first.invitation.id);
    expect(replay.link).toBe(first.link);
    expect(replay.emailSent).toBe(true);
  });

  it("personal workspaces: create and accept (inside the tx) are FORBIDDEN", async () => {
    const ws = await seedWorkspace(db);
    const ctx = () => userCtx({ userId: ws.userId, workspaceId: ws.workspaceId });
    // Redeemable while the workspace is still shared ...
    const early = await service.create(ctx(), { role: "member", mode: "any", teamIds: [ws.teamId] });
    await db.pool.query(`UPDATE workspaces SET kind = 'personal' WHERE id = $1`, [ws.workspaceId]);

    await expect(service.create(ctx(), { role: "member", mode: "any" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const created = await db.pool.query(`SELECT 1 FROM invitations WHERE workspace_id = $1`, [ws.workspaceId]);
    expect(created.rowCount).toBe(1);

    // ... but a row that already exists cannot be redeemed into a personal workspace.
    const guest = await seedUser(db, { email: `pg-${newId().slice(-8)}@example.test`, name: "PG" });
    await expect(service.accept(actorCtx(guest.id), { token: tokenFrom(early.link) })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(await membership(db, ws.workspaceId, guest.id)).toBeNull();
    const [row] = await db.orm.select().from(invitations).where(eq(invitations.id, early.invitation.id));
    expect(row?.acceptedAt).toBeNull();
  });

  it("accept lifecycle: any-mode, concurrent, used, expired, revoked", async () => {
    const ws = await seedWorkspace(db);
    const inv = await service.create(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
      role: "member",
      mode: "any",
      teamIds: [ws.teamId],
    });
    const token = tokenFrom(inv.link);
    const u1 = await seedUser(db, { email: `u1-${newId().slice(-8)}@example.test`, name: "U1" });
    const u2 = await seedUser(db, { email: `u2-${newId().slice(-8)}@example.test`, name: "U2" });

    const results = await Promise.allSettled([
      service.accept(actorCtx(u1.id), { token }),
      service.accept(actorCtx(u2.id), { token }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);

    const u3 = await seedUser(db, { email: `u3-${newId().slice(-8)}@example.test`, name: "U3" });
    await expect(service.accept(actorCtx(u3.id), { token })).rejects.toMatchObject({ code: "INVITE_USED" });

    const invExp = await service.create(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
      role: "member",
      mode: "any",
    });
    const plus8d = new Date(FIXED_NOW.getTime() + 8 * 24 * 60 * 60 * 1000);
    await expect(service.accept(actorCtx(u3.id, plus8d), { token: tokenFrom(invExp.link) })).rejects.toMatchObject({
      code: "INVITE_EXPIRED",
    });

    const invRev = await service.create(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
      role: "member",
      mode: "any",
    });
    await service.revoke(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), { invitationId: invRev.invitation.id });
    await expect(service.accept(actorCtx(u3.id), { token: tokenFrom(invRev.link) })).rejects.toMatchObject({
      code: "INVITE_REVOKED",
    });
  });

  it("strict mode: mismatch and unverified leave accepted_at NULL; case-folded verified accepts", async () => {
    const ws = await seedWorkspace(db);
    const targetEmail = `Strict-${newId().slice(-8)}@Example.TEST`;
    const inv = await service.create(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
      email: targetEmail,
      role: "member",
      mode: "strict",
    });
    const token = tokenFrom(inv.link);

    const wrong = await seedUser(db, { email: `wrong-${newId().slice(-8)}@example.test`, name: "Wrong" });
    await expect(service.accept(actorCtx(wrong.id), { token })).rejects.toMatchObject({ code: "INVITE_EMAIL_MISMATCH" });

    const unverified = await seedUser(db, { email: targetEmail.toLowerCase(), name: "Unverified" });
    await db.orm.update(userTable).set({ emailVerified: false }).where(eq(userTable.id, unverified.id));
    await expect(service.accept(actorCtx(unverified.id), { token })).rejects.toMatchObject({ code: "INVITE_EMAIL_MISMATCH" });

    const [rowBefore] = await db.orm.select().from(invitations).where(eq(invitations.id, inv.invitation.id));
    expect(rowBefore?.acceptedAt).toBeNull();

    await db.orm.update(userTable).set({ emailVerified: true }).where(eq(userTable.id, unverified.id));
    const ok = await service.accept(actorCtx(unverified.id), { token });
    expect(ok).toEqual({ workspaceId: ws.workspaceId, workspaceSlug: ws.slug, alreadyMember: false });
  });

  it("alreadyMember preserves existing role and does not consume; same-clientMutationId replays", async () => {
    const ws = await seedWorkspace(db);
    const { userId: existing } = await seedMember(db, { workspaceId: ws.workspaceId, role: "member" });
    const inv = await service.create(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
      email: `adm-${newId().slice(-8)}@example.test`,
      role: "admin",
      mode: "any",
    });
    const token = tokenFrom(inv.link);
    const res = await service.accept(actorCtx(existing), { token });
    expect(res).toEqual({ workspaceId: ws.workspaceId, workspaceSlug: ws.slug, alreadyMember: true });
    expect(await membership(db, ws.workspaceId, existing)).toEqual({ role: "member" });

    const [row] = await db.orm.select().from(invitations).where(eq(invitations.id, inv.invitation.id));
    expect(row?.acceptedAt).toBeNull();

    const newcomer = await seedUser(db, { email: `new-${newId().slice(-8)}@example.test`, name: "New" });
    const mutKey = newId();
    const [r1, r2] = await Promise.all([
      service.accept(actorCtx(newcomer.id, FIXED_NOW, mutKey), { token }),
      service.accept(actorCtx(newcomer.id, FIXED_NOW, mutKey), { token }),
    ]);
    expect(r1.alreadyMember).toBe(false);
    expect(r2.alreadyMember).toBe(false);
    const seqRetry = await service.accept(actorCtx(newcomer.id), { token });
    expect(seqRetry.alreadyMember).toBe(true);
    const [act] = await db.orm.select().from(activity).where(and(eq(activity.targetId, inv.invitation.id), eq(activity.verb, "invitation.accepted")));
    expect(act?.workspaceId).toBe(ws.workspaceId);
  });

  it("inviter authority backstop and team scope re-check at accept", async () => {
    const ws = await seedWorkspace(db);
    const { userId: adminId } = await seedMember(db, { workspaceId: ws.workspaceId, role: "admin" });
    const openTeam = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Open", visibility: "open" });
    const soonPrivate = await seedTeam(db, { workspaceId: ws.workspaceId, name: "SoonPriv", visibility: "open" });

    const inv = await service.create(userCtx({ userId: adminId, workspaceId: ws.workspaceId }), {
      role: "member",
      mode: "any",
      teamIds: [openTeam, soonPrivate],
    });
    await db.orm.update(teams).set({ visibility: "private" }).where(eq(teams.id, soonPrivate));
    const newcomer = await seedUser(db, { email: `n1-${newId().slice(-8)}@example.test`, name: "N1" });
    await service.accept(actorCtx(newcomer.id), { token: tokenFrom(inv.link) });

    const joinedTeams = await db.orm.select().from(teamMembers).where(and(eq(teamMembers.workspaceId, ws.workspaceId), eq(teamMembers.userId, newcomer.id)));
    const [personalTeam] = await db.orm
      .select()
      .from(teams)
      .where(and(eq(teams.workspaceId, ws.workspaceId), eq(teams.ownerUserId, newcomer.id)));
    expect(personalTeam).toBeDefined();
    expect(joinedTeams.map((t) => t.teamId).sort()).toEqual([openTeam, personalTeam!.id].sort());

    const inv2 = await service.create(userCtx({ userId: adminId, workspaceId: ws.workspaceId }), {
      role: "member",
      mode: "any",
    });
    await db.orm.update(workspaceMembers).set({ role: "member" }).where(and(eq(workspaceMembers.workspaceId, ws.workspaceId), eq(workspaceMembers.userId, adminId)));
    const newcomer2 = await seedUser(db, { email: `n3-${newId().slice(-8)}@example.test`, name: "N3" });
    await expect(service.accept(actorCtx(newcomer2.id), { token: tokenFrom(inv2.link) })).rejects.toMatchObject({ code: "INVITE_REVOKED" });
    const [untouched] = await db.orm.select().from(invitations).where(eq(invitations.id, inv2.invitation.id));
    expect(untouched?.revokedAt).toBeNull();
    expect(untouched?.acceptedAt).toBeNull();
  });

  it("permissions, list/link private team filtering, and hasPendingInviteForEmail", async () => {
    const wsA = await seedWorkspace(db);
    const wsB = await seedWorkspace(db);
    const { userId: memberId } = await seedMember(db, { workspaceId: wsA.workspaceId, role: "member" });
    const { userId: admin2 } = await seedMember(db, { workspaceId: wsA.workspaceId, role: "admin" });
    const privTeam = await seedTeam(db, { workspaceId: wsA.workspaceId, name: "Secret", visibility: "private" });
    const foreignTeam = await seedTeam(db, { workspaceId: wsB.workspaceId, name: "Foreign", visibility: "open" });

    await expect(
      service.create(userCtx({ userId: memberId, workspaceId: wsA.workspaceId }), { role: "member", mode: "any" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      service.create({ ...userCtx({ userId: wsA.userId, workspaceId: wsA.workspaceId }), actor: { kind: "agent", userId: wsA.userId, clientId: "c", scope: "read_write" } }, { role: "member", mode: "any" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      service.preview({ ...actorCtx(wsA.userId), actor: { kind: "agent", userId: wsA.userId, clientId: "c", scope: "read_write" } }, { token: "x".repeat(20) }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      service.create(userCtx({ userId: wsA.userId, workspaceId: wsA.workspaceId }), { role: "member", mode: "any", teamIds: [foreignTeam] }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      service.create(userCtx({ userId: admin2, workspaceId: wsA.workspaceId }), { role: "member", mode: "any", teamIds: [privTeam] }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    await seedTeamMember(db, { workspaceId: wsA.workspaceId, teamId: privTeam, userId: wsA.userId, role: "owner" });
    const inv = await service.create(userCtx({ userId: wsA.userId, workspaceId: wsA.workspaceId }), {
      email: "bob@x.com",
      role: "member",
      mode: "strict",
      teamIds: [privTeam, wsA.teamId],
    });
    const listAsAdmin2 = await service.list(userCtx({ userId: admin2, workspaceId: wsA.workspaceId }), undefined);
    const listed = listAsAdmin2.invitations.find((i) => i.id === inv.invitation.id);
    expect(listed?.teamIds).toEqual([wsA.teamId]);

    await expect(service.link(userCtx({ userId: admin2, workspaceId: wsA.workspaceId }), { invitationId: inv.invitation.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await service.link(userCtx({ userId: wsA.userId, workspaceId: wsA.workspaceId }), { invitationId: inv.invitation.id })).link).toBe(inv.link);

    await seedTeamMember(db, { workspaceId: wsA.workspaceId, teamId: privTeam, userId: admin2, role: "member" });
    expect((await service.link(userCtx({ userId: admin2, workspaceId: wsA.workspaceId }), { invitationId: inv.invitation.id })).link).toBe(inv.link);

    const gate = hasPendingInviteForEmail(db, () => FIXED_NOW);
    expect(await gate(" Bob@X.com ")).toBe(true);
    await service.revoke(userCtx({ userId: admin2, workspaceId: wsA.workspaceId }), { invitationId: inv.invitation.id });
    expect(await gate("bob@x.com")).toBe(false);
  });

  it("workspace 50/day, inviter 50/day, recipient 5/day soft cap, 403 does not count", async () => {
    const ws1 = await seedWorkspace(db);
    const ws2 = await seedWorkspace(db);
    const { userId: outsider } = await seedMember(db, { workspaceId: ws2.workspaceId, role: "member" });
    await expect(service.create(userCtx({ userId: outsider, workspaceId: ws1.workspaceId }), { role: "member", mode: "any" })).rejects.toMatchObject({ code: "NOT_FOUND" });

    // Seed 50 invites in ws1 by another user to test workspace cap
    const otherOwner = await seedMember(db, { workspaceId: ws1.workspaceId, role: "owner" });
    const rows50 = Array.from({ length: 50 }, (_, idx) => {
      const id = newId();
      return {
        id,
        workspaceId: ws1.workspaceId,
        email: null as string | null,
        role: "member",
        mode: "any",
        nonce: `n-${idx}-${id}`,
        tokenHash: `h-${idx}-${id}`,
        invitedBy: otherOwner.userId,
        createdAt: FIXED_NOW,
        expiresAt: new Date(FIXED_NOW.getTime() + 86_400_000),
      };
    });
    await db.orm.insert(invitations).values(rows50);
    await expect(service.create(userCtx({ userId: ws1.userId, workspaceId: ws1.workspaceId }), { role: "member", mode: "any" })).rejects.toMatchObject({ code: "RATE_LIMITED" });

    // Recipient cap: 5 emails -> 6th returns emailSent: false, link still valid
    const recEmail = `cap-${newId().slice(-8)}@example.test`;
    for (let i = 0; i < 5; i += 1) {
      // One pending invite per email per workspace, so five mails come from five workspaces.
      const from = await seedWorkspace(db);
      const r = await service.create(userCtx({ userId: from.userId, workspaceId: from.workspaceId }), {
        email: recEmail,
        role: "member",
        mode: "any",
      });
      expect(r.emailSent).toBe(true);
    }
    enqueued.length = 0;
    const sixth = await service.create(userCtx({ userId: ws2.userId, workspaceId: ws2.workspaceId }), {
      email: recEmail,
      role: "member",
      mode: "any",
    });
    expect(sixth.emailSent).toBe(false);
    expect(enqueued).toHaveLength(0);
    const preview = await service.preview(actorCtx(ws2.userId), { token: tokenFrom(sixth.link) });
    expect(preview.status).toBe("pending");
  });

  it("no invite for a member, one pending invite per email, none left after accept", async () => {
    const ws = await seedWorkspace(db);
    const ctx = () => userCtx({ userId: ws.userId, workspaceId: ws.workspaceId });
    const [owner] = await getUsersByIds(db, [ws.userId]);
    await expect(
      service.create(ctx(), { email: owner?.email.toUpperCase() ?? "", role: "member", mode: "any" }),
    ).rejects.toMatchObject({ code: "CONFLICT", details: { reason: "ALREADY_MEMBER" } });

    const email = `dup-${newId().slice(-8)}@example.test`;
    const first = await service.create(ctx(), { email, role: "member", mode: "any" });
    enqueued.length = 0;
    const again = await service.create(ctx(), { email: email.toUpperCase(), role: "member", mode: "any" });
    expect(again.invitation.id).toBe(first.invitation.id);
    expect(again.link).toBe(first.link);
    expect(enqueued).toHaveLength(0);
    // Different access replaces the old invite instead of silently keeping it.
    const asAdmin = await service.create(ctx(), { email, role: "admin", mode: "any" });
    expect(asAdmin.invitation.id).not.toBe(first.invitation.id);
    expect((await service.list(ctx(), undefined)).invitations.map((i) => i.id)).toEqual([asAdmin.invitation.id]);

    // Joining through a link-only invite also settles the pending invite for the joiner's email.
    const anyLink = await service.create(ctx(), { role: "member", mode: "any" });
    const joiner = await seedUser(db, { email, name: "Dup" });
    await service.accept(actorCtx(joiner.id), { token: tokenFrom(anyLink.link) });
    expect((await service.list(ctx(), undefined)).invitations).toEqual([]);
  });
});
