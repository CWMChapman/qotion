import { SearchInput, SearchOutput, TeamId, WorkspaceId } from "@tn/core/contracts";
import { pageUrl, withNotice } from "../render.ts";
import { defineToolDef, type ToolEnv } from "../tool.ts";

async function runSearch(env: ToolEnv, input: SearchInput): Promise<SearchOutput> {
  const workspaceId = input.workspace_id === undefined ? undefined : WorkspaceId.parse(input.workspace_id);
  const ctx = await env.ctxFor(workspaceId);
  const teamId = input.team_id === undefined ? undefined : TeamId.parse(input.team_id);
  const query = { query: input.query, limit: input.limit, ...(teamId && { teamId }) };
  const [ws, live, trashed] = await Promise.all([
    env.services.workspace(ctx),
    env.services.search(ctx, query),
    input.include_trashed === true ? env.services.search(ctx, { ...query, trashed: true }) : [],
  ]);
  // Trash matches keep up to half of the slots, so a full page of live hits cannot hide them.
  const liveSlots = input.limit - Math.min(trashed.length, Math.ceil(input.limit / 2));
  const hits = [...live.slice(0, liveSlots), ...trashed.map((hit) => ({ ...hit, inTrash: true }))];
  const results = hits.slice(0, input.limit).map((hit) => ({
    id: hit.id,
    type: hit.kind,
    title: hit.title,
    snippet: hit.snippet,
    url: pageUrl(env.appUrl, ws.slug, hit.id),
    ...("inTrash" in hit && { in_trash: true }),
  }));
  return withNotice({ results });
}

export const search = defineToolDef({
  name: "search",
  input: SearchInput,
  output: SearchOutput,
  write: false,
  run: runSearch,
});
