import { PageId, RestorePagesInput, RestorePagesOutput } from "@tn/core/contracts";
import type { ServiceCtx } from "../../db/ctx.ts";
import { AppError } from "../../errors.ts";
import { defineToolDef, type ToolEnv } from "../tool.ts";

type Result = RestorePagesOutput["results"][number];
type RestoredTo = NonNullable<Result["restored_to"]>;

type Target = { id: string; ctx: ServiceCtx; pageId: PageId; depth: number };

/** The failed result for an expected error; anything unexpected fails the whole call, so the boundary can scrub it. */
function failed(id: string, err: unknown): Result {
  if (!(err instanceof AppError)) throw err;
  return { id, restored: false, error: { code: err.code, message: err.message } };
}

/** Permission-checks one id and measures how deep it sits, before anything is restored. */
async function resolveTarget(env: ToolEnv, id: string): Promise<Target | Result> {
  try {
    const { ctx, located } = await env.resolve(id);
    if (located.kind === "view") throw new AppError("NOT_FOUND");
    const pageId = PageId.parse(located.pageId);
    return { id, ctx, pageId, depth: (await env.services.lineage(ctx, pageId)).length };
  } catch (err) {
    return failed(id, err);
  }
}

/** `done` holds every page a trash group brought back, so a listed member is not an error. */
async function restoreOne(env: ToolEnv, target: Target, done: Map<PageId, RestoredTo>): Promise<Result> {
  const { id, ctx, pageId } = target;
  const earlier = done.get(pageId);
  if (earlier !== undefined) return { id, restored: true, restored_to: earlier };
  try {
    const { restoredIds, restoredTo } = await env.services.restorePage(ctx, pageId);
    // Only the page asked for can move; its descendants stay under it, which is their original place.
    for (const restored of restoredIds) done.set(restored, restored === pageId ? restoredTo : "original");
    return { id, restored: true, restored_to: restoredTo };
  } catch (err) {
    return failed(id, err);
  }
}

async function runRestorePages(env: ToolEnv, input: RestorePagesInput): Promise<RestorePagesOutput> {
  const results: Result[] = [];
  const targets: (Target & { index: number })[] = [];
  for (const [index, id] of input.page_ids.entries()) {
    const target = await resolveTarget(env, id);
    if ("depth" in target) targets.push({ ...target, index });
    else results[index] = target;
  }
  const done = new Map<PageId, RestoredTo>();
  // Ancestors first: a child restored while its parent is still in Trash would be moved to the team root.
  for (const target of targets.sort((a, b) => a.depth - b.depth)) results[target.index] = await restoreOne(env, target, done);
  return { results };
}

export const restorePagesTool = defineToolDef({
  name: "restore_pages",
  input: RestorePagesInput,
  output: RestorePagesOutput,
  write: true,
  run: runRestorePages,
});
