import {
  TeamMemberDiffV1,
  TeamMemberRoleChangedDiffV1,
  TeamUserDiffV1,
  type JoinTeamResponse,
  type ListTeamJoinRequestsResponse,
  type ListTeamMembersResponse,
  type TeamId,
  type TeamMember,
  type TeamMemberResponse,
  type TeamRole,
  type UserId,
} from "@tn/core/contracts";
import { can, teamJoinOutcome, type AccessFacts } from "@tn/core/domain";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { scopedRead, type Scoped } from "../../../../db/scoped.ts";
import { withWrite, type WriteDeps } from "../../../../db/withWrite.ts";
import { AppError } from "../../../../errors.ts";
import type { AuthUser } from "../../../../infra/auth/port.ts";
import type { WorkspaceHooks } from "../../hooks.ts";
import { op } from "../../op.ts";
import type { TeamGate } from "../../team-gate.ts";
import {
  countTeamOwnersForUpdate,
  deleteJoinRequest,
  deleteTeamMemberRow,
  findJoinRequest,
  findTeamMember,
  insertJoinRequest,
  insertTeamMemberRow,
  isWorkspaceMember,
  listJoinRequests,
  listTeamMembers,
  updateTeamMemberRoleRow,
  type TeamMemberRow,
} from "./repo.ts";

/** Inside a write pass its transaction as `on`: a second pooled connection there can deadlock the pool. */
export type UserDirectory = { getUsersByIds(ids: UserId[], on?: Scoped["tx"]): Promise<AuthUser[]> };

export type TeamMembershipServiceDeps = {
  orm: NodePgDatabase;
  write: WriteDeps;
  gate: Pick<TeamGate, "teamFacts">;
  hooks: Pick<WorkspaceHooks, "emitAccessChanged">;
  users: UserDirectory;
};

export type TeamInput = { teamId: TeamId };
export type TeamMemberNames = { members: { userId: UserId; name: string; role: TeamRole }[] };
export type TeamUserInput = { teamId: TeamId; userId: UserId };
export type TeamUserRoleInput = { teamId: TeamId; userId: UserId; role: TeamRole };

function isWsAdminOrOwner(facts: AccessFacts): boolean {
  return facts.membership?.role === "owner" || facts.membership?.role === "admin";
}

async function usersById(users: UserDirectory, ids: UserId[], on?: Scoped["tx"]): Promise<Map<UserId, AuthUser>> {
  if (ids.length === 0) return new Map();
  const found = await users.getUsersByIds(ids, on);
  return new Map(found.map((u) => [u.id, u]));
}

function toTeamMember(row: TeamMemberRow, profile: AuthUser | undefined): TeamMember {
  return { userId: row.userId, name: profile?.name ?? "", image: profile?.image ?? null, role: row.role };
}

async function hydrateTeamMember(users: UserDirectory, row: TeamMemberRow, on: Scoped["tx"]): Promise<TeamMember> {
  const map = await usersById(users, [row.userId], on);
  return toTeamMember(row, map.get(row.userId));
}

async function replayMemberResponse(
  deps: Pick<TeamMembershipServiceDeps, "users">,
  s: Scoped,
  input: TeamUserInput,
): Promise<TeamMemberResponse> {
  const current = await findTeamMember(s, input.teamId, input.userId);
  if (current === null) throw new AppError("NOT_FOUND");
  return { member: await hydrateTeamMember(deps.users, current, s.tx) };
}

async function assertCanDropOwnerRole(s: Scoped, teamId: TeamId, facts: AccessFacts): Promise<void> {
  if (isWsAdminOrOwner(facts)) return;
  if ((await countTeamOwnersForUpdate(s, teamId)) <= 1) {
    throw new AppError("LAST_OWNER", "cannot remove or demote the last team owner");
  }
}

function assertNotPersonalTeam(facts: AccessFacts): void {
  if (facts.team?.kind === "personal") {
    throw new AppError("FORBIDDEN", "cannot modify membership of a personal team");
  }
}

function makeListMembers(deps: TeamMembershipServiceDeps) {
  return op<TeamInput, ListTeamMembersResponse>("workspace.list_members", deps.gate.teamFacts, async (ctx, input) => {
    const rows = await listTeamMembers(scopedRead(deps.orm, ctx.workspaceId), input.teamId);
    const map = await usersById(
      deps.users,
      rows.map((r) => r.userId),
    );
    return { members: rows.map((r) => toTeamMember(r, map.get(r.userId))) };
  });
}

/** Names and team roles only (no email), so an agent may call it; the team's pages must be readable. */
function makeListMemberNames(deps: TeamMembershipServiceDeps) {
  return op<TeamInput, TeamMemberNames>("workspace.list_member_names", deps.gate.teamFacts, async (ctx, input, facts) => {
    // `team.read` also passes for a closed team the actor is not in; its members stay hidden here.
    if (ctx.actor.kind === "system" || !can(ctx.actor, "page.read", facts)) throw new AppError("NOT_FOUND");
    const rows = await listTeamMembers(scopedRead(deps.orm, ctx.workspaceId), input.teamId);
    const map = await usersById(deps.users, rows.map((r) => r.userId));
    return { members: rows.map((r) => ({ userId: r.userId, name: map.get(r.userId)?.name ?? "", role: r.role })) };
  });
}

