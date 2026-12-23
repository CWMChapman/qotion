import { z } from "zod";
import { PageId, TeamId } from "../../ids.ts";
import { Instant } from "../../stored/date.ts";

const HIT_EXAMPLE = {
  pageId: "01950000-0000-7000-8000-000000000030",
  title: "Roadmap",
  teamId: "01950000-0000-7000-8000-000000000020",
  parentTitle: null,
  snippet: "the 2027 roadmap",
  updatedAt: "2026-12-09T11:00:00.000Z",
  kind: "page" as const,
};

export const SearchHit = z
  .object({
    pageId: PageId,
    title: z.string(),
    teamId: TeamId,
    parentTitle: z.string().nullable(),
    snippet: z.string().max(1_000).nullable(),
    updatedAt: Instant,
    kind: z.enum(["page", "row"]),
  })
  .meta({ id: "SearchHit", description: "A search result: a page or a database row", examples: [HIT_EXAMPLE] });
export type SearchHit = z.infer<typeof SearchHit>;

export const SearchResponse = z
  .object({ hits: z.array(SearchHit), nextCursor: z.string().nullable() })
  .meta({ id: "SearchResponse", description: "One page of search results", examples: [{ hits: [HIT_EXAMPLE], nextCursor: null }] });
export type SearchResponse = z.infer<typeof SearchResponse>;
