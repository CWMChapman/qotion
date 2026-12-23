import {
  TeamId,
  WorkspaceId,
  WorkspaceRole,
  type UserId,
  type WorkspaceDetail,
  type WorkspacesResponse,
  type WorkspaceSummary,
} from "@tn/core/contracts";
import { keyBetween } from "@tn/core/domain";
import { z } from "zod";
import { subjectOf, type ServiceCtx } from "../../db/ctx.ts";
import { scopedRead, type Scoped } from "../../db/scoped.ts";
import { withWrite, type WriteDeps } from "../../db/withWrite.ts";
import { AppError } from "../../errors.ts";
import type { Clock } from "../../ids.ts";
import type { AuthUser } from "../../infra/auth/port.ts";
import type { WorkspaceHooks } from "./hooks.ts";
import { op, selfOp } from "./op.ts";
import { ensurePersonalTeamInTx } from "./personal-team.ts";
import { getLastWorkspaceId } from "./prefs/repo.ts";
import {
  findById,
  findDefaultTeamId,
  findPersonal,
  insertMember,
  insertTeam,
  insertTeamMember,
  insertWorkspace,
  isUniqueViolation,
  listForUser,
  membership,
  teamsVisibleTo,
  type Conn,
  type WorkspaceRow,
} from "./repo.ts";

export type PersonalWorkspaceDeps = {
  orm: Conn["orm"];
  write: WriteDeps;
  newId: () => string;
  clock: Clock;
};

export type WorkspaceServiceDeps = PersonalWorkspaceDeps & {
  pool: WriteDeps["pool"];
  hooks: Pick<WorkspaceHooks, "emitAccessChanged">;
  users: { getUsersByIds(ids: UserId[]): Promise<AuthUser[]> };
};

export type AddMemberInput = { userId: UserId; role: WorkspaceRole };
export type AddedMember = { userId: UserId; role: WorkspaceRole };

const PERSONAL_UNIQUE = "workspaces_personal_uq";
const SLUG_UNIQUE = "workspaces_slug_unique";
const SLUG_ATTEMPTS = 3;
const SLUG_LOCAL_MAX = 40;
const NAME_MAX = 100;
const NAME_SUFFIX = "'s workspace";
const ROLE_RANK: Record<WorkspaceRole, number> = { owner: 3, admin: 2, member: 1 };
const MemberAddedEvent = z.object({ v: z.literal(1), event: z.literal("member.added"), role: WorkspaceRole });

function slugFor(user: AuthUser, id: string): string {
  const local = user.email.split("@")[0] ?? "";
  const clean = local
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_LOCAL_MAX)
    .replace(/-+$/g, "");
  const random = parseInt(id.replaceAll("-", "").slice(-8), 16).toString(36).slice(-4).padStart(4, "0");
  return `${clean === "" ? "user" : clean}-${random}`;
}

function nameFor(user: AuthUser): string {
  const owner = user.name.trim() === "" ? (user.email.split("@")[0] ?? "My") : user.name.trim();
  return `${owner.slice(0, NAME_MAX - NAME_SUFFIX.length)}${NAME_SUFFIX}`;
}

function personalSummary(row: WorkspaceRow): WorkspaceSummary {
  return { id: row.id, slug: row.slug, name: row.name, icon: row.icon, kind: row.kind, role: "owner" };
}

async function createPersonal(deps: PersonalWorkspaceDeps, user: AuthUser): Promise<WorkspaceSummary> {
  const workspaceId = WorkspaceId.parse(deps.newId());
  const teamId = TeamId.parse(deps.newId());
  const ctx: ServiceCtx = {
    actor: { kind: "user", userId: user.id },
    accountIndex: null,
    sessionId: null,
    requestId: deps.newId(),
    clientMutationId: `personal:${user.id}`,
    now: deps.clock.now(),
    workspaceId,
  };
  const created: WorkspaceRow = {
    id: workspaceId,
    slug: slugFor(user, workspaceId),
    name: nameFor(user),
    icon: null,
    kind: "personal",
    createdBy: user.id,
  };
  return withWrite(deps.write, ctx, {
    intent: { verb: "workspace.created", targetType: "workspace", targetId: workspaceId },
    run: async (tx, s) => {
      const at = ctx.now;
      await insertWorkspace(tx, { ...created, at });
      await insertMember(s, { userId: user.id, role: "owner", at });
      await insertTeam(s, {
        id: teamId,
        name: "General",
        visibility: "open",
        isDefault: true,
        position: keyBetween(null, null),
        createdBy: user.id,
        at,
      });
      await insertTeamMember(s, { teamId, userId: user.id, role: "owner", at });
      await ensurePersonalTeamInTx(s, { userId: user.id, at, newId: deps.newId });
      return {
        result: personalSummary(created),
        activity: { verb: "workspace.created", targetType: "workspace", targetId: workspaceId },
      };
    },
    replay: async (tx, s) => {
      const row = await findById(tx, s.workspaceId);
      if (row === null) throw new AppError("NOT_FOUND");
      return personalSummary(row);
    },
  });
}

