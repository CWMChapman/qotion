import type { ViewConfig } from "@tn/core/contracts";
import { type ValueContext, compareValuesWith } from "../properties/compare.ts";
import { isEmptyValue } from "../properties/index.ts";
import { type QueryRow, type Schema, getValue } from "./types.ts";

/** Stable multi-key sort. Empty values always sink to the bottom, regardless of direction. */
export function sortRows(rows: readonly QueryRow[], sorts: ViewConfig["sorts"], schema: Schema): QueryRow[] {
  return sortRowsWith(rows, sorts, { schema });
}

/** `sortRows` with member names, so people sort by display name. */
export function sortRowsWith(
  rows: readonly QueryRow[],
  sorts: ViewConfig["sorts"],
  { schema, people, related }: ValueContext & { schema: Schema },
): QueryRow[] {
  const indexed = rows.map((r, i) => ({ r, i }));
  const active = sorts.filter((s) => schema.has(s.propertyId));
  indexed.sort((x, y) => {
    for (const s of active) {
      const def = schema.get(s.propertyId);
      if (!def) continue;
      const a = getValue(x.r, s.propertyId, schema);
      const b = getValue(y.r, s.propertyId, schema);
      const aEmpty = isEmptyValue(def, a);
      const bEmpty = isEmptyValue(def, b);
      if (aEmpty && bEmpty) continue;
      if (aEmpty) return 1;
      if (bEmpty) return -1;
      const cmp = compareValuesWith(def, [a, b], { people, related });
      if (cmp !== 0) return s.direction === "ascending" ? cmp : -cmp;
    }
    return x.i - y.i;
  });
  return indexed.map((entry) => entry.r);
}
