import {
  TeamChangedDiffV1,
  TeamDeletedDiffV1,
  TeamId,
  type CreateTeamRequest,
  type DeleteTeamRequest,
  type ListTeamsResponse,
  type TeamListItem,
  type TeamResponse,
  type TeamVisibility,
  type UpdateTeamRequest,
} from "@tn/core/contracts";
import { can, keyBetween } from "@tn/core/domain";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { ServiceCtx } from "../../../db/ctx.ts";
import { scopedRead, type Scoped } from "../../../db/scoped.ts";
import type { WriteTx } from "../../../db/tx.ts";
import { withWrite, type WriteDeps } from "../../../db/withWrite.ts";
import { AppError } from "../../../errors.ts";
import { createWorkspaceAccess, type WorkspaceAccess } from "../access.ts";
import type { WorkspaceHooks } from "../hooks.ts";
import { listMemberIds } from "../members/repo.ts";
import { op, type Op } from "../op.ts";
import { ensurePersonalTeamInTx } from "../personal-team.ts";
import { createTeamGate } from "../team-gate.ts";
import {
  deleteTeam,
  findTeamForUpdate,
  getTeamListItem,
  insertTeam,
  insertTeamMember,
  lastTeamPosition,
  listTeams,
  listWorkspaceMembersNotInTeam,
  updateTeam,
  type TeamRow,
} from "./repo.ts";

export type TeamServiceDeps = {
  orm: NodePgDatabase;
  write: WriteDeps;
  access: Pick<WorkspaceAccess, "accessFacts">;
  hooks: Pick<WorkspaceHooks, "emitAccessChanged" | "runTeamDeleting" | "emitTeamDeleted">;
  log: { error: (obj: unknown, msg?: string) => void };
  newId: () => string;
};

export type UpdateTeamInput = { teamId: TeamId } & UpdateTeamRequest;
export type RemoveTeamInput = { teamId: TeamId } & DeleteTeamRequest;

export type TeamService = {
  list: Op<undefined, ListTeamsResponse>;
  create: Op<CreateTeamRequest, TeamResponse>;
  update: Op<UpdateTeamInput, TeamResponse>;
  remove: Op<RemoveTeamInput, void>;
};

const VISIBILITY_RANK: Readonly<Record<TeamVisibility, number>> = {
  private: 0,
  closed: 1,
  open: 2,
};

function isVisibilityNarrowed(from: TeamVisibility, to: TeamVisibility): boolean {
  return VISIBILITY_RANK[to] < VISIBILITY_RANK[from];
}

function collectChangedFields(
  existing: TeamRow,
  input: UpdateTeamRequest,
): Array<"name" | "icon" | "visibility"> {
  const changed: Array<"name" | "icon" | "visibility"> = [];
  if (input.name !== undefined && input.name !== existing.name) changed.push("name");
  if (input.icon !== undefined && input.icon !== existing.icon) changed.push("icon");
  if (input.visibility !== undefined && input.visibility !== existing.visibility) changed.push("visibility");
  return changed;
}

async function runCreateTeam(
  deps: TeamServiceDeps,
  ctx: ServiceCtx & { actor: { kind: "user" | "agent" } },
  input: CreateTeamRequest,
): Promise<TeamResponse> {
  const actorUserId = ctx.actor.userId;
  const response = await withWrite<TeamResponse>(deps.write, ctx, {
    intent: { verb: "team.created", targetType: "team" },
    run: async (_tx, s) => {
      const teamId = TeamId.parse(deps.newId());
      const position = keyBetween(await lastTeamPosition(s), null);
      const icon = input.icon ?? null;
      await insertTeam(s, {
        id: teamId,
        name: input.name,
        icon,
        visibility: input.visibility,
        position,
        createdBy: actorUserId,
        at: ctx.now,
      });
      await insertTeamMember(s, { teamId, userId: actorUserId, role: "owner", at: ctx.now });
      const changed: Array<"name" | "icon" | "visibility"> =
        input.icon !== undefined ? ["name", "icon", "visibility"] : ["name", "visibility"];
      const diff = TeamChangedDiffV1.parse({ v: 1, teamId, changed, visibility: input.visibility });
      const team: TeamListItem = {
        id: teamId,
        name: input.name,
        icon,
        visibility: input.visibility,
        kind: "team",
        memberCount: 1,
        myRole: "owner",
        requested: false,
        isDefault: false,
      };
      return {
        result: { team },
        activity: { verb: "team.created", targetType: "team", targetId: teamId, teamId, diff },
      };
    },
    replay: async (tx, s, prior) => {
      const teamId = TeamId.parse(prior.targetId);
      const team = await getTeamListItem({ orm: tx.orm, workspaceId: s.workspaceId }, teamId, actorUserId);
      if (team === null) throw new AppError("NOT_FOUND");
      return { team };
    },
  });
  // The creator's open sockets learned their teams at connect time; refresh them and their sidebars.
  await deps.hooks.emitAccessChanged(actorUserId, ctx.workspaceId);
  return response;
}

