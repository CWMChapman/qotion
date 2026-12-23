import { z } from "zod";
import { OptionId, PageId, PropertyId } from "../ids.ts";
import type { FilterGroupParsed, UnsupportedNode } from "./filter-tolerant.ts";
import type { QuickFilter } from "./filter.ts";
import { type BoardMembers, readBoardMembers } from "./view-config-board.ts";

// Tolerant member readers for a stored view config. Each member is read on its own: an unreadable list entry
// or member is hidden from the parsed value instead of failing the whole view, and a member with a fallback
// (unknown enum value) reads as the fallback. Nothing here is lost on save: `serializeViewConfig` restores the
// raw value of every member the user did not change (see view-config.ts).

export const SortDirection = z.enum(["ascending", "descending"]);
export const GroupSort = z.enum(["ascending", "descending", "manual"]);
export const CardLayout = z.enum(["compact", "default"]);
export const Width = z.number().int().min(32).max(2000);

const ViewTypeRead = z.enum(["table", "board", "calendar", "list"]);
const SortRead = z.looseObject({ propertyId: PropertyId, direction: SortDirection.catch("ascending") });
const GroupRead = z.looseObject({
  propertyId: PropertyId,
  hideEmpty: z.boolean(),
  sort: GroupSort.catch("manual"),
  order: z.unknown().optional(),
});

export type SortParsed = { propertyId: PropertyId; direction: "ascending" | "descending"; [key: string]: unknown };
export type GroupParsed = {
  propertyId: PropertyId;
  hideEmpty: boolean;
  sort: "ascending" | "descending" | "manual";
  order?: OptionId[];
  [key: string]: unknown;
};

/** The readable members of a stored view; reader fallbacks already applied. */
export type ViewMembers = {
  type: "table" | "board" | "calendar" | "list" | "unknown";
  visible: PropertyId[];
  widths: Record<PropertyId, number>;
  sorts: SortParsed[];
  group?: GroupParsed;
  calendarBy?: PropertyId;
  cardLayout?: "compact" | "default";
  defaultTemplateId?: PageId | null;
} & BoardMembers;

/** Reads the readable entries of a list; `raws` are their raw forms, `hidden` the raw entries dropped. */
function readList<T>(raw: unknown, read: (item: unknown) => T | undefined): { items: T[]; raws: unknown[]; hidden: unknown[] } {
  const out = { items: new Array<T>(), raws: new Array<unknown>(), hidden: new Array<unknown>() };
  if (!Array.isArray(raw)) return out;
  const entries: unknown[] = raw;
  for (const entry of entries) {
    const item = read(entry);
    if (item === undefined) out.hidden.push(entry);
    else {
      out.items.push(item);
      out.raws.push(entry);
    }
  }
  return out;
}

function readWidths(raw: unknown): Record<PropertyId, number> {
  const widths: Record<PropertyId, number> = {};
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return widths;
  for (const [key, value] of Object.entries(raw)) {
    const id = PropertyId.safeParse(key);
    const width = Width.safeParse(value);
    if (id.success && width.success) widths[id.data] = width.data;
  }
  return widths;
}

function readGroup(raw: unknown): GroupParsed | undefined {
  const group = GroupRead.safeParse(raw);
  if (!group.success) return undefined;
  const { order, ...rest } = group.data;
  const parsed: GroupParsed = { ...rest };
  if (order !== undefined) parsed.order = readList(order, (o) => OptionId.safeParse(o).data).items;
  return parsed;
}

const readPropertyId = (raw: unknown): PropertyId | undefined => PropertyId.safeParse(raw).data;
const readSort = (raw: unknown): SortParsed | undefined => SortRead.safeParse(raw).data;

