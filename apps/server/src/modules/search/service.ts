import { SEARCH_Q_MAX, type SearchHit, type SearchQuery, type SearchResponse } from "@tn/core/contracts";
import type { Db } from "../../db/client.ts";
import { subjectOf, type ServiceCtx } from "../../db/ctx.ts";
import { AppError } from "../../errors.ts";
import { op, type Op, type WorkspaceAccess } from "../workspaces/index.ts";
import type { SearchPageHit, SearchPageParams, SearchPagesPort } from "./ports.ts";

export type SearchService = {
  search: Op<SearchQuery, SearchResponse>;
};

export type SearchServiceDeps = {
  db: Pick<Db, "orm">;
  access: WorkspaceAccess;
  searchPages: SearchPagesPort;
};

const DEFAULT_LIMIT = 20;
/** A cursor may not reach past this offset. */
const SEARCH_MAX_OFFSET = 500;

const encodeCursor = (offset: number): string => Buffer.from(String(offset)).toString("base64url");

function decodeCursor(raw: string): number {
  const text = Buffer.from(raw, "base64url").toString("utf8");
  const offset = /^\d{1,4}$/.test(text) ? Number(text) : Number.NaN;
  if (!(offset >= 0 && offset <= SEARCH_MAX_OFFSET)) throw new AppError("VALIDATION_FAILED", "Invalid cursor");
  return offset;
}

function toHit(hit: SearchPageHit): SearchHit {
  return {
    pageId: hit.pageId,
    title: hit.title,
    teamId: hit.teamId,
    parentTitle: hit.parentTitle,
    snippet: hit.snippet,
    updatedAt: hit.updatedAt.toISOString(),
    kind: hit.kind,
  };
}

async function runSearch(deps: SearchServiceDeps, ctx: ServiceCtx, query: SearchQuery): Promise<SearchResponse> {
  if (query.q.length > SEARCH_Q_MAX) throw new AppError("QUERY_TOO_LONG");
  const offset = query.cursor === undefined ? 0 : decodeCursor(query.cursor);
  const limit = query.limit ?? DEFAULT_LIMIT;
  const teamIds = await deps.access.readablePageTeamIds(subjectOf(ctx));
  const params: SearchPageParams = {
    workspaceId: ctx.workspaceId,
    teamIds,
    q: query.q,
    titleOnly: query.titleOnly ?? false,
    teamId: query.teamId,
    createdBy: query.createdBy,
    editedFrom: query.editedFrom,
    editedTo: query.editedTo,
    kind: query.kind ?? "all",
    scope: query.scope ?? "live",
    sort: query.sort ?? "relevance",
    limit,
    offset,
  };
  const result = await deps.searchPages(deps.db, params);
  const next = offset + limit;
  return {
    hits: result.hits.map(toHit),
    nextCursor: result.hasMore && next <= SEARCH_MAX_OFFSET ? encodeCursor(next) : null,
  };
}

/** Membership gates the call (`workspace.read`); visibility of each page's team is applied in SQL. */
export function createSearchService(deps: SearchServiceDeps): SearchService {
  return {
    search: op(
      "workspace.read",
      (ctx) => deps.access.accessFacts(subjectOf(ctx)),
      (ctx, query) => runSearch(deps, ctx, query),
    ),
  };
}
