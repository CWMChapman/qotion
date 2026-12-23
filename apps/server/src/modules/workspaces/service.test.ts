import { UserId, WorkspaceId } from "@tn/core/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { FIXED_NOW } from "../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../test/harness/db.ts";
import { systemCtx } from "../../db/ctx.ts";
import { newId } from "../../ids.ts";
import { seedUser } from "../identity/test-helpers.ts";
import { assertEveryMethodIsOp } from "./op.ts";
import { getWorkspaceRow, membership } from "./repo.ts";
import { ensurePersonalWorkspace } from "./service.ts";
import { createTestWorkspaces, seedMember, seedWorkspace, userCtx } from "./test-helpers.ts";

const db = getTestDb();
const w = createTestWorkspaces(db);

const email = (tag: string): string => `${tag}-${newId().slice(-12)}@example.test`;
const freshUser = (tag: string) => seedUser(db, { email: email(tag), name: `User ${tag}` });
const randomWorkspaceId = (): WorkspaceId => WorkspaceId.parse(newId());

async function count(sql: string, params: unknown[]): Promise<number> {
  const res = await db.pool.query<{ n: string }>(sql, params);
  return Number(res.rows[0]?.n);
}

afterAll(async () => {
  await closeTestDb();
});

describe("personal workspace", () => {
  it("onUserCreated twice → one workspace, one General, owner of both, one workspace.created", async () => {
    const user = await freshUser("twice");
    await w.hooks.onUserCreated(user);
    await w.hooks.onUserCreated(user);

    const workspaces = await db.pool.query<{ id: string; kind: string; name: string }>(
      `SELECT id, kind, name FROM workspaces WHERE created_by = $1`,
      [user.id],
    );
    expect(workspaces.rows).toHaveLength(1);
    const wsId = workspaces.rows[0]?.id;
    expect(workspaces.rows[0]).toMatchObject({ kind: "personal", name: "User twice's workspace" });

    const members = await db.pool.query<{ role: string }>(`SELECT role FROM workspace_members WHERE workspace_id = $1`, [wsId]);
    expect(members.rows).toEqual([{ role: "owner" }]);
    const teams = await db.pool.query<{ id: string; name: string; visibility: string; kind: string; is_default: boolean }>(
      `SELECT id, name, visibility, kind, is_default FROM teams WHERE workspace_id = $1 ORDER BY position`,
      [wsId],
    );
    expect(teams.rows).toMatchObject([
      { name: "General", visibility: "open", kind: "team", is_default: true },
      { name: "Private", visibility: "private", kind: "personal", is_default: false },
    ]);
    const teamMembers = await db.pool.query<{ role: string; user_id: string }>(
      `SELECT role, user_id FROM team_members WHERE workspace_id = $1`,
      [wsId],
    );
    expect(teamMembers.rows).toEqual([
      { role: "owner", user_id: user.id },
      { role: "owner", user_id: user.id },
    ]);

    const activity = await db.pool.query<{ verb: string; actor_id: string; at: Date }>(
      `SELECT verb, actor_id, at FROM activity WHERE workspace_id = $1`,
      [wsId],
    );
    expect(activity.rows).toEqual([{ verb: "workspace.created", actor_id: user.id, at: FIXED_NOW }]);
  });

  it("slug is the sanitized email local part plus four base-36 chars", async () => {
    const user = await seedUser(db, { email: `Ada.Lovelace+x_${newId().slice(-8)}@example.test`, name: "Ada" });
    const summary = await ensurePersonalWorkspace(w.personal, user);
    expect(summary.slug).toMatch(/^ada-lovelace-x-[0-9a-f]{8}-[0-9a-z]{4}$/);
    expect(summary).toMatchObject({ kind: "personal", role: "owner", name: "Ada's workspace", icon: null });
  });

  it("two concurrent ensurePersonalWorkspace → one workspace, both resolve to the same id", async () => {
    const user = await freshUser("race");
    const [a, b] = await Promise.all([
      ensurePersonalWorkspace(w.personal, user),
      ensurePersonalWorkspace(w.personal, user),
    ]);
    expect(a.id).toBe(b.id);
    expect(await count(`SELECT count(*) AS n FROM workspaces WHERE created_by = $1`, [user.id])).toBe(1);
    expect(await count(`SELECT count(*) AS n FROM teams WHERE workspace_id = $1`, [a.id])).toBe(2);
  });

  it("list repairs a missing personal workspace and keeps shared ones", async () => {
    const user = await freshUser("repair");
    const shared = await seedWorkspace(db, { name: "Shared" });
    await seedMember(db, { workspaceId: shared.workspaceId, userId: user.id, role: "member" });

    const { workspaces } = await w.service.list(userCtx({ userId: user.id, workspaceId: shared.workspaceId }), undefined);
    expect(workspaces.map((ws) => [ws.kind, ws.role]).sort()).toEqual([
      ["personal", "owner"],
      ["shared", "member"],
    ]);
    const again = await w.service.list(userCtx({ userId: user.id, workspaceId: shared.workspaceId }), undefined);
    expect(again.workspaces).toHaveLength(2);
  });

  it("list still repairs a missing own personal workspace when the user belongs to another user's one (W4-F2)", async () => {
    const host = await freshUser("host");
    const hostWs = await ensurePersonalWorkspace(w.personal, host);
    const guest = await freshUser("guest");
    await seedMember(db, { workspaceId: hostWs.id, userId: guest.id, role: "member" });

    const { workspaces } = await w.service.list(userCtx({ userId: guest.id, workspaceId: hostWs.id }), undefined);
    const own = workspaces.filter((ws) => ws.kind === "personal" && ws.role === "owner");
    expect(own).toHaveLength(1);
    expect(own[0]?.id).not.toBe(hostWs.id);
    expect(await count(`SELECT count(*) AS n FROM workspaces WHERE created_by = $1 AND kind = 'personal'`, [guest.id])).toBe(1);
  });

  it("list for an unknown user creates nothing", async () => {
    const ghost = UserId.parse(newId());
    const { workspaces } = await w.service.list(userCtx({ userId: ghost, workspaceId: randomWorkspaceId() }), undefined);
    expect(workspaces).toEqual([]);
  });
});

