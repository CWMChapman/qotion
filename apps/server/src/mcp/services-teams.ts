import type { TeamId, TeamRole, TeamVisibility } from "@tn/core/contracts";
import { can } from "@tn/core/domain";
import type { ServiceCtx } from "../db/ctx.ts";
import { AppError } from "../errors.ts";
import type { McpTeam } from "./ports.ts";
import type { McpServiceDeps } from "./service-deps.ts";

type TeamAccess = { id: TeamId; visibility: TeamVisibility; myRole: TeamRole | null };

/**
 * The agent's team list rule: `page.read`, so a closed team the user is not in is never named. REST lists
 * closed teams (to request joining), which MCP cannot do. `page.read` does not depend on the workspace
 * role, and the callers' services have already refused a non-member.
 */
export function canReadTeam(ctx: ServiceCtx, team: TeamAccess): boolean {
  if (ctx.actor.kind === "system") return false;
  return can(ctx.actor, "page.read", {
    workspaceId: ctx.workspaceId,
    membership: { role: "member" },
    team: { id: team.id, visibility: team.visibility, membership: team.myRole === null ? null : { role: team.myRole } },
  });
}

export async function readTeams(deps: McpServiceDeps, ctx: ServiceCtx, input: { includeMembers: boolean }): Promise<McpTeam[]> {
  if (deps.teams === undefined) throw new AppError("NOT_FOUND");
  const { teams } = await deps.teams.list(ctx, undefined);
  const out: McpTeam[] = [];
  for (const t of teams.filter((team) => canReadTeam(ctx, team))) {
    const base = { id: t.id, name: t.name, kind: t.kind, visibility: t.visibility, role: t.myRole, memberCount: t.memberCount };
    if (!input.includeMembers) {
      out.push(base);
      continue;
    }
    if (deps.teamMembership === undefined) throw new AppError("NOT_FOUND");
    const { members } = await deps.teamMembership.listMemberNames(ctx, { teamId: t.id });
    out.push({ ...base, members });
  }
  return out;
}

/** The tree read creates the Private team when it is missing, and lists only the user's own. */
export async function readPersonalTeamId(deps: McpServiceDeps, ctx: ServiceCtx): Promise<TeamId> {
  const tree = await deps.pages.getTree?.(ctx, undefined);
  const personal = tree?.teams.find((t) => t.kind === "personal");
  if (personal === undefined) throw new AppError("NOT_FOUND", "Private section not found");
  return personal.id;
}