async function applyTeamUpdate(
  s: Scoped,
  ctx: ServiceCtx,
  input: UpdateTeamInput,
): Promise<{ response: TeamResponse; narrowed: boolean; diff: ReturnType<typeof TeamChangedDiffV1.parse> }> {
  const existing = await findTeamForUpdate(s, input.teamId);
  if (existing === null) throw new AppError("NOT_FOUND");
  if (existing.kind === "personal") throw new AppError("FORBIDDEN", "cannot modify a personal team");
  const changed = collectChangedFields(existing, input);
  if (changed.length > 0) {
    await updateTeam(s, input.teamId, {
      name: input.name,
      icon: input.icon,
      visibility: input.visibility,
    });
  }
  const nextVisibility = input.visibility ?? existing.visibility;
  const narrowed = isVisibilityNarrowed(existing.visibility, nextVisibility);
  const diff = TeamChangedDiffV1.parse({
    v: 1,
    teamId: input.teamId,
    changed,
    ...(changed.includes("visibility") ? { visibility: nextVisibility } : {}),
  });
  const userId = ctx.actor.kind === "system" ? null : ctx.actor.userId;
  const team = await getTeamListItem({ orm: s.tx.orm, workspaceId: s.workspaceId }, input.teamId, userId);
  if (team === null) throw new AppError("NOT_FOUND");
  return { response: { team }, narrowed, diff };
}

async function runUpdateTeam(deps: TeamServiceDeps, ctx: ServiceCtx, input: UpdateTeamInput): Promise<TeamResponse> {
  const userId = ctx.actor.kind === "system" ? null : ctx.actor.userId;
  const out = await withWrite(deps.write, ctx, {
    intent: { verb: "team.updated", targetType: "team", targetId: input.teamId },
    run: async (_tx, s) => {
      const { response, narrowed, diff } = await applyTeamUpdate(s, ctx, input);
      return {
        result: { response, narrowed },
        activity: { verb: "team.updated", targetType: "team", targetId: input.teamId, teamId: input.teamId, diff },
      };
    },
    replay: async (tx, s) => {
      const team = await getTeamListItem({ orm: tx.orm, workspaceId: s.workspaceId }, input.teamId, userId);
      if (team === null) throw new AppError("NOT_FOUND");
      return { response: { team }, narrowed: false };
    },
  });

  if (out.narrowed) {
    const nonMembers = await listWorkspaceMembersNotInTeam(scopedRead(deps.orm, ctx.workspaceId), input.teamId);
    for (const memberId of nonMembers) {
      await deps.hooks
        .emitAccessChanged(memberId, ctx.workspaceId)
        .catch((err) => deps.log.error({ err }, "onAccessChanged failed"));
    }
  }
  return out.response;
}

