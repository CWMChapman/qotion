import type { PageId, TeamId, WorkspaceId } from "@tn/core/contracts";

/** The part of a page's facts that file access needs; the content module's `PagesPort` satisfies it structurally. */
export type FilesPageFacts = {
  pageId: PageId;
  workspaceId: WorkspaceId;
  teamId: TeamId;
  trashedAt: Date | null;
};

/** What files need from pages. Declared here (files sits left of content); `app.ts` passes the content `PagesPort`. */
export type FilesPagesPort = {
  getFacts(pageId: PageId): Promise<FilesPageFacts | null>;
  /** The subset of `pageIds` that exist in `workspaceId`. */
  existing(workspaceId: WorkspaceId, pageIds: readonly PageId[]): Promise<Set<PageId>>;
};
