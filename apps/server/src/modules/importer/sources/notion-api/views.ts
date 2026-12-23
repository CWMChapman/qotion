// Notion Views API view -> the name-keyed NotionView the view mapper reads. The API names properties by id (or
// name), so each is resolved through the data source's properties. What cannot be translated is passed on in a
// form the mapper rejects and reports, never silently dropped.
import { z } from "zod";
import { NotionView, RelativeDay, RelativeRange } from "@tn/core/contracts";
import type { NotionViewResponse } from "./client.ts";
import { type StatusGroupId, statusGroupIds } from "./properties.ts";

type Obj = Record<string, unknown>;

export interface PropertyRefs {
  /** The property name for an id or a name; the key itself when unknown. */
  name(key: string): string;
  /** The name of the first property of this Notion type. */
  ofType(type: string): string | undefined;
  /** The group of a status property that a filter value (group id or name) means; undefined when not certain. */
  statusGroup(property: string, value: string): StatusGroupId | undefined;
  all: string[];
}

const RawGroup = z.looseObject({ id: z.string(), name: z.string() });
const RawRef = z.looseObject({
  id: z.string().optional(),
  name: z.string().optional(),
  type: z.string(),
  status: z.looseObject({ groups: z.array(RawGroup).optional() }).optional(),
});

const decoded = (id: string): string => {
  try {
    return decodeURIComponent(id);
  } catch {
    return id;
  }
};

export function propertyRefs(raw: Record<string, unknown> | undefined): PropertyRefs {
  const byId = new Map<string, string>();
  const byType = new Map<string, string>();
  const all: string[] = [];
  const groupsOf = new Map<string, z.infer<typeof RawGroup>[]>();
  for (const [key, value] of Object.entries(raw ?? {})) {
    const prop = RawRef.parse(value);
    const name = prop.name ?? key;
    all.push(name);
    if (prop.status?.groups) groupsOf.set(name, prop.status.groups);
    if (prop.id !== undefined) byId.set(decoded(prop.id), name);
    if (!byType.has(prop.type)) byType.set(prop.type, name);
  }
  return {
    name: (key) => byId.get(decoded(key)) ?? key,
    ofType: (type) => byType.get(type),
    statusGroup: (property, value) => {
      const wanted = value.toLowerCase();
      const groups = groupsOf.get(property) ?? [];
      const at = groups.findIndex((g) => g.id === value || g.name.toLowerCase() === wanted);
      return at < 0 ? undefined : statusGroupIds(groups)?.[at];
    },
    all,
  };
}

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const unsupported = (reason: string): Obj => ({ type: "unsupported", reason });

const TEXT_OPS: Readonly<Record<string, string>> = {
  equals: "string_is",
  does_not_equal: "string_is_not",
  contains: "string_contains",
  does_not_contain: "string_does_not_contain",
  starts_with: "string_starts_with",
  ends_with: "string_ends_with",
};
const NUMBER_OPS: Readonly<Record<string, string>> = {
  equals: "number_equals",
  does_not_equal: "number_does_not_equal",
  greater_than: "number_greater_than",
  greater_than_or_equal_to: "number_greater_than_or_equal_to",
  less_than: "number_less_than",
  less_than_or_equal_to: "number_less_than_or_equal_to",
};
const DATE_OPS: Readonly<Record<string, string>> = {
  equals: "date_is",
  before: "date_is_before",
  after: "date_is_after",
  on_or_before: "date_is_on_or_before",
  on_or_after: "date_is_on_or_after",
};
const CHECKBOX_OPS: Readonly<Record<string, string>> = { equals: "checkbox_is", does_not_equal: "checkbox_is_not" };
const PEOPLE_OPS: Readonly<Record<string, string>> = { contains: "person_is", does_not_contain: "person_is_not" };

type Condition = { operator: string; value?: Obj } | Obj;

const exact = (operator: string | undefined, value: unknown): Condition =>
  operator === undefined ? unsupported("unsupported filter operator") : { operator, value: { type: "exact", value } };

