import type { FilterGroupParsed, ViewConfig } from "@tn/core/contracts";
import type { QueryContext } from "../dates/index.ts";
import { matchesFilter } from "./filter.ts";
import { matchesSearch } from "./search.ts";
import { sortRowsWith } from "./sort.ts";
import type { QueryRow, Schema } from "./types.ts";

export interface RunQueryOptions {
  filter?: FilterGroupParsed;
  quick?: FilterGroupParsed;
  search?: string;
  sorts?: ViewConfig["sorts"];
  ctx: QueryContext;
}

/** Run the full view query pipeline: filter + quick-filter + search + sort. */
export function runQuery(rows: readonly QueryRow[], schema: Schema, opts: RunQueryOptions): QueryRow[] {
  const filterEnv = { schema, ctx: opts.ctx };
  const filtered = rows.filter(
    (r) =>
      matchesFilter(r, opts.filter, filterEnv) &&
      matchesFilter(r, opts.quick, filterEnv) &&
      matchesSearch(r, opts.search ?? "", schema),
  );
  return sortRowsWith(filtered, opts.sorts ?? [], { schema, people: opts.ctx.people, related: opts.ctx.related });
}