function makeAddMember(deps: TeamMembershipServiceDeps) {
  return op<TeamUserRoleInput, TeamMemberResponse>("team.manage", deps.gate.teamFacts, async (ctx, input, f) => {
    assertNotPersonalTeam(f);
    const response = await withWrite<TeamMemberResponse>(deps.write, ctx, {
      intent: { verb: "team.member_added", targetType: "team_member", targetId: input.userId },
      run: async (_tx, s) => {
        if (!(await isWorkspaceMember(s, input.userId))) throw new AppError("NOT_FOUND");
        const inserted = await insertTeamMemberRow(s, {
          teamId: input.teamId,
          userId: input.userId,
          role: input.role,
          at: ctx.now,
        });
        if (!inserted) throw new AppError("CONFLICT", "already a team member");
        await deleteJoinRequest(s, { teamId: input.teamId, userId: input.userId });
        return {
          result: {
            member: await hydrateTeamMember(
              deps.users,
              { userId: input.userId, role: input.role, createdAt: ctx.now },
              s.tx,
            ),
          },
          activity: {
            verb: "team.member_added",
            targetType: "team_member",
            targetId: input.userId,
            teamId: input.teamId,
            diff: TeamMemberDiffV1.parse({ v: 1, teamId: input.teamId, userId: input.userId, role: input.role }),
          },
        };
      },
      replay: (_tx, s) => replayMemberResponse(deps, s, input),
    });
    await deps.hooks.emitAccessChanged(input.userId, ctx.workspaceId);
    return response;
  });
}

function makeSetMemberRole(deps: TeamMembershipServiceDeps) {
  return op<TeamUserRoleInput, TeamMemberResponse>("team.manage", deps.gate.teamFacts, (ctx, input, f) => {
    assertNotPersonalTeam(f);
    return withWrite(deps.write, ctx, {
      intent: { verb: "team.member_role_changed", targetType: "team_member", targetId: input.userId },
      run: async (_tx, s) => {
        const target = await findTeamMember(s, input.teamId, input.userId);
        if (target === null) throw new AppError("NOT_FOUND");
        if (target.role === "owner" && input.role === "member") {
          await assertCanDropOwnerRole(s, input.teamId, f);
        }
        const updated = await updateTeamMemberRoleRow(s, input);
        if (updated === null) throw new AppError("NOT_FOUND");
        return {
          result: { member: await hydrateTeamMember(deps.users, updated, s.tx) },
          activity: {
            verb: "team.member_role_changed",
            targetType: "team_member",
            targetId: input.userId,
            teamId: input.teamId,
            diff: TeamMemberRoleChangedDiffV1.parse({
              v: 1,
              teamId: input.teamId,
              userId: input.userId,
              from: target.role,
              to: input.role,
            }),
          },
        };
      },
      replay: (_tx, s) => replayMemberResponse(deps, s, input),
    });
  });
}

function makeRemoveMember(deps: TeamMembershipServiceDeps) {
  return op<TeamUserInput, void>("team.read", deps.gate.teamFacts, async (ctx, input, f) => {
    assertNotPersonalTeam(f);
    if (ctx.actor.kind !== "user") throw new AppError("FORBIDDEN");
    const isSelf = ctx.actor.userId === input.userId;
    if (!isSelf && !can(ctx.actor, "team.manage", f)) throw new AppError("FORBIDDEN");
    const verb = isSelf ? "team.member_left" : "team.member_removed";
    await withWrite(deps.write, ctx, {
      intent: { verb, targetType: "team_member", targetId: input.userId },
      run: async (_tx, s) => {
        const target = await findTeamMember(s, input.teamId, input.userId);
        if (target === null) throw new AppError("NOT_FOUND");
        if (target.role === "owner") await assertCanDropOwnerRole(s, input.teamId, f);
        await deleteTeamMemberRow(s, input);
        return {
          result: undefined,
          activity: {
            verb,
            targetType: "team_member",
            targetId: input.userId,
            teamId: input.teamId,
            diff: TeamMemberDiffV1.parse({ v: 1, teamId: input.teamId, userId: input.userId, role: target.role }),
          },
        };
      },
      replay: async () => undefined,
    });
    await deps.hooks.emitAccessChanged(input.userId, ctx.workspaceId);
  });
}

