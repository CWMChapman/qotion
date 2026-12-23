import { MovePagesInput, MovePagesOutput, type PageId, TeamId } from "@tn/core/contracts";
import type { ServiceCtx } from "../../db/ctx.ts";
import { AppError } from "../../errors.ts";
import type { Parent } from "../ports.ts";
import { defineToolDef, type ToolEnv } from "../tool.ts";
import { resolvePageIds, resolveReadableIn } from "./readable.ts";

type ChildParent = Exclude<Parent, { type: "collection" }>;

async function resolveNewParent(
  env: ToolEnv,
  ctx: ServiceCtx,
  rawParent: MovePagesInput["new_parent"],
): Promise<ChildParent> {
  if ("page_id" in rawParent) {
    const located = await resolveReadableIn(env, ctx, rawParent.page_id);
    if (located.kind === "view") throw new AppError("NOT_FOUND");
    return { type: "page", pageId: located.pageId };
  }
  const ws = await env.services.workspace(ctx);
  const teamId = TeamId.parse(rawParent.team_id);
  if (!ws.teams.some((t) => t.id === teamId)) throw new AppError("NOT_FOUND");
  return { type: "team", teamId };
}

async function runMovePages(env: ToolEnv, input: MovePagesInput): Promise<MovePagesOutput> {
  const { ctx, pageIds } = await resolvePageIds(env, input.page_ids);
  const parent = await resolveNewParent(env, ctx, input.new_parent);
  const applied: PageId[] = [];
  try {
    for (const pageId of pageIds) {
      // Each page goes after the previous one, so the batch keeps its order.
      const afterId = applied.findLast((id) => id !== pageId) ?? null;
      await env.services.movePage(ctx, pageId, { ...parent, afterId });
      applied.push(pageId);
    }
  } catch (err) {
    if (err instanceof AppError) {
      throw new AppError(err.code, err.message, { applied });
    }
    throw err;
  }
  return { moved: applied };
}

export const movePagesTool = defineToolDef({
  name: "move_pages",
  input: MovePagesInput,
  output: MovePagesOutput,
  write: true,
  run: (env, input) => runMovePages(env, input),
});
