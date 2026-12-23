import type { Instant, SearchQuery, TeamId, UserId } from "@tn/core/contracts";

export type EditedRange = "any" | "day" | "week" | "month";
export type SearchKind = "all" | "page" | "row";
export type SearchSort = "relevance" | "edited";

export interface SearchFilters {
  titleOnly: boolean;
  teamId: TeamId | null;
  createdBy: UserId | null;
  editedRange: EditedRange;
  kind: SearchKind;
  sort: SearchSort;
}

export const DEFAULT_FILTERS: SearchFilters = {
  titleOnly: false,
  teamId: null,
  createdBy: null,
  editedRange: "any",
  kind: "all",
  sort: "relevance",
};

const RANGE_MS: Record<Exclude<EditedRange, "any">, number> = {
  day: 24 * 60 * 60 * 1000,
  week: 7 * 24 * 60 * 60 * 1000,
  month: 30 * 24 * 60 * 60 * 1000,
};

export function hasActiveFilters(filters: SearchFilters): boolean {
  return (
    filters.titleOnly ||
    filters.teamId !== null ||
    filters.createdBy !== null ||
    filters.editedRange !== "any" ||
    filters.kind !== "all" ||
    filters.sort !== "relevance"
  );
}

/** Next active hit index for ArrowUp/ArrowDown, clamped to the list; an empty list stays at 0. */
export function nextActive(active: number, delta: number, length: number): number {
  if (length <= 0) return 0;
  return Math.min(Math.max(active + delta, 0), length - 1);
}

function editedFromFor(range: EditedRange, now: () => Date): Instant | undefined {
  if (range === "any") return undefined;
  return new Date(now().getTime() - RANGE_MS[range]).toISOString();
}

export function buildApiQuery(params: {
  query: string;
  filters: SearchFilters;
  now: () => Date;
  cursor?: string;
}): SearchQuery {
  const { query, filters, now, cursor } = params;
  return {
    q: query,
    titleOnly: filters.titleOnly ? true : undefined,
    teamId: filters.teamId ?? undefined,
    createdBy: filters.createdBy ?? undefined,
    editedFrom: editedFromFor(filters.editedRange, now),
    kind: filters.kind === "all" ? undefined : filters.kind,
    sort: filters.sort === "relevance" ? undefined : filters.sort,
    scope: "live",
    cursor,
  };
}
