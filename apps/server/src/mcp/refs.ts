import {
  DateValue,
  DayKey,
  FilterGroup,
  type FilterOperator,
  type JsonPropertyValue,
  type McpFilter,
  type McpSort,
  type OptionId,
  type PropertyDef,
  type PropertyId,
  type PropertyValue,
  type ComputedPropertyType,
  isComputedPropertyType,
  PlainValue,
  RelativeDay,
  RelativeRange,
  RichText,
  RowId,
  SafeUrl,
  UserId,
} from "@tn/core/contracts";
import { z } from "zod";
import { AppError } from "../errors.ts";

// Agent-facing references to properties and options, and agent values → stored values.
// Pure: no I/O, no module imports. Every rejection is VALIDATION_FAILED with a message the agent can act on.

const fail = (message: string): AppError => new AppError("VALIDATION_FAILED", message);

function check<T>(schema: z.ZodType<T>, where: string, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw fail(`${where}: ${result.error.issues[0]?.message ?? "invalid value"}`);
  return result.data;
}

/** Id first (case-insensitive), else the one exact case-insensitive name. */
function pickOne<T extends { id: string; name: string }>(items: readonly T[], ref: string, kind: string): T {
  const wanted = ref.toLowerCase();
  const byId = items.find((item) => item.id.toLowerCase() === wanted);
  const matches = byId ? [byId] : items.filter((item) => item.name.toLowerCase() === wanted);
  const [first, ...rest] = matches;
  if (first && rest.length === 0) return first;
  if (first) throw fail(`${ref}: ambiguous ${kind} name; use its id`);
  throw fail(`${ref}: unknown ${kind}; valid: ${items.map((item) => item.name).join(", ")}`);
}

export function resolveProperty(props: readonly PropertyDef[], ref: string): PropertyDef {
  return pickOne(props, ref, "property");
}

function optionsOf(prop: PropertyDef): readonly { id: OptionId; name: string }[] {
  if (prop.type === "select" || prop.type === "multi_select" || prop.type === "status") return prop.config.options;
  throw fail(`${prop.name}: only select, multi-select and status properties have options`);
}

export function resolveOption(prop: PropertyDef, nameOrId: string): OptionId {
  return pickOne(optionsOf(prop), nameOrId, "option").id;
}

function textOf(where: string, json: JsonPropertyValue): RichText {
  const text = check(z.string(), where, json);
  return text === "" ? [] : check(RichText, where, [{ text }]);
}

/** A day key, or any instant normalised to the canonical `.sss` UTC form the stored value requires. */
function dayOrInstant(where: string, text: string): string {
  if (DayKey.safeParse(text).success) return text;
  const ms = Date.parse(text);
  if (Number.isNaN(ms)) throw fail(`${where}: not a date: ${text}`);
  return new Date(ms).toISOString();
}

function dateOf(where: string, json: JsonPropertyValue): DateValue {
  if (typeof json === "string") return check(DateValue, where, { start: dayOrInstant(where, json) });
  if (json === null || typeof json !== "object" || !("start" in json)) throw fail(`${where}: expected a date`);
  const end = json.end === undefined ? {} : { end: dayOrInstant(where, json.end) };
  return check(DateValue, where, { start: dayOrInstant(where, json.start), ...end });
}

/** What `null` stores: a checkbox has no empty state. */
const cleared = (type: PropertyDef["type"]): PropertyValue => (type === "checkbox" ? false : type === "multi_select" || type === "person" || type === "relation" ? [] : null);

type Writable = Exclude<PropertyDef["type"], ComputedPropertyType>;
/** Members' ids by lower-cased email, resolved by the tool before the (pure) readers run. */
export type EmailIds = ReadonlyMap<string, UserId>;
const NO_EMAILS: EmailIds = new Map();

/** A user id, or the email of a workspace member. */
function personId(where: string, ref: string, emails: EmailIds): UserId {
  const id = UserId.safeParse(ref);
  if (id.success) return id.data;
  const found = emails.get(ref.trim().toLowerCase());
  if (found === undefined) throw fail(`${where}: unknown person ${ref}; use a user id from list_users or a member's email`);
  return found;
}