export function readViewMembers(doc: Record<string, unknown>): ViewMembers {
  const type = ViewTypeRead.safeParse(doc["type"]);
  const members: ViewMembers = {
    type: type.success ? type.data : "unknown",
    visible: readList(doc["visible"], readPropertyId).items,
    widths: readWidths(doc["widths"]),
    sorts: readList(doc["sorts"], readSort).items,
    ...readBoardMembers(doc),
  };
  const group = readGroup(doc["group"]);
  if (group !== undefined) members.group = group;
  const calendarBy = readPropertyId(doc["calendarBy"]);
  if (calendarBy !== undefined) members.calendarBy = calendarBy;
  // An unreadable value is hidden, not read as null: null means "Empty".
  const template = PageId.nullable().safeParse(doc["defaultTemplateId"]);
  if (template.success) members.defaultTemplateId = template.data;
  if (doc["cardLayout"] !== undefined) members.cardLayout = CardLayout.catch("default").parse(doc["cardLayout"]);
  return members;
}

export function isEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const left = Object.entries(a).filter(([, v]) => v !== undefined);
  const right = Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined));
  return left.length === Object.keys(right).length && left.every(([k, v]) => k in right && isEqual(v, right[k]));
}

type Writable = Record<string, unknown>;
type ReadList<T> = { items: T[]; raws: unknown[]; hidden: unknown[] };

/** An edited list: unchanged entries get their raw form back, entries the reader hid are kept at the end. */
function mergeList<T>(parsed: readonly unknown[], original: ReadList<T>): unknown[] {
  const unused = original.items.map((item, i) => ({ item, raw: original.raws[i] }));
  const merged = parsed.map((p): unknown => {
    const at = unused.findIndex((u) => isEqual(u.item, p));
    const [hit] = at < 0 ? [] : unused.splice(at, 1);
    return hit === undefined ? p : hit.raw;
  });
  return [...merged, ...original.hidden];
}

function restoreList<T>(parsed: unknown, stored: unknown, original: ReadList<T>): unknown {
  if (!Array.isArray(parsed)) return parsed;
  return isEqual(parsed, original.items) ? stored : mergeList(parsed, original);
}

function restoreWidths(parsed: unknown, source: Writable, original: Record<string, number>): unknown {
  if (isEqual(parsed, original)) return source["widths"];
  const raw = source["widths"];
  if (typeof parsed !== "object" || parsed === null || typeof raw !== "object" || raw === null) return parsed;
  const kept = Object.entries(raw).filter(([k, v]) => !(k in original) && !(k in parsed) && v !== undefined);
  return { ...Object.fromEntries(kept), ...parsed };
}

function restoreGroup(parsed: unknown, source: Writable, original: GroupParsed | undefined): unknown {
  const raw = source["group"];
  if (isEqual(parsed, original)) return raw;
  if (typeof parsed !== "object" || parsed === null || original === undefined) return parsed;
  if (typeof raw !== "object" || raw === null || !("sort" in raw)) return parsed;
  // `sort` still equals the reader fallback: the user never chose it, so keep what was stored.
  return "sort" in parsed && parsed.sort === original.sort ? { ...parsed, sort: raw.sort } : parsed;
}

/**
 * Prepares the members of `out` (a copy of the parsed view) for save. Every member the user did not change is
 * written as stored, so reader fallbacks and hidden entries never overwrite what a newer release wrote; an
 * edited list keeps its unchanged entries as stored plus the entries the reader hid.
 */
export function restoreMembers(out: Writable, source: Writable): void {
  const original = readViewMembers(source);
  const restored: Writable = {
    visible: restoreList(out["visible"], source["visible"], readList(source["visible"], readPropertyId)),
    sorts: restoreList(out["sorts"], source["sorts"], readList(source["sorts"], readSort)),
    widths: restoreWidths(out["widths"], source, original.widths),
    group: restoreGroup(out["group"], source, original.group),
  };
  for (const key of ["type", "calendarBy", "cardLayout", "cardPreview", "cardSize", "colorColumns", "defaultTemplateId"] as const) {
    restored[key] = isEqual(out[key], original[key]) ? source[key] : out[key];
  }
  for (const [key, value] of Object.entries(restored)) {
    if (value === undefined) delete out[key];
    else out[key] = value;
  }
}

export type ViewFilterParts = { filter?: FilterGroupParsed; quickFilters: Array<QuickFilter | UnsupportedNode> };
