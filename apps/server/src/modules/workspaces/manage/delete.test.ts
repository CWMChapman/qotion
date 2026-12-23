import { TeamId, WorkspaceId, type UserId } from "@tn/core/contracts";
import { keyBetween } from "@tn/core/domain";
import { afterAll, describe, expect, it } from "vitest";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { scoped } from "../../../db/scoped.ts";
import { runInTx } from "../../../db/tx.ts";
import { newId } from "../../../ids.ts";
import type { AuthUser } from "../../../infra/auth/port.ts";
import { getUsersByIds } from "../../identity/index.ts";
import { seedUser } from "../../identity/test-helpers.ts";
import { createWorkspaceAccess } from "../access.ts";
import { createInvitationService } from "../invitations/service.ts";
import { listForUser } from "../repo.ts";
import { insertMember, insertTeam, insertTeamMember, insertWorkspace } from "../repo.ts";
import { apiTokens, mcpGrants } from "../tables.ts";
import { createTestWorkspaces, seedMember, seedWorkspace, userCtx } from "../test-helpers.ts";
import { createManageService } from "./service.ts";

const db = getTestDb();
const w = createTestWorkspaces(db);
const accessEvents: Array<{ userId: UserId; workspaceId: WorkspaceId }> = [];
w.hooks.onAccessChanged(async (event) => {
  accessEvents.push(event);
});

const manage = createManageService({ orm: db.orm, write: w.write, newId, access: w.access, hooks: w.hooks });
const invitations = createInvitationService({
  db,
  write: w.write,
  jobs: w.write.jobs,
  env: { inviteSecret: "test-secret-for-delete-tests-0123", appUrl: "http://localhost:4346" },
  identity: { getUsersByIds: (conn, ids) => getUsersByIds(conn, ids) },
  access: createWorkspaceAccess({ orm: db.orm }),
  now: () => FIXED_NOW,
  newId,
  log: { info: () => undefined, warn: () => undefined, error: () => undefined },
});

async function seedPersonalWorkspace(user: AuthUser): Promise<WorkspaceId> {
  const workspaceId = WorkspaceId.parse(newId());
  const teamId = TeamId.parse(newId());
  await runInTx(db.pool, async (tx) => {
    const s = scoped(tx, workspaceId);
    await insertWorkspace(tx, {
      id: workspaceId,
      slug: `personal-${newId().replaceAll("-", "").slice(-8)}`,
      name: "Personal",
      kind: "personal",
      createdBy: user.id,
      at: FIXED_NOW,
    });
    await insertMember(s, { userId: user.id, role: "owner", at: FIXED_NOW });
    await insertTeam(s, {
      id: teamId,
      name: "General",
      visibility: "open",
      isDefault: true,
      position: keyBetween(null, null),
      createdBy: user.id,
      at: FIXED_NOW,
    });
    await insertTeamMember(s, { teamId, userId: user.id, role: "owner", at: FIXED_NOW });
  });
  return workspaceId;
}

afterAll(async () => {
  await closeTestDb();
});

describe("workspace delete", () => {
  it("owner deletes: soft-deleted, access cut, grants/tokens/invites revoked, retry 404", async () => {
    const ws = await seedWorkspace(db, { name: "Delete me" });
    const member = await seedMember(db, { workspaceId: ws.workspaceId });
    const invitee = await seedUser(db, {
      email: `invitee-${newId().slice(-12)}@example.test`,
      name: "Invitee",
      emailVerified: true,
    });
    const created = await invitations.create(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
      email: invitee.email,
      role: "member",
      mode: "strict",
    });

    await runInTx(db.pool, async (tx) => {
      await tx.orm.insert(apiTokens).values({
        id: newId(),
        workspaceId: ws.workspaceId,
        userId: ws.userId,
        name: "CI",
        prefix: "tn_ci",
        tokenHash: newId().replaceAll("-", "").padEnd(64, "0"),
        scope: "read_write",
        createdAt: FIXED_NOW,
      });
      await tx.orm.insert(mcpGrants).values({
        id: newId(),
        consentId: newId(),
        workspaceId: ws.workspaceId,
        userId: ws.userId,
        clientId: "client-1",
        createdAt: FIXED_NOW,
      });
    });

    accessEvents.length = 0;
    await manage.remove(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), { confirmName: "Delete me" });

    const row = await db.pool.query<{ deleted_at: Date | null; deleted_by: string | null }>(
      `SELECT deleted_at, deleted_by FROM workspaces WHERE id = $1`,
      [ws.workspaceId],
    );
    expect(row.rows[0]?.deleted_at).not.toBeNull();
    expect(row.rows[0]?.deleted_by).toBe(ws.userId);

    const members = await db.pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM workspace_members WHERE workspace_id = $1`, [ws.workspaceId]);
    expect(members.rows[0]?.n).toBe(0);
    const teams = await db.pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM team_members WHERE workspace_id = $1`, [ws.workspaceId]);
    expect(teams.rows[0]?.n).toBe(0);
    const invite = await db.pool.query<{ revoked_at: Date | null }>(`SELECT revoked_at FROM invitations WHERE id = $1`, [created.invitation.id]);
    expect(invite.rows[0]?.revoked_at).not.toBeNull();
    const tokens = await db.pool.query<{ revoked_at: Date | null }>(`SELECT revoked_at FROM api_tokens WHERE workspace_id = $1`, [ws.workspaceId]);
    expect(tokens.rows[0]?.revoked_at).not.toBeNull();
    const grants = await db.pool.query<{ revoked_at: Date | null }>(`SELECT revoked_at FROM mcp_grants WHERE workspace_id = $1`, [ws.workspaceId]);
    expect(grants.rows[0]?.revoked_at).not.toBeNull();

    expect(accessEvents.map((event) => event.userId).sort()).toEqual([ws.userId, member.userId].sort());

    const token = created.link.split("/invite/")[1] ?? "";
    // A deleted workspace reads as not found: no name or icon leaks to a token holder.
    await expect(
      invitations.preview(userCtx({ userId: invitee.id, workspaceId: ws.workspaceId }), { token }),
    ).rejects.toMatchObject({ code: "INVITE_INVALID" });
    await expect(
      invitations.accept(userCtx({ userId: invitee.id, workspaceId: ws.workspaceId }), { token }),
    ).rejects.toMatchObject({ code: "INVITE_INVALID" });

    await expect(w.access.scopeCtx(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), ws.workspaceId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await listForUser(db, ws.userId)).map((item) => item.id)).not.toContain(ws.workspaceId);
    await expect(
      manage.remove(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), { confirmName: "Delete me" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("403 for an admin who is not the owner", async () => {
    const ws = await seedWorkspace(db, { name: "Owned" });
    const admin = await seedMember(db, { workspaceId: ws.workspaceId, role: "admin" });
    await expect(
      manage.remove(userCtx({ userId: admin.userId, workspaceId: ws.workspaceId }), { confirmName: "Owned" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("403 for a personal workspace", async () => {
    const user = await seedUser(db, { email: `personal-${newId().slice(-12)}@example.test`, name: "Solo" });
    const workspaceId = await seedPersonalWorkspace(user);
    await expect(
      manage.remove(userCtx({ userId: user.id, workspaceId }), { confirmName: "Personal" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("400 when the typed name does not match", async () => {
    const ws = await seedWorkspace(db, { name: "Keep me" });
    await expect(
      manage.remove(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), { confirmName: "Wrong" }),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  });
});