/** One person or a list, as ids, emails or the `{ id, name }` objects reads return. */
const personRefs = (json: unknown): string[] =>
  (Array.isArray(json) ? json : [json]).map((item: unknown) => (isPlainObject(item) && typeof item["id"] === "string" ? item["id"] : String(item))).filter((ref) => ref !== "");

/** A row id, or a page URL (`/p/<id>`). */
function rowId(where: string, ref: string): RowId {
  const id = RowId.safeParse(/\/p\/([0-9a-fA-F-]{36})/.exec(ref)?.[1] ?? ref);
  if (!id.success) throw fail(`${where}: not a page id or page URL: ${ref}`);
  return id.data;
}

type Reader = (prop: PropertyDef, json: Exclude<JsonPropertyValue, null>, emails: EmailIds) => PropertyValue;

const plainOf: Reader = (prop, json) => (json === "" ? null : check(PlainValue, prop.name, json));
const optionOf: Reader = (prop, json) => resolveOption(prop, check(z.string(), prop.name, json));

const READERS: Readonly<Record<Writable, Reader>> = {
  title: (prop, json) => textOf(prop.name, json),
  text: (prop, json) => textOf(prop.name, json),
  number: (prop, json) => check(z.number(), prop.name, json),
  checkbox: (prop, json) => check(z.boolean(), prop.name, json),
  select: optionOf,
  status: optionOf,
  multi_select: (prop, json) => [...new Set(check(z.array(z.string()), prop.name, typeof json === "string" ? [json] : json).map((name) => resolveOption(prop, name)))],
  date: (prop, json) => dateOf(prop.name, json),
  url: (prop, json) => check(SafeUrl, prop.name, json),
  email: plainOf,
  phone: plainOf,
  person: (prop, json, emails) => [...new Set(personRefs(json).map((ref) => personId(prop.name, ref, emails)))],
  relation: (prop, json) => [...new Set(personRefs(json).map((ref) => rowId(prop.name, ref)))],
  files: (prop) => {
    throw fail(`${prop.name}: files can only be read or cleared (null) through MCP`);
  },
};

/** Agent JSON → stored value for one property. Computed values cannot be set, so they are rejected. */
export function toStoredValue(prop: PropertyDef, json: JsonPropertyValue, emails: EmailIds = NO_EMAILS): PropertyValue {
  const { type } = prop;
  if (isComputedPropertyType(type)) throw fail(`${prop.name}: ${type} values are computed and cannot be set`);
  return json === null ? cleared(type) : READERS[type](prop, json, emails);
}

