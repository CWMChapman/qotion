import type { TeamId, WorkspaceId } from "@tn/core/contracts";
import { can, type AccessFacts } from "@tn/core/domain";
import { scopedRead } from "../../db/scoped.ts";
import type { AccessSubject, ActorCtx, ServiceCtx } from "../../db/ctx.ts";
import { AppError } from "../../errors.ts";
import { findBySlug, membership, teamFacts, teamsVisibleTo, type Conn } from "./repo.ts";

export type WorkspaceAccessDeps = { orm: Conn["orm"] };

export type WorkspaceAccess = {
  /** Pins a request's actor to a workspace; a non-member gets NOT_FOUND (never "forbidden"). */
  scopeCtx(actorCtx: ActorCtx, workspaceId: WorkspaceId): Promise<ServiceCtx>;
  scopeCtxBySlug(actorCtx: ActorCtx, slug: string): Promise<ServiceCtx>;
  /** Tenancy facts for `can()`; a non-member has `membership: null`; `team` only when it is in that workspace. */
  accessFacts(subject: AccessSubject, teamId?: TeamId): Promise<AccessFacts>;
  /** Ids of the teams the subject may see in team lists/invitations; `[]` for a non-member. */
  visibleTeamIds(subject: AccessSubject): Promise<TeamId[]>;
  /** Ids of the teams whose pages the subject may read (`page.read`: open or member); `[]` for a non-member. */
  readablePageTeamIds(subject: AccessSubject): Promise<TeamId[]>;
  /** Ids of the teams the subject has joined (what the sidebar tree lists); `[]` for a non-member. */
  memberTeamIds(subject: AccessSubject): Promise<TeamId[]>;
};

/**
 * Access reads for any user subject (HTTP, sockets, jobs). They are not ops: the answer for a
 * non-member is data (`null` / `[]`), and the callers build the `op` facts from it.
 */
export function createWorkspaceAccess(deps: WorkspaceAccessDeps): WorkspaceAccess {
  const db = { orm: deps.orm };

  const scopeCtx = async (actorCtx: ActorCtx, workspaceId: WorkspaceId): Promise<ServiceCtx> => {
    const actor = actorCtx.actor;
    // A system ctx is minted with its workspace (`systemCtx`); it never arrives from a request.
    if (actor.kind === "system") throw new AppError("FORBIDDEN");
    if ((await membership(db, workspaceId, actor.userId)) === null) throw new AppError("NOT_FOUND");
    return { ...actorCtx, workspaceId };
  };

  return {
    scopeCtx,
    async scopeCtxBySlug(actorCtx, slug) {
      const row = await findBySlug(db, slug);
      if (row === null) throw new AppError("NOT_FOUND");
      return scopeCtx(actorCtx, row.id);
    },
    async accessFacts(subject, teamId) {
      const facts: AccessFacts = {
        workspaceId: subject.workspaceId,
        membership: await membership(db, subject.workspaceId, subject.userId),
      };
      if (teamId === undefined || facts.membership === null) return facts;
      const team = await teamFacts(db, subject, teamId);
      return team === null ? facts : { ...facts, team };
    },
    async visibleTeamIds(subject) {
      if ((await membership(db, subject.workspaceId, subject.userId)) === null) return [];
      const teams = await teamsVisibleTo(scopedRead(deps.orm, subject.workspaceId), subject.userId);
      return teams.map((team) => team.id);
    },
    async readablePageTeamIds(subject) {
      const role = await membership(db, subject.workspaceId, subject.userId);
      if (role === null) return [];
      const teams = await teamsVisibleTo(scopedRead(deps.orm, subject.workspaceId), subject.userId);
      const actor = { kind: "user", userId: subject.userId } as const;
      return teams
        .filter((team) =>
          can(actor, "page.read", {
            workspaceId: subject.workspaceId,
            membership: role,
            team: {
              id: team.id,
              visibility: team.visibility,
              membership: team.myRole === null ? null : { role: team.myRole },
            },
          }),
        )
        .map((team) => team.id);
    },
    async memberTeamIds(subject) {
      if ((await membership(db, subject.workspaceId, subject.userId)) === null) return [];
      const teams = await teamsVisibleTo(scopedRead(deps.orm, subject.workspaceId), subject.userId);
      return teams.filter((team) => team.myRole !== null).map((team) => team.id);
    },
  };
}
