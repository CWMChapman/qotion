import { TeamId, WorkspaceId, type TeamRole, type TeamVisibility, type UserId, type WorkspaceRole } from "@tn/core/contracts";
import { keyBetween } from "@tn/core/domain";
import { createIdSequence, FIXED_NOW } from "../../../test/harness/clock.ts";
import type { Db } from "../../db/client.ts";
import type { ServiceCtx } from "../../db/ctx.ts";
import { scoped } from "../../db/scoped.ts";
import { runInTx } from "../../db/tx.ts";
import type { WriteDeps } from "../../db/withWrite.ts";
import { newId } from "../../ids.ts";
import type { AuthUser } from "../../infra/auth/port.ts";
import { getUsersByIds } from "../identity/users.ts";
import { seedUser } from "../identity/test-helpers.ts";
import { createWorkspaceAccess } from "./access.ts";
import { createWorkspaceHooks } from "./hooks.ts";
import { createWorkspaceService, ensurePersonalWorkspace } from "./service.ts";
import {
  findById,
  findDefaultTeamId,
  insertMember,
  insertTeam,
  insertTeamMember,
  insertWorkspace,
  lastTeamPosition,
} from "./repo.ts";

/** Lower-case alphanumeric tail of a fresh id: unique per call, valid in a slug and an email. */
function uniqueTag(): string {
  return newId().replaceAll("-", "").slice(-12);
}

/** Test-only: a shared workspace with its owner and an open default "General" team, bypassing `withWrite`. */
export async function seedWorkspace(
  db: Db,
  opts: { owner?: AuthUser; ownerEmail?: string; name?: string } = {},
): Promise<{ workspaceId: WorkspaceId; slug: string; teamId: TeamId; userId: UserId }> {
  const owner =
    opts.owner ?? (await seedUser(db, { email: opts.ownerEmail ?? `owner-${uniqueTag()}@example.test`, name: "Owner" }));
  const workspaceId = WorkspaceId.parse(newId());
  const teamId = TeamId.parse(newId());
  const slug = `ws-${uniqueTag()}`;
  const at = FIXED_NOW;
  await runInTx(db.pool, async (tx) => {
    const s = scoped(tx, workspaceId);
    await insertWorkspace(tx, {
      id: workspaceId,
      slug,
      name: opts.name ?? "Test workspace",
      kind: "shared",
      createdBy: owner.id,
      at,
    });
    await insertMember(s, { userId: owner.id, role: "owner", at });
    await insertTeam(s, {
      id: teamId,
      name: "General",
      visibility: "open",
      isDefault: true,
      position: keyBetween(null, null),
      createdBy: owner.id,
      at,
    });
    await insertTeamMember(s, { teamId, userId: owner.id, role: "owner", at });
  });
  return { workspaceId, slug, teamId, userId: owner.id };
}

/** Test-only: a non-default team; created by the workspace's creator. */
export async function seedTeam(
  db: Db,
  input: { workspaceId: WorkspaceId; name: string; visibility: TeamVisibility },
): Promise<TeamId> {
  const teamId = TeamId.parse(newId());
  await runInTx(db.pool, async (tx) => {
    const workspace = await findById(tx, input.workspaceId);
    if (workspace === null) throw new Error(`seedTeam: unknown workspace ${input.workspaceId}`);
    const s = scoped(tx, input.workspaceId);
    await insertTeam(s, {
      id: teamId,
      name: input.name,
      visibility: input.visibility,
      isDefault: false,
      position: keyBetween(await lastTeamPosition(s), null),
      createdBy: workspace.createdBy,
      at: FIXED_NOW,
    });
  });
  return teamId;
}

/** Test-only: puts an existing workspace member into a team. */
export async function seedTeamMember(
  db: Db,
  input: { workspaceId: WorkspaceId; teamId: TeamId; userId: UserId; role?: TeamRole },
): Promise<void> {
  await runInTx(db.pool, (tx) =>
    insertTeamMember(scoped(tx, input.workspaceId), {
      teamId: input.teamId,
      userId: input.userId,
      role: input.role ?? "member",
      at: FIXED_NOW,
    }),
  );
}

/** Test-only: a workspace member (a fresh user unless `userId` is given), also in the default team as `addMember` does. */
export async function seedMember(
  db: Db,
  input: { workspaceId: WorkspaceId; userId?: UserId; email?: string; role?: WorkspaceRole },
): Promise<{ userId: UserId }> {
  const userId =
    input.userId ?? (await seedUser(db, { email: input.email ?? `member-${uniqueTag()}@example.test`, name: "Member" })).id;
  await runInTx(db.pool, async (tx) => {
    const s = scoped(tx, input.workspaceId);
    await insertMember(s, { userId, role: input.role ?? "member", at: FIXED_NOW });
    const defaultTeamId = await findDefaultTeamId(s);
    if (defaultTeamId !== null) await insertTeamMember(s, { teamId: defaultTeamId, userId, role: "member", at: FIXED_NOW });
  });
  return { userId };
}

const ctxIds = createIdSequence();

/** Test-only: a user-actor `ServiceCtx` with a fixed `now` and ids from a fixed sequence unless overridden. */
export function userCtx(input: {
  userId: UserId;
  workspaceId: WorkspaceId;
  accountIndex?: number;
  now?: Date;
  clientMutationId?: string;
}): ServiceCtx {
  return {
    actor: { kind: "user", userId: input.userId },
    accountIndex: input.accountIndex ?? 0,
    sessionId: "test-session",
    requestId: ctxIds(),
    clientMutationId: input.clientMutationId ?? ctxIds(),
    now: input.now ?? FIXED_NOW,
    workspaceId: input.workspaceId,
  };
}

/**
 * Test-only: the workspaces module wired over a real database with a fixed clock, a silent bus and
 * jobs, and handler failures collected in `reportedErrors` instead of logged.
 */
export function createTestWorkspaces(db: Db) {
  const reportedErrors: unknown[] = [];
  const write: WriteDeps = {
    pool: db.pool,
    jobs: {
      enqueue: async () => undefined,
      register: async () => undefined,
      schedule: async () => undefined,
      start: async () => undefined,
      stop: async () => undefined,
    },
    bus: { publish: () => undefined, subscribe: () => () => undefined, close: async () => undefined },
    newId,
    afterActivity: [],
  };
  const personal = { orm: db.orm, write, newId, clock: { now: () => FIXED_NOW } };
  const hooks = createWorkspaceHooks({
    ensurePersonalWorkspace: (user) => ensurePersonalWorkspace(personal, user),
    reportError: (err) => reportedErrors.push(err),
  });
  const service = createWorkspaceService({
    ...personal,
    pool: db.pool,
    hooks,
    users: { getUsersByIds: (ids) => getUsersByIds(db, ids) },
  });
  const access = createWorkspaceAccess({ orm: db.orm });
  return { service, access, hooks, personal, write, reportedErrors };
}
