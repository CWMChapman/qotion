import { z } from "zod";
import { OptionId, PageId, PropertyId, ViewId } from "../ids.ts";
import { FilterGroup, QuickFilter } from "./filter.ts";
import {
  CardLayout,
  type GroupParsed,
  GroupSort,
  SortDirection,
  type SortParsed,
  Width,
  readViewMembers,
  restoreMembers,
} from "./view-config-tolerant.ts";
import {
  type FilterGroupParsed,
  type UnsupportedNode,
  isUnsupported,
  parseFilterRoot,
  parseQuickFilter,
  serializeFilterNode,
} from "./filter-tolerant.ts";
import { CardPreview, CardSize } from "./view-config-board.ts";

export const ViewType = z.enum(["table", "board", "calendar", "list"]).meta({ id: "ViewType" });
export type ViewType = z.infer<typeof ViewType>;

const structural = { v: z.literal(1), id: ViewId, name: z.string().min(1).max(100) };

/** The table footer's "Calculate" choice of one column. */
export const ViewCalculation = z
  .enum(["count_all", "count_values", "count_unique", "count_empty", "count_not_empty", "percent_empty", "percent_not_empty", "sum", "average", "median", "min", "max", "range", "earliest", "latest", "checked", "unchecked", "percent_checked"])
  .meta({ id: "ViewCalculation" });
export type ViewCalculation = z.infer<typeof ViewCalculation>;

// Strict (writers, REST inputs, OpenAPI).
export const ViewConfig = z
  .object({
    ...structural,
    type: ViewType,
    visible: z.array(PropertyId).max(200),
    widths: z.record(PropertyId, Width),
    calculations: z.record(PropertyId, ViewCalculation).optional(),
    filter: FilterGroup.optional(),
    sorts: z.array(z.object({ propertyId: PropertyId, direction: SortDirection })).max(20),
    group: z
      .object({ propertyId: PropertyId, hideEmpty: z.boolean(), sort: GroupSort, order: z.array(OptionId).max(200).optional() })
      .optional(),
    calendarBy: PropertyId.optional(),
    cardLayout: CardLayout.optional(),
    cardPreview: CardPreview.optional(),
    cardSize: CardSize.optional(),
    colorColumns: z.boolean().optional(),
    quickFilters: z.array(QuickFilter).max(20),
    // The template "New" uses in this view; null = Empty, absent = the database default.
    defaultTemplateId: PageId.nullable().optional(),
  })
  .meta({ id: "ViewConfigV1", description: "Database view configuration (stored JSONB, v1)" });
export type ViewConfig = z.infer<typeof ViewConfig>;

export type ViewConfigParsed = Omit<ViewConfig, "type" | "filter" | "quickFilters" | "sorts" | "group"> & {
  type: ViewType | "unknown";
  sorts: SortParsed[];
  group?: GroupParsed;
  filter?: FilterGroupParsed;
  quickFilters: Array<QuickFilter | UnsupportedNode>;
  /** Reader-only: the stored document as read. serializeViewConfig writes unedited members from it. */
  __source?: Record<string, unknown>;
} & Record<string, unknown>;

const Structural = z.looseObject(structural);
const READ_SEPARATELY = new Set([
  "__source", "filter", "quickFilters", "type", "visible", "widths", "sorts", "group", "calendarBy", "cardLayout",
  "cardPreview", "cardSize", "colorColumns", "defaultTemplateId",
]);

/**
 * Tolerant reader. Throws ZodError only on structural failure (not an object, bad `v`/`id`/`name`) or filter
 * caps. Every other member is read on its own: unreadable list entries, widths, `group` and `calendarBy` are
 * hidden, unknown enum values read as their fallback, and `serializeViewConfig` restores what was stored.
 */
export function parseViewConfig(raw: unknown): ViewConfigParsed {
  const doc = Structural.parse(raw);
  // Members are re-read below; drop their raw forms so an unreadable `group` never leaks into the parsed value.
  const { filter, quickFilters } = doc;
  const rest = Object.fromEntries(Object.entries(doc).filter(([key]) => !READ_SEPARATELY.has(key)));
  const parsed: ViewConfigParsed = {
    ...rest,
    v: doc.v,
    id: doc.id,
    name: doc.name,
    ...readViewMembers(doc),
    quickFilters: (Array.isArray(quickFilters) ? quickFilters : []).map(parseQuickFilter),
    __source: doc,
  };
  if (filter !== undefined) parsed.filter = parseFilterRoot(filter);
  return parsed;
}

/** For local fixture stores: unsupported nodes and unedited members are written back as stored; unknown keys are kept. */
export function serializeViewConfig(v: ViewConfigParsed): unknown {
  const { filter, quickFilters, __source: source, ...rest } = v;
  const out: Record<string, unknown> = { ...rest };
  if (source === undefined || "quickFilters" in source || quickFilters.length > 0) {
    out["quickFilters"] = quickFilters.map((q) => (isUnsupported(q) ? q.raw : q));
  }
  if (source !== undefined) restoreMembers(out, source);
  if (filter !== undefined) out["filter"] = serializeFilterNode(filter);
  return out;
}