/** Resolves where the deleted team's pages go; `trash` targets the actor's personal team. */
async function resolveDeleteTarget(
  deps: TeamServiceDeps,
  ctx: ServiceCtx,
  o: { tx: WriteTx; input: RemoveTeamInput },
): Promise<{ targetTeamId: TeamId; trash: boolean }> {
  const { tx, input } = o;
  if (ctx.actor.kind === "system") throw new AppError("FORBIDDEN", "system actor cannot delete a team");
  const s: Scoped = { tx, workspaceId: ctx.workspaceId };
  if (input.pages === "trash") {
    const targetTeamId = await ensurePersonalTeamInTx(s, { userId: ctx.actor.userId, at: ctx.now, newId: deps.newId });
    return { targetTeamId, trash: true };
  }
  const target = await findTeamForUpdate(s, input.targetTeamId);
  if (target === null) throw new AppError("NOT_FOUND");
  // A target the actor cannot read (private team, someone else's personal team) is a 404, never a leak.
  const facts = await createWorkspaceAccess({ orm: tx.orm }).accessFacts(
    { userId: ctx.actor.userId, workspaceId: ctx.workspaceId },
    target.id,
  );
  if (facts.membership === null || !can(ctx.actor, "team.read", facts)) throw new AppError("NOT_FOUND");
  if (target.kind === "personal") throw new AppError("VALIDATION_FAILED", "cannot move pages into a personal team");
  if (target.id === input.teamId) throw new AppError("VALIDATION_FAILED", "cannot move pages into the deleted team");
  return { targetTeamId: target.id, trash: false };
}

async function runRemoveTeam(deps: TeamServiceDeps, ctx: ServiceCtx, input: RemoveTeamInput): Promise<void> {
  if (ctx.actor.kind === "system") throw new AppError("FORBIDDEN", "system actor cannot delete a team");
  const actorUserId = ctx.actor.userId;
  const pageIds = await withWrite(deps.write, ctx, {
    intent: { verb: "team.deleted", targetType: "team", targetId: input.teamId },
    run: async (tx, s) => {
      const source = await findTeamForUpdate(s, input.teamId);
      if (source === null) throw new AppError("NOT_FOUND");
      if (source.isDefault) throw new AppError("FORBIDDEN", "cannot delete the default team");
      if (source.kind === "personal") throw new AppError("FORBIDDEN", "cannot delete a personal team");
      const target = await resolveDeleteTarget(deps, ctx, { tx, input });
      const ids = await deps.hooks.runTeamDeleting({
        s,
        teamId: input.teamId,
        targetTeamId: target.targetTeamId,
        trash: target.trash,
        actorUserId,
        at: ctx.now,
      });
      await deleteTeam(s, input.teamId);
      const diff = TeamDeletedDiffV1.parse({
        v: 1,
        teamId: input.teamId,
        pages: input.pages,
        targetTeamId: target.targetTeamId,
        pageCount: ids.length,
      });
      return {
        result: ids,
        activity: { verb: "team.deleted", targetType: "team", targetId: input.teamId, diff },
      };
    },
    replay: async () => {
      // A retry cannot reach this: the team row is gone, so `teamFacts` answers NOT_FOUND first.
      throw new AppError("NOT_FOUND");
    },
  });
  await deps.hooks.emitTeamDeleted(pageIds);
  // Every member's tree changed (pages moved or trashed); sockets refetch.
  for (const memberId of await listMemberIds({ orm: deps.orm }, ctx.workspaceId)) {
    await deps.hooks.emitAccessChanged(memberId, ctx.workspaceId);
  }
}

/** Teamspace service: list visible teams, create teams, and update name/icon/visibility. */
export function createTeamService(deps: TeamServiceDeps): TeamService {
  const gate = createTeamGate(deps.access);

  return {
    list: op("workspace.read", gate.workspaceFacts, async (ctx, _input, facts) => {
      const userId = ctx.actor.kind === "system" ? null : ctx.actor.userId;
      const all = await listTeams(scopedRead(deps.orm, ctx.workspaceId), userId);
      if (ctx.actor.kind === "system") return { teams: all };
      const actor = ctx.actor;
      const teams = all.filter((t) =>
        can(actor, "team.read", {
          workspaceId: ctx.workspaceId,
          membership: facts.membership,
          team: {
            id: t.id,
            visibility: t.visibility,
            kind: t.kind,
            membership: t.myRole === null ? null : { role: t.myRole },
          },
        }),
      );
      return { teams };
    }),

    create: op("team.create", gate.workspaceFacts, async (ctx, input) => {
      if (ctx.actor.kind === "system") throw new AppError("FORBIDDEN", "system actor cannot create a team");
      return runCreateTeam(deps, { ...ctx, actor: ctx.actor }, input);
    }),

    update: op("team.manage", gate.teamFacts, (ctx, input) => runUpdateTeam(deps, ctx, input)),

    remove: op<RemoveTeamInput, void>("team.manage", gate.teamFacts, (ctx, input) => runRemoveTeam(deps, ctx, input)),
  };
}
