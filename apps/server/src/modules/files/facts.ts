import { subjectOf, type ServiceCtx } from "../../db/ctx.ts";
import type { AccessFacts } from "@tn/core/domain";
import { PageId, type FileId } from "@tn/core/contracts";
import type { FilesServiceDeps } from "./deps.ts";
import { getFile } from "./repo.ts";

export type FileFacts = {
  /** Facts for acting on a page (file creation). */
  ofPage(ctx: ServiceCtx, pageId: PageId): Promise<AccessFacts>;
  /** Facts for acting on a file through its origin page; `uploaderOnly` also requires the actor to be the uploader. */
  ofFile(ctx: ServiceCtx, fileId: FileId, o?: { uploaderOnly?: boolean }): Promise<AccessFacts>;
};

const notAMember = (ctx: ServiceCtx): AccessFacts => ({ workspaceId: ctx.workspaceId, membership: null });

/** Facts are read through `ctx.workspaceId` only: an id from another workspace answers "not a member" (404). */
export function createFileFacts(deps: Pick<FilesServiceDeps, "db" | "pages" | "access">): FileFacts {
  const ofPage = async (ctx: ServiceCtx, pageId: PageId): Promise<AccessFacts> => {
    const page = await deps.pages.getFacts(pageId);
    if (page === null || page.workspaceId !== ctx.workspaceId) return notAMember(ctx);
    return deps.access.accessFacts(subjectOf(ctx), page.teamId);
  };
  return {
    ofPage,
    async ofFile(ctx, fileId, o) {
      const file = await getFile(deps.db.orm, fileId);
      if (file === null || file.workspaceId !== ctx.workspaceId || file.status === "deleted") return notAMember(ctx);
      if (o?.uploaderOnly === true && file.uploadedBy !== subjectOf(ctx).userId) return notAMember(ctx);
      return ofPage(ctx, PageId.parse(file.pageId));
    },
  };
}
