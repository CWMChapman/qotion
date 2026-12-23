import type { ImportReport, NotionExport, TeamId, WorkspaceId } from "@tn/core/contracts";
import type { ServiceCtx } from "../../db/ctx.ts";

export interface ImportInput {
  source: NotionExport;
  workspaceId: WorkspaceId;
  teamId: TeamId;
  dryRun: boolean;
  refreshBodies: boolean;
  refreshViews: boolean;
  /** Where open comments are read from (the Notion API only; fixtures have none). */
  comments?: NotionCommentSource;
}

/** Open comments of one Notion page or block, as the API returns them. */
export interface NotionCommentSource {
  listComments(blockOrPageId: string): Promise<ReadonlyArray<Record<string, unknown>>>;
}

/** One op (`workspace.update`) per run; the actor must be a workspace owner/admin. */
export interface ImportService {
  run(ctx: ServiceCtx, input: ImportInput): Promise<ImportReport>;
}

export type LoadFixture = (opts?: { rootDir?: string }) => Promise<NotionExport>;
