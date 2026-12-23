import { type DateValue, type PropertyDefParsed, type PropertyId, type RowProps, type ViewConfig, parseDateValue } from "@tn/core/contracts";
import { dayKeyInZone, formatDate } from "../dates/index.ts";
import { optionsOf, plainText, statusGroupOf } from "../properties/index.ts";
import { type Group, type QueryRow, type Schema, getValue } from "./types.ts";

/** `zone` is the time zone dates group by day in; UTC when absent. */
export interface GroupContext {
  schema: Schema;
  zone?: string;
}

/** The property types a view can group by. */
export const GROUPABLE_TYPES: ReadonlySet<PropertyDefParsed["type"]> = new Set(["select", "status", "number", "checkbox", "text", "url", "email", "phone", "date"]);

type PropValue = RowProps[PropertyId];
type Bucket = { key: string; label: string; value: PropValue; order: number | string };

const textBucket = (text: string, value: PropValue): Bucket | undefined => (text === "" ? undefined : { key: `v:${text}`, label: text, value, order: text });

const checkboxBucket = (on: boolean): Bucket => ({ key: `v:${on}`, label: on ? "Checked" : "Unchecked", value: on, order: on ? 1 : 0 });

/** An array value is the rich text of a text property. */
const isListValue = (v: unknown): v is PropValue & Parameters<typeof plainText>[0] => Array.isArray(v);

/** The group a value of a non-option property falls in; undefined for no value. Dates group by day (in `zone`). */
function bucketOf(type: PropertyDefParsed["type"], v: unknown, zone: string): Bucket | undefined {
  if (type === "checkbox") return checkboxBucket(v === true);
  if (type === "number") return typeof v === "number" ? { key: `v:${v}`, label: String(v), value: v, order: v } : undefined;
  if (type === "date") {
    const date: DateValue | null = parseDateValue(v);
    if (date === null) return undefined;
    const day = date.start.length === 10 ? date.start : dayKeyInZone(new Date(date.start), zone);
    return { key: `v:${day}`, label: formatDate({ start: day }, { zone }), value: { start: day }, order: day };
  }
  if (isListValue(v)) return textBucket(plainText(v), v);
  return typeof v === "string" ? textBucket(v, v) : undefined;
}

/** One group per distinct value, plus the "no value" group (never for a checkbox, which always has both). */
function groupByValue(rows: readonly QueryRow[], group: NonNullable<ViewConfig["group"]>, { schema, zone = "UTC" }: GroupContext): Group[] {
  const type = schema.get(group.propertyId)?.type ?? "unknown";
  const empty: Group = { key: "__empty", rows: [] };
  const found = new Map<string, Group & { order: number | string }>();
  const add = (b: Bucket) => {
    const hit = found.get(b.key) ?? { key: b.key, label: b.label, value: b.value, order: b.order, rows: [] };
    found.set(b.key, hit);
    return hit;
  };
  if (type === "checkbox") [false, true].forEach((on) => add(checkboxBucket(on)));
  for (const r of rows) {
    const b = bucketOf(type, getValue(r, group.propertyId, schema), zone);
    (b === undefined ? empty : add(b)).rows.push(r);
  }
  const dir = group.sort === "descending" ? -1 : 1;
  const sorted = [...found.values()].sort((a, b) => dir * (typeof a.order === "number" && typeof b.order === "number" ? a.order - b.order : String(a.order).localeCompare(String(b.order))));
  const groups = sorted.map(({ key, label, value, rows }): Group => ({ key, label, value, rows }));
  const all = empty.rows.length > 0 ? [empty, ...groups] : groups;
  return group.hideEmpty ? all.filter((g) => g.rows.length > 0) : all;
}

/** Group rows by a property: `key` is the OptionId for select/status, `v:<value>` otherwise, or `"__empty"`. */
export function groupRows(rows: readonly QueryRow[], group: NonNullable<ViewConfig["group"]>, context: GroupContext): Group[] {
  const { schema } = context;
  const def = schema.get(group.propertyId);
  if (def !== undefined && def.type !== "select" && def.type !== "status" && GROUPABLE_TYPES.has(def.type)) return groupByValue(rows, group, context);
  const baseOpts = optionsOf(def);
  const opts = group.sort === "descending" ? [...baseOpts].reverse() : baseOpts;
  const groups: Group[] = opts.map((option) => ({
    key: option.id,
    value: option.id,
    option,
    ...(def?.type === "status" ? { statusGroup: statusGroupOf(def, option.id) } : {}),
    rows: [],
  }));
  const empty: Group = { key: "__empty", rows: [] };
  const byKey = new Map(groups.map((g) => [g.key, g]));
  for (const r of rows) {
    const v = getValue(r, group.propertyId, schema);
    const target = typeof v === "string" ? byKey.get(v) : undefined;
    (target ?? empty).rows.push(r);
  }
  // Rows with no value keep a column (status too): a board must never lose cards. Dropped below when it is empty.
  const all = [empty, ...groups];
  return group.hideEmpty
    ? all.filter((g) => g.rows.length > 0)
    : all.filter((g) => g.key !== "__empty" || g.rows.length > 0);
}