function dateCondition(op: string, value: unknown): Condition {
  if (RelativeRange.safeParse(op).success) return { operator: "date_is_within", value: { type: "range", value: op } };
  const operator = DATE_OPS[op];
  if (operator === undefined) return unsupported(`unsupported date operator "${op}"`);
  const type = RelativeDay.safeParse(value).success ? "relative" : "exact";
  return { operator, value: { type, value } };
}

function optionCondition(kind: "select" | "multi_select" | "status", op: string, value: unknown): Condition {
  const name = text(value);
  if (name === undefined) return unsupported(`unsupported ${kind} filter value`);
  const prefix = kind === "status" ? "status" : "enum";
  const [is, isNot] = kind === "multi_select" ? ["contains", "does_not_contain"] : ["equals", "does_not_equal"];
  if (op !== is && op !== isNot) return unsupported(`unsupported ${kind} operator "${op}"`);
  return { operator: op === is ? `${prefix}_is` : `${prefix}_is_not`, value: { type: "is_option", value: name } };
}

function statusGroupCondition(property: string, value: unknown, refs: PropertyRefs): Condition {
  const name = text(value);
  const group = name === undefined ? undefined : refs.statusGroup(property, name);
  if (group === undefined) return unsupported("unknown status group");
  return { operator: "status_is_group", value: { type: "is_group", value: group } };
}

function peopleCondition(op: string, value: unknown): Condition {
  const operator = PEOPLE_OPS[op];
  if (operator === undefined) return unsupported(`unsupported person operator "${op}"`);
  if (value !== "me") return unsupported("a filter on a Notion user: users are not mapped");
  return { operator, value: { type: "me" } };
}

const CONDITIONS: Readonly<Record<string, (op: string, value: unknown) => Condition>> = {
  title: (op, v) => exact(TEXT_OPS[op], v),
  rich_text: (op, v) => exact(TEXT_OPS[op], v),
  url: (op, v) => exact(TEXT_OPS[op], v),
  number: (op, v) => exact(NUMBER_OPS[op], v),
  checkbox: (op, v) => exact(CHECKBOX_OPS[op], v),
  select: (op, v) => optionCondition("select", op, v),
  status: (op, v) => optionCondition("status", op, v),
  multi_select: (op, v) => optionCondition("multi_select", op, v),
  email: (op, v) => exact(TEXT_OPS[op], v),
  phone_number: (op, v) => exact(TEXT_OPS[op], v),
  date: dateCondition,
  created_time: dateCondition,
  last_edited_time: dateCondition,
  people: peopleCondition,
  created_by: peopleCondition,
  last_edited_by: peopleCondition,
};

function filterProperty(raw: Obj, refs: PropertyRefs): string | undefined {
  const timestamp = text(raw["timestamp"]);
  if (timestamp !== undefined) return refs.ofType(timestamp);
  const key = text(raw["property"]);
  return key === undefined ? undefined : refs.name(key);
}

/** The one `{<type>: {<operator>: value}}` condition of a rule; null for any other shape. */
function conditionOf(raw: Obj): { kind: string; op: string; value: unknown } | null {
  const kind = Object.keys(raw).find((k) => Object.hasOwn(CONDITIONS, k));
  const body = kind === undefined ? undefined : raw[kind];
  const [entry, ...rest] = isObj(body) ? Object.entries(body) : [];
  if (kind === undefined || entry === undefined || rest.length > 0) return null;
  return { kind, op: entry[0], value: entry[1] };
}

function filterRule(raw: Obj, refs: PropertyRefs): Obj {
  const property = filterProperty(raw, refs);
  if (property === undefined) return unsupported(`no property for the filter on ${text(raw["timestamp"]) ?? "an unnamed property"}`);
  const found = conditionOf(raw);
  if (found === null) return unsupported(`unsupported filter on "${property}"`);
  const { kind, op, value } = found;
  if (op === "is_empty" || op === "is_not_empty") return { type: "property", property, operator: op };
  const condition =
    kind === "status" && op === "group_equals"
      ? statusGroupCondition(property, value, refs)
      : (CONDITIONS[kind]?.(op, value) ?? unsupported("unsupported filter"));
  return "operator" in condition ? { type: "property", property, ...condition } : condition;
}