/** Keys are property ids or names; the same property named twice is an error. */
export function toStoredProps(props: readonly PropertyDef[], values: Record<string, JsonPropertyValue>, emails: EmailIds = NO_EMAILS): Record<string, PropertyValue> {
  const out: Record<string, PropertyValue> = {};
  for (const [ref, json] of Object.entries(values)) {
    const def = resolveProperty(props, ref);
    if (def.id in out) throw fail(`${ref}: the same property is set twice`);
    out[def.id] = toStoredValue(def, json, emails);
  }
  return out;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const DATE_TYPES: ReadonlySet<PropertyDef["type"]> = new Set(["date", "created_time", "last_edited_time"]);

function dateFilterValue(raw: string): unknown {
  if (RelativeDay.safeParse(raw).success) return { type: "relative", value: raw };
  if (RelativeRange.safeParse(raw).success) return { type: "range", value: raw };
  return { type: "exact", value: raw };
}

/** Conditions whose value names a person or a page; undefined for the others. */
function namedValue(where: string, op: FilterOperator, { raw, emails }: { raw: string; emails: EmailIds }): unknown {
  if (op === "relation_contains" || op === "relation_does_not_contain") return { type: "row", rowId: rowId(where, raw) };
  if (op !== "person_is" && op !== "person_is_not") return undefined;
  return raw === "me" ? { type: "me" } : { type: "user", userId: raw.includes("@") ? personId(where, raw, emails) : raw };
}

/** Agent filter value → FilterValue shape; object values pass through and are validated by the stored schema. */
function valueOf(def: PropertyDef, op: FilterOperator, { raw, emails }: { raw: unknown; emails: EmailIds }): unknown {
  if (typeof raw !== "string") return isPlainObject(raw) ? raw : { type: "exact", value: raw };
  const named = namedValue(def.name, op, { raw, emails });
  if (named !== undefined) return named;
  if (op === "status_is_group") return { type: "status_group", groupId: raw };
  if (def.type === "select" || def.type === "multi_select" || def.type === "status") return { type: "option", optionId: resolveOption(def, raw) };
  return DATE_TYPES.has(def.type) || (def.type === "rollup" && op.startsWith("date_")) ? dateFilterValue(raw) : { type: "exact", value: raw };
}

function groupOf(props: readonly PropertyDef[], group: McpFilter, emails: EmailIds): unknown {
  return { type: "group", operator: group.operator, filters: group.filters.map((node) => nodeOf(props, node, emails)) };
}

function nodeOf(props: readonly PropertyDef[], node: McpFilter["filters"][number], emails: EmailIds): unknown {
  if ("filters" in node) return groupOf(props, node, emails);
  const def = resolveProperty(props, node.property);
  const value = node.value === undefined ? undefined : valueOf(def, node.operator, { raw: node.value, emails });
  return { type: "property", propertyId: def.id, operator: node.operator, ...(value === undefined ? {} : { value }) };
}

/** Property and option names become ids; the result must satisfy the stored FilterGroup schema. */
export function resolveFilter(props: readonly PropertyDef[], filter: McpFilter, emails: EmailIds = NO_EMAILS): FilterGroup {
  return check(FilterGroup, "filter", groupOf(props, filter, emails));
}

const isEmail = (value: unknown): value is string => typeof value === "string" && value.includes("@");

/** The emails a write's person values name, so that the caller can look them up. */
export function personEmails(props: readonly PropertyDef[], values: Record<string, JsonPropertyValue>): string[] {
  return Object.entries(values).flatMap(([ref, json]) => (resolveProperty(props, ref).type === "person" && json !== null ? personRefs(json).filter(isEmail) : []));
}

/** The emails a filter's person conditions name. */
export function filterEmails(filter: McpFilter): string[] {
  return filter.filters.flatMap((node) => {
    if ("filters" in node) return filterEmails(node);
    return (node.operator === "person_is" || node.operator === "person_is_not") && isEmail(node.value) ? [node.value] : [];
  });
}

export function resolveSorts(
  props: readonly PropertyDef[],
  sorts: readonly McpSort[],
): { propertyId: PropertyId; direction: McpSort["direction"] }[] {
  return sorts.map((sort) => ({ propertyId: resolveProperty(props, sort.property).id, direction: sort.direction }));
}

const FILE_PREFIX = "/api/v1/files/";
const IMG_INLINE = /!\[([^\]]*)\]\(\s*<?([^)\s>]*)>?((?:\s+(?:"[^"]*"|'[^']*'))?)\s*\)/g;
const IMG_REFERENCE = /!\[([^\]]*)\](?!\()/g;
const IMG_HTML = /<img\b[^>]*>/gi;
const HTML_SRC = /\bsrc\s*=\s*["']?([^"'\s>]+)/i;

function isOwnFile(url: string, appUrl: string): boolean {
  return url.startsWith(FILE_PREFIX) || url.startsWith(`${appUrl}${FILE_PREFIX}`);
}

/**
 * Agent Markdown keeps its own file images (`/api/v1/files/<id>`) and turns every other image into a plain link,
 * so nothing is fetched from an outside host when the page renders. Reference-style and raw `<img>` images are
 * neutralised too; autolinks and ordinary links are untouched.
 */
export function sanitizeAgentMarkdown(md: string, appUrl: string): string {
  const base = appUrl.replace(/\/+$/, "");
  return md
    .replace(IMG_INLINE, (...match: string[]) => {
      const [whole, alt, url, title] = match;
      return isOwnFile(url ?? "", base) ? (whole ?? "") : `[${alt ?? ""}](${url ?? ""}${title ?? ""})`;
    })
    .replace(IMG_REFERENCE, "[$1]")
    .replace(IMG_HTML, (tag: string) => {
      const src = HTML_SRC.exec(tag)?.[1];
      return src === undefined ? "" : `[${src}](${src})`;
    });
}
