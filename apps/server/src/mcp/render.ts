import {
  DateValue,
  type JsonPropertyValue,
  type PropertyDef,
  type PropertyValue,
  type RowId,
  UNTRUSTED_NOTICE,
  UserId,
  isComputedPropertyType,
} from "@tn/core/contracts";
import { filesOf, isRollupValue, rollupPlain, peopleOf, relatedOf, type QueryRow, getValue, schemaOf } from "@tn/core/domain";
import type { McpRow, RelatedTitles } from "./ports.ts";

// Stored values → agent JSON (the inverse of refs.ts). Pure: no I/O, no module imports.

type Scalar = string | number | boolean | null;

function optionName(prop: PropertyDef, id: string): string | null {
  if (prop.type !== "select" && prop.type !== "multi_select" && prop.type !== "status") return null;
  return prop.config.options.find((option) => option.id === id)?.name ?? null;
}

function dateJson(value: DateValue): string | { start: string; end: string } {
  if (value.end === undefined) return value.start;
  return { start: value.start, end: value.end };
}

function isDateValue(value: PropertyValue | Scalar): value is DateValue {
  return typeof value === "object" && value !== null && !Array.isArray(value) && "start" in value;
}

// Stored value shapes do not overlap (rich text array, date object, scalar), so the shape picks the output.
function valueJson(value: PropertyValue | Scalar): JsonPropertyValue {
  if (Array.isArray(value)) return value.map((span) => (typeof span === "object" && "text" in span ? span.text : typeof span === "object" && "name" in span ? span.name : "")).join("");
  if (isDateValue(value)) return dateJson(value);
  return typeof value === "object" ? null : value;
}

function filesJson(value: unknown): JsonPropertyValue {
  return filesOf(value).map((item) => (item.kind === "link" ? { name: item.name, url: item.url } : { name: item.name, file_id: item.fileId }));
}

/** How relation values are shown: the readable titles and where each page lives. */
export type Links = { related: RelatedTitles; url: (id: RowId) => string };

/** Linked pages the caller can read, live ones only. */
export function relationJson(value: unknown, links: Links | undefined): JsonPropertyValue {
  return relatedOf(value).flatMap((id) => {
    const title = links?.related.get(id);
    return title === undefined || links === undefined ? [] : [{ id, title, url: links.url(id) }];
  });
}

/** Output of a stored value, in the shape refs.ts accepts back. A formula passes its computed scalar through. */
export function toJsonValue(prop: PropertyDef, value: PropertyValue | Scalar | undefined, people: People = new Map()): JsonPropertyValue {
  // A relation needs the readable titles: see `relationJson`. Bare ids are never shown.
  return prop.type === "relation" ? [] : storedJson(prop, value, people);
}

function storedJson(prop: PropertyDef, value: PropertyValue | Scalar | undefined, people: People): JsonPropertyValue {
  if (prop.type === "person") return peopleOf(value).flatMap((id) => personJson(id, people) ?? []);
  if (value === undefined) return null;
  if (prop.type === "formula") return typeof value === "object" ? null : value;
  if (prop.type === "select" || prop.type === "status") return typeof value === "string" ? optionName(prop, value) : null;
  if (prop.type === "files") return filesJson(value);
  if (prop.type === "multi_select") return Array.isArray(value) ? value.flatMap((id) => (typeof id === "string" ? (optionName(prop, id) ?? []) : [])) : [];
  return valueJson(value);
}

/** Keyed by property name, in property order; a property without a value is null. */
export function toJsonProps(
  props: readonly PropertyDef[],
  values: Record<string, PropertyValue | undefined>,
  people?: People,
): Record<string, JsonPropertyValue> {
  const out: Record<string, JsonPropertyValue> = {};
  for (const def of props) out[def.name] = toJsonValue(def, values[def.id], people);
  return out;
}

export function toQueryRow(row: Omit<McpRow, "title">): QueryRow {
  return {
    id: row.id,
    createdTime: row.createdAt,
    createdBy: row.createdBy,
    lastEditedTime: row.lastEditedAt,
    lastEditedBy: row.lastEditedBy,
    props: row.properties,
    computed: row.rollups,
  };
}

type People = ReadonlyMap<UserId, string>;

/** A computed value (formula, created/edited time or person) as `getValue` returns it. */
function computedJson(value: unknown): JsonPropertyValue {
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "string") return value;
  const date = DateValue.safeParse(value);
  return date.success ? dateJson(date.data) : null;
}

/** A rollup: its number (a percentage as 0..100, like number properties), date, or list of strings. */
function rollupJson(value: unknown): JsonPropertyValue {
  if (isRollupValue(value) && value.kind === "list") return value.items.slice(0, 200);
  const plain = rollupPlain(value);
  return typeof plain === "object" && plain !== null ? dateJson(plain) : plain;
}

function personJson(value: unknown, people: People): { id: UserId; name: string } | null {
  const user = UserId.safeParse(value);
  return user.success ? { id: user.data, name: people.get(user.data) ?? "Unknown user" } : null;
}

/** `toJsonProps` for a database row: computed properties are read from the row, not from its stored values. */
export function rowToJsonProps(defs: readonly PropertyDef[], source: Omit<McpRow, "title">, { people, links }: { people: People; links?: Links }): Record<string, JsonPropertyValue> {
  const schema = schemaOf(defs);
  const row = toQueryRow(source);
  const out: Record<string, JsonPropertyValue> = {};
  for (const def of defs) {
    if (def.type === "created_by" || def.type === "last_edited_by") out[def.name] = personJson(getValue(row, def.id, schema), people);
    else if (def.type === "rollup") out[def.name] = rollupJson(getValue(row, def.id, schema));
    else if (isComputedPropertyType(def.type)) out[def.name] = computedJson(getValue(row, def.id, schema));
    else if (def.type === "relation") out[def.name] = relationJson(source.properties[def.id], links);
    else out[def.name] = toJsonValue(def, source.properties[def.id], people);
  }
  return out;
}

export function pageUrl(appUrl: string, slug: string, id: string): string {
  return `${appUrl.replace(/\/+$/, "")}/u/0/w/${slug}/p/${id}`;
}

/** Every output that carries workspace content gets the untrusted-data notice. */
export function withNotice<T extends object>(output: T): T & { notice: typeof UNTRUSTED_NOTICE } {
  return { ...output, notice: UNTRUSTED_NOTICE };
}