function filterNode(raw: unknown, refs: PropertyRefs): Obj {
  if (!isObj(raw)) return unsupported("filter node is not an object");
  for (const operator of ["and", "or"] as const) {
    const children = raw[operator];
    if (!Array.isArray(children)) continue;
    const filters = children.map((child) => filterNode(child, refs));
    return filters.find((f) => f["type"] === "unsupported") ?? { type: "group", operator, filters };
  }
  return filterRule(raw, refs);
}

function rootFilter(raw: Obj, refs: PropertyRefs): Obj {
  const node = filterNode(raw, refs);
  return node["type"] === "property" ? { type: "group", operator: "and", filters: [node] } : node;
}

function sort(raw: Obj, refs: PropertyRefs): Obj {
  const timestamp = text(raw["timestamp"]);
  const property = timestamp !== undefined ? (refs.ofType(timestamp) ?? timestamp) : refs.name(text(raw["property"]) ?? "");
  return { property, direction: raw["direction"] };
}

// Qotion quick filters hold no value: a select filters by option, a status by group.
function quickFilter([key, condition]: [string, unknown], refs: PropertyRefs): Obj {
  const kind = isObj(condition) ? ["select", "multi_select", "status"].find((k) => k in condition) : undefined;
  const operator = kind === "select" || kind === "multi_select" ? "enum_is" : kind === "status" ? "status_is_group" : "unsupported";
  return { property: refs.name(key), operator };
}

const Configuration = z.looseObject({
  properties: z
    .array(z.looseObject({ property_id: z.string(), visible: z.boolean().optional(), width: z.number().optional() }))
    .nullable()
    .optional(),
  group_by: z
    .looseObject({
      property_id: z.string(),
      group_by: z.string().optional(),
      sort: z.looseObject({ type: z.string() }).nullable().optional(),
      hide_empty_groups: z.boolean().optional(),
    })
    .nullable()
    .optional(),
  date_property_id: z.string().nullable().optional(),
  cover: z.looseObject({ type: z.string(), property_id: z.string().nullable().optional() }).nullable().optional(),
  cover_size: z.string().nullable().optional(),
  card_layout: z.string().nullable().optional(),
});
type Configuration = z.infer<typeof Configuration>;

function columns(config: Configuration, refs: PropertyRefs): Obj {
  const entries = config.properties;
  if (!entries) return { visible: refs.all };
  const widths: Record<string, number> = {};
  for (const entry of entries) {
    if (entry.width !== undefined) widths[refs.name(entry.property_id)] = Math.round(entry.width);
  }
  const visible = entries.filter((e) => e.visible !== false).map((e) => refs.name(e.property_id));
  return { visible, ...(Object.keys(widths).length > 0 ? { widths } : {}) };
}

function layout(config: Configuration, refs: PropertyRefs): Obj {
  const { group_by: group, cover } = config;
  return {
    ...(group
      ? {
          groupBy: {
            property: refs.name(group.property_id),
            sort: group.sort?.type ?? "manual",
            hideEmpty: group.hide_empty_groups ?? false,
            ...(group.group_by === "group" ? { groupBy: "group" } : {}),
          },
        }
      : {}),
    ...(config.date_property_id ? { calendarBy: refs.name(config.date_property_id) } : {}),
    ...(cover ? { cover: { type: cover.type, ...(cover.property_id ? { property: refs.name(cover.property_id) } : {}) } } : {}),
    ...(config.cover_size ? { coverSize: config.cover_size } : {}),
    ...(config.card_layout ? { cardLayout: config.card_layout } : {}),
  };
}

export function mapNotionView(view: NotionViewResponse, refs: PropertyRefs): NotionView {
  const config = Configuration.parse(view.configuration ?? {});
  const quickFilters = Object.entries(view.quick_filters ?? {}).map((entry) => quickFilter(entry, refs));
  return NotionView.parse({
    id: view.id,
    name: view.name ?? "",
    type: view.type,
    ...columns(config, refs),
    ...layout(config, refs),
    ...(view.filter ? { filter: rootFilter(view.filter, refs) } : {}),
    ...(view.sorts?.length ? { sorts: view.sorts.map((s) => sort(s, refs)) } : {}),
    ...(quickFilters.length > 0 ? { quickFilters } : {}),
  });
}
