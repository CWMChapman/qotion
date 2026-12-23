import { GetTeamsInput, GetTeamsOutput, WorkspaceId } from "@tn/core/contracts";
import type { McpTeam } from "../ports.ts";
import { withNotice } from "../render.ts";
import { defineToolDef, type ToolEnv } from "../tool.ts";

function toTeam(t: McpTeam): GetTeamsOutput["teams"][number] {
  return {
    id: t.id,
    name: t.name,
    kind: t.kind,
    visibility: t.visibility,
    is_member: t.role !== null,
    role: t.role,
    member_count: t.memberCount,
    ...(t.members && { members: t.members.map((m) => ({ id: m.userId, name: m.name, role: m.role })) }),
  };
}

async function runGetTeams(env: ToolEnv, input: GetTeamsInput): Promise<GetTeamsOutput> {
  const workspaceId = input.workspace_id === undefined ? undefined : WorkspaceId.parse(input.workspace_id);
  const ctx = await env.ctxFor(workspaceId);
  const teams = await env.services.teams(ctx, { includeMembers: input.include_members === true });
  return withNotice({ teams: teams.map(toTeam) });
}

export const getTeamsTool = defineToolDef({
  name: "get_teams",
  input: GetTeamsInput,
  output: GetTeamsOutput,
  write: false,
  run: runGetTeams,
});