function makeJoin(deps: TeamMembershipServiceDeps) {
  return op<TeamInput, JoinTeamResponse>("team.read", deps.gate.teamFacts, async (ctx, input, f) => {
    assertNotPersonalTeam(f);
    if (ctx.actor.kind !== "user") throw new AppError("FORBIDDEN");
    if (f.team === undefined) throw new AppError("NOT_FOUND");
    const outcome = teamJoinOutcome(f.team.visibility);
    if (outcome === "deny") throw new AppError("FORBIDDEN");
    if (!can(ctx.actor, outcome === "join" ? "team.join" : "team.request_join", f)) throw new AppError("FORBIDDEN");
    const userId = ctx.actor.userId;
    const isJoin = outcome === "join";
    const intent = isJoin
      ? { verb: "team.joined", targetType: "team_member", targetId: userId }
      : { verb: "team.join_requested", targetType: "team_join_request", targetId: userId };
    const response = await withWrite<JoinTeamResponse>(deps.write, ctx, {
      intent,
      run: async (_tx, s) => {
        if (isJoin) {
          await insertTeamMemberRow(s, { teamId: input.teamId, userId, role: "member", at: ctx.now });
          await deleteJoinRequest(s, { teamId: input.teamId, userId });
        } else {
          await insertJoinRequest(s, { teamId: input.teamId, userId, at: ctx.now });
        }
        return {
          result: { status: isJoin ? "joined" : "requested" },
          activity: { ...intent, teamId: input.teamId, diff: TeamUserDiffV1.parse({ v: 1, teamId: input.teamId, userId }) },
        };
      },
      replay: async (_tx, s) => {
        if ((await findTeamMember(s, input.teamId, userId)) !== null) return { status: "joined" };
        if ((await findJoinRequest(s, { teamId: input.teamId, userId })) !== null) return { status: "requested" };
        return { status: isJoin ? "joined" : "requested" };
      },
    });
    if (response.status === "joined") await deps.hooks.emitAccessChanged(userId, ctx.workspaceId);
    return response;
  });
}

function makeListRequests(deps: TeamMembershipServiceDeps) {
  return op<TeamInput, ListTeamJoinRequestsResponse>("team.manage", deps.gate.teamFacts, async (ctx, input, f) => {
    assertNotPersonalTeam(f);
    const rows = await listJoinRequests(scopedRead(deps.orm, ctx.workspaceId), input.teamId);
    const map = await usersById(
      deps.users,
      rows.map((r) => r.userId),
    );
    return {
      requests: rows.map((r) => {
        const profile = map.get(r.userId);
        return {
          userId: r.userId,
          name: profile?.name ?? "",
          image: profile?.image ?? null,
          createdAt: r.createdAt.toISOString(),
        };
      }),
    };
  });
}

function makeApprove(deps: TeamMembershipServiceDeps) {
  return op<TeamUserInput, void>("team.manage", deps.gate.teamFacts, async (ctx, input, f) => {
    assertNotPersonalTeam(f);
    await withWrite(deps.write, ctx, {
      intent: { verb: "team.request_approved", targetType: "team_join_request", targetId: input.userId },
      run: async (_tx, s) => {
        if (!(await deleteJoinRequest(s, input))) throw new AppError("NOT_FOUND");
        if (!(await isWorkspaceMember(s, input.userId))) throw new AppError("NOT_FOUND");
        await insertTeamMemberRow(s, { teamId: input.teamId, userId: input.userId, role: "member", at: ctx.now });
        return {
          result: undefined,
          activity: {
            verb: "team.request_approved",
            targetType: "team_join_request",
            targetId: input.userId,
            teamId: input.teamId,
            diff: TeamUserDiffV1.parse({ v: 1, teamId: input.teamId, userId: input.userId }),
          },
        };
      },
      replay: async () => undefined,
    });
    await deps.hooks.emitAccessChanged(input.userId, ctx.workspaceId);
  });
}

function makeDeny(deps: TeamMembershipServiceDeps) {
  return op<TeamUserInput, void>("team.manage", deps.gate.teamFacts, async (ctx, input, f) => {
    assertNotPersonalTeam(f);
    await withWrite(deps.write, ctx, {
      intent: { verb: "team.request_denied", targetType: "team_join_request", targetId: input.userId },
      run: async (_tx, s) => {
        if (!(await deleteJoinRequest(s, input))) throw new AppError("NOT_FOUND");
        return {
          result: undefined,
          activity: {
            verb: "team.request_denied",
            targetType: "team_join_request",
            targetId: input.userId,
            teamId: input.teamId,
            diff: TeamUserDiffV1.parse({ v: 1, teamId: input.teamId, userId: input.userId }),
          },
        };
      },
      replay: async () => undefined,
    });
    // The requester's open Teamspaces list still says "Requested": make it re-read.
    await deps.hooks.emitAccessChanged(input.userId, ctx.workspaceId);
  });
}

export function createTeamMembershipService(deps: TeamMembershipServiceDeps) {
  return {
    listMembers: makeListMembers(deps),
    listMemberNames: makeListMemberNames(deps),
    addMember: makeAddMember(deps),
    setMemberRole: makeSetMemberRole(deps),
    removeMember: makeRemoveMember(deps),
    join: makeJoin(deps),
    listRequests: makeListRequests(deps),
    approve: makeApprove(deps),
    deny: makeDeny(deps),
  };
}

export type TeamMembershipService = ReturnType<typeof createTeamMembershipService>;