/**
 * The user's personal workspace, created when missing. Written as the new user with
 * "General" as the open default team. Safe under races: the loser of the `workspaces_personal_uq`
 * unique rolls back and returns the winner's workspace; a rare slug collision retries with a new id.
 */
export async function ensurePersonalWorkspace(deps: PersonalWorkspaceDeps, user: AuthUser): Promise<WorkspaceSummary> {
  const db = { orm: deps.orm };
  for (let attempt = 0; attempt < SLUG_ATTEMPTS; attempt += 1) {
    const existing = await findPersonal(db, user.id);
    if (existing !== null) return personalSummary(existing);
    try {
      return await createPersonal(deps, user);
    } catch (err) {
      if (!isUniqueViolation(err, PERSONAL_UNIQUE) && !isUniqueViolation(err, SLUG_UNIQUE)) throw err;
    }
  }
  const raced = await findPersonal(db, user.id);
  if (raced === null) throw new AppError("CONFLICT", "could not allocate a workspace slug");
  return personalSummary(raced);
}

/** The granting rule: never `owner` (system included), never above the actor's own role. */
function assertMayGrant(role: WorkspaceRole, actorRole: WorkspaceRole | null): void {
  if (role === "owner") throw new AppError("FORBIDDEN");
  if (actorRole !== null && ROLE_RANK[role] > ROLE_RANK[actorRole]) throw new AppError("FORBIDDEN");
}

async function addMemberRows(p: {
  s: Scoped;
  at: Date;
  input: AddMemberInput;
  newId: () => string;
}): Promise<AddedMember> {
  const { s, at, input, newId } = p;
  const added = await insertMember(s, { userId: input.userId, role: input.role, at });
  if (!added) throw new AppError("CONFLICT", "already a member");
  const teamId = await findDefaultTeamId(s);
  if (teamId === null) throw new Error(`workspace ${s.workspaceId} has no default team`);
  await insertTeamMember(s, { teamId, userId: input.userId, role: "member", at });
  await ensurePersonalTeamInTx(s, { userId: input.userId, at, newId });
  return { userId: input.userId, role: input.role };
}

export function createWorkspaceService(deps: WorkspaceServiceDeps) {
  const db = { orm: deps.orm };

  const facts = async (ctx: ServiceCtx) => ({
    workspaceId: ctx.workspaceId,
    membership: await membership(db, ctx.workspaceId, subjectOf(ctx).userId),
  });

  const list = selfOp<undefined, WorkspacesResponse>(async (ctx) => {
    const userId = ctx.actor.userId;
    let workspaces = await listForUser(db, userId);
    // Ownership, not kind: being a member of someone else's personal workspace must not hide a missing own one.
    if ((await findPersonal(db, userId)) === null) {
      // Self-heal: the sign-up hook may have failed or predate this code.
      const [user] = await deps.users.getUsersByIds([userId]);
      if (user !== undefined) {
        await ensurePersonalWorkspace(deps, user);
        workspaces = await listForUser(db, userId);
      }
    }
    const rawLastId = await getLastWorkspaceId(deps.orm, userId);
    const lastWorkspaceId = rawLastId !== null && workspaces.some((w) => w.id === rawLastId) ? rawLastId : null;
    return { workspaces, lastWorkspaceId };
  });

  const get = op<undefined, WorkspaceDetail>("workspace.read", facts, async (ctx, _input, f) => {
    // The system actor has no role to report; it never reads through this op.
    if (f.membership === null) throw new AppError("FORBIDDEN");
    const row = await findById(db, ctx.workspaceId);
    if (row === null) throw new AppError("NOT_FOUND");
    const teams = await teamsVisibleTo(scopedRead(deps.orm, ctx.workspaceId), subjectOf(ctx).userId);
    return {
      workspace: { id: row.id, slug: row.slug, name: row.name, icon: row.icon, kind: row.kind, role: f.membership.role },
      teams,
    };
  });

  const addMember = op<AddMemberInput, AddedMember>("workspace.manage_members", facts, async (ctx, input, f) => {
    assertMayGrant(input.role, f.membership?.role ?? null);
    // A personal workspace has exactly one member, its owner.
    if ((await findById(db, ctx.workspaceId))?.kind === "personal") throw new AppError("FORBIDDEN");
    const found = await deps.users.getUsersByIds([input.userId]);
    if (found.length === 0) throw new AppError("NOT_FOUND");
    const result = await withWrite(deps.write, ctx, {
      intent: { verb: "member.added", targetType: "member", targetId: input.userId },
      run: async (_tx, s) => ({
        result: await addMemberRows({ s, at: ctx.now, input, newId: deps.newId }),
        activity: {
          verb: "member.added",
          targetType: "member",
          targetId: input.userId,
          workspaceWide: true,
          event: { v: 1, event: "member.added", userId: input.userId, role: input.role },
        },
      }),
      replay: async (_tx, _s, prior) => ({ userId: input.userId, role: MemberAddedEvent.parse(prior.event).role }),
    });
    // After the write has committed (O-21): handlers read the new row through their own queries.
    await deps.hooks.emitAccessChanged(input.userId, ctx.workspaceId);
    return result;
  });

  return { list, get, addMember };
}

export type WorkspaceService = ReturnType<typeof createWorkspaceService>;
