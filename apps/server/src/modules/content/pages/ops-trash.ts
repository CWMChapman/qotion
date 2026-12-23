import {
  StoredPageDeleted,
  StoredPageRestored,
  StoredPageTrashed,
  storedPageDeleted,
  storedPageRestored,
  storedPageTrashed,
  type DeletePageResponse,
  type RestorePageResponse,
  type TrashPageResponse,
} from "@tn/core/contracts";
import { z } from "zod";
import { actorId, type ServiceCtx } from "../../../db/ctx.ts";
import type { Scoped } from "../../../db/scoped.ts";
import { withWrite } from "../../../db/withWrite.ts";
import { AppError } from "../../../errors.ts";
import { op, type Op } from "../../workspaces/index.ts";
import { userOnly, type OpSupport } from "./op-support.ts";
import type { PageIdInput } from "./ops-write.ts";
import { getPageLocked, lockTree, type PageRow } from "./repo.ts";
import { currentPage } from "./replay.ts";
import { toSummary } from "./summary.ts";
import { deleteTrashedSubtree, restoreSubtree, trashSubtree } from "./trash.ts";

const RestoreDiff = z.object({ v: z.literal(1), restoredTo: z.enum(["original", "team-root"]) });

async function lockedPage(s: Scoped, input: PageIdInput): Promise<PageRow> {
  await lockTree(s);
  const page = await getPageLocked(s, input.pageId);
  if (page === null) throw new AppError("NOT_FOUND");
  return page;
}

/** `null` for the system actor: there is no user to record as the one who trashed it. */
const trashedBy = (ctx: ServiceCtx): string | null => (ctx.actor.kind === "system" ? null : actorId(ctx.actor));

/** Also callable with a system ctx (`SYSTEM_ALLOWED`): the page is loaded in `ctx.workspaceId` only. */
export function trashOp(sup: OpSupport): Op<PageIdInput, TrashPageResponse> {
  const { deps } = sup;
  return op("page.trash", (ctx, input) => sup.pageFacts(ctx, input.pageId), async (ctx, input) => {
    const result = await withWrite(deps.write, ctx, {
      intent: { verb: "page.trashed", targetType: "page", targetId: input.pageId },
      run: async (_tx, s) => {
        const page = await lockedPage(s, input);
        // Templates have no trash: they are deleted through the template route.
        if (page.isTemplate) throw new AppError("INVALID_PARENT");
        const trashedIds = await trashSubtree(s, page, { by: trashedBy(ctx), at: ctx.now });
        const event = storedPageTrashed(page.teamId, {
          pageId: page.id,
          pageIds: trashedIds,
          parentType: page.parentType,
          parentPageId: page.parentPageId,
        });
        const activity = { verb: "page.trashed", targetType: "page", targetId: page.id, teamId: page.teamId, event };
        return { result: { trashedIds }, activity };
      },
      replay: async (_tx, _s, prior) => ({ trashedIds: StoredPageTrashed.parse(prior.event).pageIds }),
    });
    await deps.hooks.emitPagesAccessChanged(result.trashedIds);
    return result;
  });
}

/** Also callable with a system ctx (`SYSTEM_ALLOWED`), like `trash`. */
export function restoreOp(sup: OpSupport): Op<PageIdInput, RestorePageResponse> {
  const { deps } = sup;
  return op("page.restore", (ctx, input) => sup.pageFacts(ctx, input.pageId), async (ctx, input) => {
    const result = await withWrite(deps.write, ctx, {
      intent: { verb: "page.restored", targetType: "page", targetId: input.pageId },
      run: async (_tx, s) => {
        const page = await lockedPage(s, input);
        const restored = await restoreSubtree(s, page, { updatedBy: actorId(ctx.actor), at: ctx.now });
        const event = storedPageRestored(page.teamId, {
          pageId: page.id,
          pageIds: restored.restoredIds,
          parentType: restored.page.parentType,
          parentPageId: restored.page.parentPageId,
          position: restored.page.position,
        });
        const activity = {
          verb: "page.restored",
          targetType: "page",
          targetId: page.id,
          teamId: page.teamId,
          event,
          diff: { v: 1, restoredTo: restored.restoredTo },
        };
        return { result: { page: toSummary(restored.page), restoredIds: restored.restoredIds, restoredTo: restored.restoredTo }, activity };
      },
      replay: async (_tx, s, prior) => ({
        page: toSummary(await currentPage(s, prior.targetId)),
        restoredIds: StoredPageRestored.parse(prior.event).pageIds,
        restoredTo: RestoreDiff.parse(prior.diff).restoredTo,
      }),
    });
    await deps.hooks.emitPagesAccessChanged(result.restoredIds);
    // Not for the system actor: its restore follows an undo, which already put the block back.
    if (ctx.actor.kind !== "system") await deps.hooks.emitPageRestored(ctx, input.pageId);
    return result;
  });
}

export function deleteForeverOp(sup: OpSupport): Op<PageIdInput, DeletePageResponse> {
  const { deps } = sup;
  return op("page.delete_forever", (ctx, input) => sup.pageFacts(ctx, input.pageId), userOnly(async (ctx, input) => {
    const result = await withWrite(deps.write, ctx, {
      intent: { verb: "page.deleted", targetType: "page", targetId: input.pageId },
      run: async (_tx, s) => {
        const page = await lockedPage(s, input);
        if (page.isTemplate) throw new AppError("INVALID_PARENT");
        const deletedIds = await deleteTrashedSubtree(s, page);
        const event = storedPageDeleted(page.teamId, { pageId: page.id, pageIds: deletedIds });
        const activity = { verb: "page.deleted", targetType: "page", targetId: page.id, teamId: page.teamId, event };
        return { result: { deletedIds }, activity };
      },
      replay: async (_tx, _s, prior) => ({ deletedIds: StoredPageDeleted.parse(prior.event).pageIds }),
    });
    await deps.hooks.emitPagesAccessChanged(result.deletedIds);
    return result;
  }));
}
