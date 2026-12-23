import type { PageId } from "@tn/core/contracts";
import type { ServiceCtx } from "../../db/ctx.ts";
import { AppError } from "../../errors.ts";
import type { Located } from "../ports.ts";
import type { ToolEnv } from "../tool.ts";

// An id the caller cannot read must answer exactly like a missing one, so the read check comes before
// every other refusal (wrong workspace, wrong kind, bad input) and before the first write of a batch.

async function assertReadable(env: ToolEnv, ctx: ServiceCtx, located: Located): Promise<void> {
  if (located.kind === "view") await env.services.collection(ctx, located.collectionId);
  else await env.services.page(ctx, located.pageId);
}

export async function resolveReadable(env: ToolEnv, id: string): Promise<{ ctx: ServiceCtx; located: Located }> {
  const found = await env.resolve(id);
  await assertReadable(env, found.ctx, found.located);
  return found;
}

/** `env.resolveIn`, which answers FORBIDDEN for another workspace even when the object there is hidden. */
export async function resolveReadableIn(env: ToolEnv, ctx: ServiceCtx, id: string): Promise<Located> {
  let located: Located;
  try {
    located = await env.resolveIn(ctx, id);
  } catch (err) {
    if (err instanceof AppError && err.code === "FORBIDDEN") await resolveReadable(env, id);
    throw err;
  }
  await assertReadable(env, ctx, located);
  return located;
}

/** The pages of a batch, all readable and in the first one's workspace. */
export async function resolvePageIds(env: ToolEnv, rawIds: readonly string[]): Promise<{ ctx: ServiceCtx; pageIds: PageId[] }> {
  const [firstId, ...restIds] = rawIds;
  if (firstId === undefined) throw new AppError("VALIDATION_FAILED", "page_ids must not be empty");
  const first = await resolveReadable(env, firstId);
  if (first.located.kind === "view") throw new AppError("NOT_FOUND");
  const pageIds: PageId[] = [first.located.pageId];
  for (const id of restIds) {
    const located = await resolveReadableIn(env, first.ctx, id);
    if (located.kind === "view") throw new AppError("NOT_FOUND");
    pageIds.push(located.pageId);
  }
  return { ctx: first.ctx, pageIds };
}
