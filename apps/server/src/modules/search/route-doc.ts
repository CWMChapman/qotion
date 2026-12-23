import { SearchQuery, SearchResponse, WorkspaceParams } from "@tn/core/contracts";
import { routeSchema } from "../../http/route-doc.ts";

const HIT = {
  pageId: "01950000-0000-7000-8000-000000000030",
  title: "Roadmap",
  teamId: "01950000-0000-7000-8000-000000000020",
  parentTitle: null,
  snippet: "the 2027 roadmap",
  updatedAt: "2026-12-09T11:00:00.000Z",
  kind: "page" as const,
};

const ROW_HIT = {
  pageId: "01950000-0000-7000-8000-000000000031",
  title: "Launch checklist",
  teamId: "01950000-0000-7000-8000-000000000020",
  parentTitle: "Tasks",
  snippet: "category: Workshop",
  updatedAt: "2026-12-09T11:30:00.000Z",
  kind: "row" as const,
};

export const searchWorkspaceDoc = routeSchema({
  operationId: "searchWorkspace",
  summary: "Search pages and rows in a workspace",
  description:
    "Full-text search over the page titles and bodies the pinned account may see (private teams it is not in are " +
    "left out). Titles rank above bodies, recent edits get a small boost, and snippets come from the page body " +
    "(for a row, from its property values). " +
    "`kind` narrows the hits: `page` returns only ordinary pages, `row` only database rows (each hit's `kind` says " +
    "which), and `all` (the default) returns both. A row is found only while its database is live and visible to " +
    "the caller. " +
    "Hits come 20 at a time (at most 50); the cursor runs out after 500 results.",
  tags: ["search"],
  auth: "session",
  params: WorkspaceParams,
  querystring: SearchQuery,
  response: {
    status: 200,
    schema: SearchResponse,
    description: "One page of hits, most relevant first (or most recently edited with sort=edited)",
    example: { hits: [HIT, ROW_HIT], nextCursor: null },
  },
  errors: ["NOT_FOUND", "QUERY_TOO_LONG"],
});
