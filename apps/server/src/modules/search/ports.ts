import type { PageId, TeamId, UserId, WorkspaceId } from "@tn/core/contracts";
import type { Db } from "../../db/client.ts";

/** The search query the content module's `searchPages` answers, with the service's defaults applied. */
export type SearchPageParams = {
  workspaceId: WorkspaceId;
  /** The teams the caller may see; a page outside them never matches. */
  teamIds: readonly TeamId[];
  q: string;
  titleOnly: boolean;
  teamId?: TeamId | undefined;
  createdBy?: UserId | undefined;
  editedFrom?: string | undefined;
  editedTo?: string | undefined;
  kind: "page" | "row" | "all";
  scope: "live" | "trash";
  sort: "relevance" | "edited";
  limit: number;
  offset: number;
};

export type SearchPageHit = {
  pageId: PageId;
  title: string;
  teamId: TeamId;
  parentTitle: string | null;
  snippet: string | null;
  updatedAt: Date;
  kind: "page" | "row";
};

export type SearchPageResult = { hits: SearchPageHit[]; hasMore: boolean };

/** Signature of the content module's `searchPages`; `app.ts` passes it in. */
export type SearchPagesPort = (db: Pick<Db, "orm">, params: SearchPageParams) => Promise<SearchPageResult>;
