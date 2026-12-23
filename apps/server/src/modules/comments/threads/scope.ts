import type { CommentId, PageId, ThreadId } from "@tn/core/contracts";
import type { ActorCtx, ServiceCtx } from "../../../db/ctx.ts";
import { AppError } from "../../../errors.ts";
import type { PagesPort } from "../../content/index.ts";
import type { WorkspaceAccess } from "../../workspaces/index.ts";
import { locateComment, locateThread, type DbRead } from "./queries.ts";

export type CommentScopeDeps = {
  db: DbRead;
  access: WorkspaceAccess;
  pages: Pick<PagesPort, "getFacts">;
};

/** Resolves `ServiceCtx` from a page, thread, or comment id without exposing cross-workspace existence (Scope rule). */
export function createCommentScope(deps: CommentScopeDeps) {
  return {
    async page(actor: ActorCtx, pageId: PageId): Promise<ServiceCtx> {
      const page = await deps.pages.getFacts(pageId);
      if (page === null) throw new AppError("NOT_FOUND");
      return deps.access.scopeCtx(actor, page.workspaceId);
    },
    async thread(actor: ActorCtx, threadId: ThreadId): Promise<ServiceCtx> {
      const loc = await locateThread(deps.db, threadId);
      if (loc === null) throw new AppError("NOT_FOUND");
      return deps.access.scopeCtx(actor, loc.workspaceId);
    },
    async comment(actor: ActorCtx, commentId: CommentId): Promise<ServiceCtx> {
      const loc = await locateComment(deps.db, commentId);
      if (loc === null) throw new AppError("NOT_FOUND");
      return deps.access.scopeCtx(actor, loc.workspaceId);
    },
  };
}
