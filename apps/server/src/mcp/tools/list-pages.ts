import { ListPagesInput, ListPagesOutput, PageId, TeamId, WorkspaceId } from "@tn/core/contracts";
import type { ServiceCtx } from "../../db/ctx.ts";
import { AppError } from "../../errors.ts";
import { pageUrl, withNotice } from "../render.ts";
import { defineToolDef, type ToolEnv } from "../tool.ts";

type At = { ctx: ServiceCtx; at: { teamId: TeamId } | { parentPageId: PageId } };

async function locateAt(env: ToolEnv, input: ListPagesInput): Promise<At> {
  const workspaceId = input.workspace_id === undefined ? undefined : WorkspaceId.parse(input.workspace_id);
  if (input.parent_page_id !== undefined) {
    const { ctx, located } = await env.resolve(input.parent_page_id);
    if (located.kind === "view" || (workspaceId !== undefined && workspaceId !== ctx.workspaceId)) throw new AppError("NOT_FOUND");
    return { ctx, at: { parentPageId: PageId.parse(located.pageId) } };
  }
  const ctx = await env.ctxFor(workspaceId);
  const teamId = TeamId.parse(input.team_id);
  const ws = await env.services.workspace(ctx);
  // A hidden team and a missing one answer alike.
  if (!ws.teams.some((t) => t.id === teamId)) throw new AppError("NOT_FOUND");
  return { ctx, at: { teamId } };
}

async function runListPages(env: ToolEnv, input: ListPagesInput): Promise<ListPagesOutput> {
  const { ctx, at } = await locateAt(env, input);
  const page = { ...at, limit: input.limit, ...(input.cursor !== undefined && { cursor: input.cursor }) };
  const [ws, listed] = await Promise.all([env.services.workspace(ctx), env.services.listPages(ctx, page)]);
  const pages = listed.pages.map((p) => ({
    id: p.id,
    type: p.isDatabase ? ("database" as const) : ("page" as const),
    title: p.title,
    url: pageUrl(env.appUrl, ws.slug, p.id),
  }));
  return withNotice({ pages, next_cursor: listed.nextCursor });
}

export const listPagesTool = defineToolDef({
  name: "list_pages",
  input: ListPagesInput,
  output: ListPagesOutput,
  write: false,
  run: runListPages,
});