describe("get", () => {
  it("returns the workspace, the caller's role and visible teams to a member", async () => {
    const seeded = await seedWorkspace(db, { name: "Acme" });
    const detail = await w.service.get(userCtx({ userId: seeded.userId, workspaceId: seeded.workspaceId }), undefined);
    expect(detail.workspace).toMatchObject({ id: seeded.workspaceId, slug: seeded.slug, name: "Acme", role: "owner" });
    expect(detail.teams).toMatchObject([{ id: seeded.teamId, name: "General", isDefault: true, myRole: "owner" }]);
  });

  it("another user's workspace → NOT_FOUND", async () => {
    const seeded = await seedWorkspace(db);
    const outsider = await freshUser("outsider");
    await expect(
      w.service.get(userCtx({ userId: outsider.id, workspaceId: seeded.workspaceId }), undefined),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("addMember", () => {
  it("member → FORBIDDEN", async () => {
    const seeded = await seedWorkspace(db);
    const member = await seedMember(db, { workspaceId: seeded.workspaceId, role: "member" });
    const target = await freshUser("target");
    await expect(
      w.service.addMember(userCtx({ userId: member.userId, workspaceId: seeded.workspaceId }), {
        userId: target.id,
        role: "member",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("a personal workspace takes no other member, even from its owner (W4-F2)", async () => {
    const owner = await freshUser("pers-owner");
    const personal = await ensurePersonalWorkspace(w.personal, owner);
    const target = await freshUser("pers-target");
    await expect(
      w.service.addMember(userCtx({ userId: owner.id, workspaceId: personal.id }), { userId: target.id, role: "member" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await count(`SELECT count(*) AS n FROM workspace_members WHERE workspace_id = $1`, [personal.id])).toBe(1);
  });

  it("admin adding owner → FORBIDDEN, admin adding admin → ok", async () => {
    const seeded = await seedWorkspace(db);
    const admin = await seedMember(db, { workspaceId: seeded.workspaceId, role: "admin" });
    const target = await freshUser("target");
    const ctx = userCtx({ userId: admin.userId, workspaceId: seeded.workspaceId });
    await expect(w.service.addMember(ctx, { userId: target.id, role: "owner" })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(w.service.addMember(ctx, { userId: target.id, role: "admin" })).resolves.toEqual({
      userId: target.id,
      role: "admin",
    });
  });

  it("owner adding owner → FORBIDDEN", async () => {
    const seeded = await seedWorkspace(db);
    const target = await freshUser("target");
    await expect(
      w.service.addMember(userCtx({ userId: seeded.userId, workspaceId: seeded.workspaceId }), {
        userId: target.id,
        role: "owner",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("unknown user → NOT_FOUND", async () => {
    const seeded = await seedWorkspace(db);
    await expect(
      w.service.addMember(userCtx({ userId: seeded.userId, workspaceId: seeded.workspaceId }), {
        userId: UserId.parse(newId()),
        role: "member",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("owner → row in ctx.workspaceId only, default team joined, member.added, handler fired after commit", async () => {
    const seeded = await seedWorkspace(db);
    const other = await seedWorkspace(db);
    const target = await freshUser("target");
    const seen: Array<{ userId: UserId; workspaceId: WorkspaceId; role: string | null }> = [];
    w.hooks.onAccessChanged(async (e) => {
      if (e.userId !== target.id) return;
      // A fresh query on another connection only sees the row once the write has committed.
      const row = await membership(db, e.workspaceId, e.userId);
      seen.push({ ...e, role: row?.role ?? null });
    });

    const ctx = userCtx({ userId: seeded.userId, workspaceId: seeded.workspaceId });
    await expect(w.service.addMember(ctx, { userId: target.id, role: "admin" })).resolves.toEqual({
      userId: target.id,
      role: "admin",
    });

    expect(seen).toEqual([{ userId: target.id, workspaceId: seeded.workspaceId, role: "admin" }]);
    expect(await membership(db, other.workspaceId, target.id)).toBeNull();
    const teamRows = await db.pool.query<{ team_id: string; role: string; kind: string }>(
      `SELECT tm.team_id, tm.role, t.kind FROM team_members tm JOIN teams t ON t.id = tm.team_id WHERE tm.workspace_id = $1 AND tm.user_id = $2 ORDER BY t.kind DESC`,
      [seeded.workspaceId, target.id],
    );
    expect(teamRows.rows).toMatchObject([
      { team_id: seeded.teamId, role: "member", kind: "team" },
      { role: "owner", kind: "personal" },
    ]);
    const activity = await db.pool.query<{ verb: string; target_id: string; actor_id: string; event: unknown }>(
      `SELECT verb, target_id, actor_id, event FROM activity WHERE workspace_id = $1`,
      [seeded.workspaceId],
    );
    expect(activity.rows).toEqual([
      { verb: "member.added", target_id: target.id, actor_id: seeded.userId, event: { v: 1, event: "member.added", userId: target.id, role: "admin" } },
    ]);
  });

  it("a replay with the same clientMutationId returns the first result without a second row", async () => {
    const seeded = await seedWorkspace(db);
    const target = await freshUser("target");
    const ctx = userCtx({ userId: seeded.userId, workspaceId: seeded.workspaceId, clientMutationId: "add-1" });
    const first = await w.service.addMember(ctx, { userId: target.id, role: "member" });
    const second = await w.service.addMember(ctx, { userId: target.id, role: "member" });
    expect(second).toEqual(first);
    expect(await count(`SELECT count(*) AS n FROM activity WHERE workspace_id = $1`, [seeded.workspaceId])).toBe(1);
  });

  it("an existing member added again under a new mutation id → CONFLICT", async () => {
    const seeded = await seedWorkspace(db);
    const existing = await seedMember(db, { workspaceId: seeded.workspaceId });
    await expect(
      w.service.addMember(userCtx({ userId: seeded.userId, workspaceId: seeded.workspaceId }), {
        userId: existing.userId,
        role: "member",
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("a handler that throws is reported and does not fail the committed write", async () => {
    const seeded = await seedWorkspace(db);
    const target = await freshUser("target");
    const boom = new Error("handler failed");
    w.hooks.onAccessChanged(async (e) => {
      if (e.userId === target.id) throw boom;
    });
    await expect(
      w.service.addMember(userCtx({ userId: seeded.userId, workspaceId: seeded.workspaceId }), {
        userId: target.id,
        role: "member",
      }),
    ).resolves.toMatchObject({ role: "member" });
    expect(w.reportedErrors).toContain(boom);
  });

  it("system ctx: role member ok (written as system), role owner → FORBIDDEN", async () => {
    const seeded = await seedWorkspace(db);
    const target = await freshUser("target");
    const sys = systemCtx({ workspaceId: seeded.workspaceId, requestId: "seed", now: FIXED_NOW, newId });
    await expect(w.service.addMember(sys, { userId: target.id, role: "member" })).resolves.toEqual({
      userId: target.id,
      role: "member",
    });
    const rows = await db.pool.query<{ actor_id: string; actor_kind: string }>(
      `SELECT actor_id, actor_kind FROM activity WHERE workspace_id = $1`,
      [seeded.workspaceId],
    );
    expect(rows.rows).toEqual([{ actor_id: "system", actor_kind: "system" }]);

    const other = await freshUser("owner-target");
    await expect(
      w.service.addMember(
        systemCtx({ workspaceId: seeded.workspaceId, requestId: "seed", now: FIXED_NOW, newId }),
        { userId: other.id, role: "owner" },
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("service shape and helpers", () => {
  it("every service method is an op", () => {
    expect(() => assertEveryMethodIsOp(w.service)).not.toThrow();
  });

  it("getWorkspaceRow returns { id, slug, name } for a seeded workspace and null for an unknown id", async () => {
    const seeded = await seedWorkspace(db, { name: "Row test" });
    await expect(getWorkspaceRow(db, seeded.workspaceId)).resolves.toEqual({
      id: seeded.workspaceId,
      slug: seeded.slug,
      name: "Row test",
    });
    await expect(getWorkspaceRow(db, randomWorkspaceId())).resolves.toBeNull();
  });

  it("userCtx yields a user actor that service.get accepts", async () => {
    const seeded = await seedWorkspace(db);
    const ctx = userCtx({ userId: seeded.userId, workspaceId: seeded.workspaceId, accountIndex: 2 });
    expect(ctx.actor.kind).toBe("user");
    expect(ctx).toMatchObject({ accountIndex: 2, now: FIXED_NOW, workspaceId: seeded.workspaceId });
    await expect(w.service.get(ctx, undefined)).resolves.toMatchObject({ workspace: { id: seeded.workspaceId } });
  });
});
