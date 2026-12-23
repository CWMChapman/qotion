import { WorkspaceId, type UserId } from "@tn/core/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { systemCtx, type ActorCtx } from "../../../db/ctx.ts";
import { newId } from "../../../ids.ts";
import { seedUser } from "../../identity/test-helpers.ts";
import { assertEveryMethodIsOp } from "../op.ts";
import { ensurePersonalWorkspace } from "../service.ts";
import { createTestWorkspaces, seedMember, seedWorkspace, userCtx } from "../test-helpers.ts";
import { createManageService } from "./service.ts";

const db = getTestDb();
const w = createTestWorkspaces(db);
const manage = createManageService({ orm: db.orm, write: w.write, newId, access: w.access, hooks: w.hooks });

const freshUser = (tag: string) => seedUser(db, { email: `${tag}-${newId().slice(-12)}@example.test`, name: `User ${tag}` });

function actorOnlyCtx(userId: UserId, clientMutationId: string): ActorCtx {
  return {
    actor: { kind: "user", userId },
    accountIndex: 0,
    sessionId: "test-session",
    requestId: newId(),
    clientMutationId,
    now: FIXED_NOW,
  };
}

afterAll(async () => {
  await closeTestDb();
});

describe("manage service", () => {
  it("every exported method is an op or selfOp", () => {
    expect(() => assertEveryMethodIsOp(manage)).not.toThrow();
  });

  it("create -> owner + open default General + counters row + activity in new workspace, kind shared", async () => {
    const user = await freshUser("creator");
    const created = await manage.create(actorOnlyCtx(user.id, `mut-${newId()}`), { name: "Acme Corp", icon: "🏢" });
    const wsId = created.workspace.id;

    expect(created.workspace).toMatchObject({
      name: "Acme Corp",
      icon: "🏢",
      kind: "shared",
      role: "owner",
    });

    const members = await db.pool.query<{ role: string }>(
      `SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`,
      [wsId, user.id],
    );
    expect(members.rows).toEqual([{ role: "owner" }]);

    const teams = await db.pool.query<{ id: string; name: string; visibility: string; kind: string; is_default: boolean }>(
      `SELECT id, name, visibility, kind, is_default FROM teams WHERE workspace_id = $1 ORDER BY position`,
      [wsId],
    );
    expect(teams.rows).toMatchObject([
      { name: "General", visibility: "open", kind: "team", is_default: true },
      { name: "Private", visibility: "private", kind: "personal", is_default: false },
    ]);

    const teamMembers = await db.pool.query<{ role: string }>(
      `SELECT role FROM team_members WHERE workspace_id = $1 AND team_id = $2 AND user_id = $3`,
      [wsId, teams.rows[0]?.id, user.id],
    );
    expect(teamMembers.rows).toEqual([{ role: "owner" }]);

    const counters = await db.pool.query<{ seq: string }>(
      `SELECT seq FROM workspace_counters WHERE workspace_id = $1`,
      [wsId],
    );
    expect(counters.rows).toEqual([{ seq: "1" }]);

    const activity = await db.pool.query<{ verb: string; target_id: string; diff: unknown }>(
      `SELECT verb, target_id, diff FROM activity WHERE workspace_id = $1`,
      [wsId],
    );
    expect(activity.rows).toEqual([
      { verb: "workspace.created", target_id: wsId, diff: { v: 1, changed: ["name", "icon"] } },
    ]);
  });

  it("user with personal workspace creates two shared ones -> both shared, personal untouched, no 23505", async () => {
    const user = await freshUser("multi");
    const personal = await ensurePersonalWorkspace(
      { orm: db.orm, write: w.write, newId, clock: { now: () => FIXED_NOW } },
      user,
    );
    const first = await manage.create(actorOnlyCtx(user.id, `mut-${newId()}`), { name: "Shared One" });
    const second = await manage.create(actorOnlyCtx(user.id, `mut-${newId()}`), { name: "Shared One" });

    expect(personal.kind).toBe("personal");
    expect(first.workspace.kind).toBe("shared");
    expect(second.workspace.kind).toBe("shared");
    expect(first.workspace.id).not.toBe(personal.id);
    expect(second.workspace.id).not.toBe(first.workspace.id);
    expect(second.workspace.slug).toBe(`${first.workspace.slug}-2`);

    const rows = await db.pool.query<{ id: string; kind: string }>(
      `SELECT id, kind FROM workspaces WHERE created_by = $1 ORDER BY kind, slug`,
      [user.id],
    );
    expect(rows.rows).toHaveLength(3);
  });

  it("retry with same clientMutationId -> same workspace, one row", async () => {
    const user = await freshUser("retry");
    const mutId = `mut-retry-${newId()}`;
    const first = await manage.create(actorOnlyCtx(user.id, mutId), { name: "Retry WS" });
    const second = await manage.create(actorOnlyCtx(user.id, mutId), { name: "Retry WS" });

    expect(second).toEqual(first);
    const wsRows = await db.pool.query<{ id: string }>(
      `SELECT id FROM workspaces WHERE id = $1`,
      [first.workspace.id],
    );
    expect(wsRows.rows).toHaveLength(1);
    const actRows = await db.pool.query<{ id: string }>(
      `SELECT id FROM activity WHERE workspace_id = $1`,
      [first.workspace.id],
    );
    expect(actRows.rows).toHaveLength(1);
  });

  it("update -> owner/admin succeed, member -> 403 FORBIDDEN", async () => {
    const seeded = await seedWorkspace(db, { name: "Original" });
    const member = await seedMember(db, { workspaceId: seeded.workspaceId, role: "member" });

    await expect(
      manage.update(userCtx({ userId: member.userId, workspaceId: seeded.workspaceId }), { name: "Nope" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    const updated = await manage.update(
      userCtx({ userId: seeded.userId, workspaceId: seeded.workspaceId }),
      { name: "Renamed", icon: "🚀" },
    );
    expect(updated.workspace).toMatchObject({ id: seeded.workspaceId, name: "Renamed", icon: "🚀", role: "owner" });

    const cleared = await manage.update(
      userCtx({ userId: seeded.userId, workspaceId: seeded.workspaceId }),
      { icon: null },
    );
    expect(cleared.workspace.icon).toBeNull();
  });

  it("agent and system create -> 403 FORBIDDEN", async () => {
    const user = await freshUser("agent");
    const agentCtx: ActorCtx = {
      actor: { kind: "agent", userId: user.id, clientId: "cli-1", scope: "read_write" },
      accountIndex: 0,
      sessionId: "test-session",
      requestId: newId(),
      clientMutationId: `mut-${newId()}`,
      now: FIXED_NOW,
    };
    await expect(manage.create(agentCtx, { name: "Agent WS" })).rejects.toMatchObject({ code: "FORBIDDEN" });

    const sysCtx = systemCtx({
      workspaceId: WorkspaceId.parse(newId()),
      requestId: newId(),
      now: FIXED_NOW,
      newId,
    });
    await expect(manage.create(sysCtx, { name: "Sys WS" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
