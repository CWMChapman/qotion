import { z } from "zod";
import { NotionProperty, RollupFunction } from "@tn/core/contracts";

const RawOption = z.looseObject({
  id: z.string().optional(),
  name: z.string(),
  color: z.string().optional(),
});
type RawOption = z.infer<typeof RawOption>;

const RawStatusGroup = z.looseObject({
  id: z.string(),
  name: z.string(),
  option_ids: z.array(z.string()).optional(),
});

const RawPropertySchema = z.looseObject({
  name: z.string().optional(),
  type: z.string(),
  select: z.looseObject({ options: z.array(RawOption) }).optional(),
  multi_select: z.looseObject({ options: z.array(RawOption) }).optional(),
  status: z
    .looseObject({
      options: z.array(RawOption),
      groups: z.array(RawStatusGroup),
    })
    .optional(),
  formula: z.looseObject({ expression: z.string() }).optional(),
  relation: z
    .looseObject({ database_id: z.string().optional(), dual_property: z.looseObject({ synced_property_name: z.string().optional() }).nullable().optional() })
    .optional(),
  rollup: z.looseObject({ relation_property_name: z.string(), rollup_property_name: z.string(), function: z.string() }).optional(),
});

export type StatusGroupId = "to_do" | "in_progress" | "complete";

/** The group a Notion id or name identifies for certain; undefined for a renamed group. */
export function knownStatusGroupId(id: string, name: string): StatusGroupId | undefined {
  if (id === "to_do" || id === "in_progress" || id === "complete") return id;
  const lower = name.trim().toLowerCase();
  if (lower === "complete" || lower === "done") return "complete";
  if (lower === "in progress" || lower === "in_progress") return "in_progress";
  if (lower === "to-do" || lower === "to do" || lower === "todo" || lower === "to_do") return "to_do";
  return undefined;
}

const GROUP_ORDER: readonly StatusGroupId[] = ["to_do", "in_progress", "complete"];

/**
 * One distinct group id per Notion status group, in the given order; null when there are more groups than we
 * have (the property is then unsupported). Two passes: groups Notion names like ours claim their id first, so a
 * renamed group never takes "complete" from a later group that really is Complete; the rest fill the free ids
 * in order. Shared by properties and view filters so both agree.
 */
export function statusGroupIds(groups: ReadonlyArray<{ id: string; name: string }>): StatusGroupId[] | null {
  if (groups.length > GROUP_ORDER.length) return null;
  const used = new Set<StatusGroupId>();
  const claimed = groups.map((g) => {
    const id = knownStatusGroupId(g.id, g.name);
    if (id === undefined || used.has(id)) return undefined;
    used.add(id);
    return id;
  });
  const free = GROUP_ORDER.filter((id) => !used.has(id));
  return claimed.map((id) => id ?? free.shift()).filter((id): id is StatusGroupId => id !== undefined);
}

function mapOptions(options: readonly RawOption[]): Array<{ name: string; color: string }> {
  return options.map((o) => ({ name: o.name, color: o.color ?? "default" }));
}

function mapStatusGroups(
  status: NonNullable<z.infer<typeof RawPropertySchema>["status"]>,
): Array<{ id: StatusGroupId; name: string; options: Array<{ name: string; color: string }> }> | null {
  const ids = statusGroupIds(status.groups);
  if (ids === null) return null;
  const byId = new Map<string, RawOption>();
  for (const opt of status.options) {
    if (opt.id) byId.set(opt.id, opt);
  }
  return status.groups.map((g, i) => {
    const resolved: RawOption[] = [];
    for (const optId of g.option_ids ?? []) {
      const opt = byId.get(optId);
      if (opt) resolved.push(opt);
    }
    return {
      id: ids[i] ?? "to_do",
      name: g.name,
      options: mapOptions(resolved),
    };
  });
}

const PASSTHROUGH_TYPES: ReadonlySet<string> = new Set([
  "date", "url", "number", "checkbox", "files",
  "created_time", "last_edited_time", "created_by", "last_edited_by",
]);

function mapStatusProperty(name: string, status: z.infer<typeof RawPropertySchema>["status"]): NotionProperty {
  const groups = status ? mapStatusGroups(status) : [];
  if (groups === null) return NotionProperty.parse({ name, type: "unsupported", notionType: "status" });
  const defaultOption = groups[0]?.options[0]?.name;
  return NotionProperty.parse({
    name,
    type: "status",
    notionType: "status",
    groups,
    ...(defaultOption ? { defaultOption } : {}),
  });
}

/** Notion's names that differ from ours; the rest match, and one we lack stays unsupported. */
const ROLLUP_NAMES: Readonly<Record<string, string>> = { count: "count_all", unique: "count_unique", empty: "count_empty", not_empty: "count_not_empty" };

function mapRollup(name: string, raw: z.infer<typeof RawPropertySchema>["rollup"]): NotionProperty | undefined {
  if (raw === undefined) return undefined;
  const fn = RollupFunction.safeParse(ROLLUP_NAMES[raw.function] ?? raw.function);
  if (!fn.success) return undefined;
  const rollup = { relation: raw.relation_property_name, property: raw.rollup_property_name, function: fn.data };
  return NotionProperty.parse({ name, type: "rollup", notionType: "rollup", rollup });
}

/** Multi-select, people, relation, email, phone and formula. */
function mapRelation(name: string, raw: z.infer<typeof RawPropertySchema>["relation"]): NotionProperty | undefined {
  if (raw?.database_id === undefined) return undefined;
  const pairPropertyName = raw.dual_property?.synced_property_name;
  const relation = { targetNotionDatabaseId: raw.database_id.replaceAll("-", "").toLowerCase(), ...(pairPropertyName ? { pairPropertyName } : {}) };
  return NotionProperty.parse({ name, type: "relation", notionType: "relation", relation });
}

function mapAddedProperty(name: string, prop: z.infer<typeof RawPropertySchema>): NotionProperty | undefined {
  if (prop.type === "multi_select") {
    return NotionProperty.parse({ name, type: "multi_select", notionType: "multi_select", options: mapOptions(prop.multi_select?.options ?? []) });
  }
  if (prop.type === "formula") {
    return NotionProperty.parse({ name, type: "formula", notionType: "formula", formula: prop.formula?.expression ?? "" });
  }
  if (prop.type === "relation") return mapRelation(name, prop.relation);
  if (prop.type === "rollup") return mapRollup(name, prop.rollup);
  if (prop.type === "people") return NotionProperty.parse({ name, type: "person", notionType: "people" });
  if (prop.type === "email") return NotionProperty.parse({ name, type: "email", notionType: "email" });
  if (prop.type === "phone_number") return NotionProperty.parse({ name, type: "phone", notionType: "phone_number" });
  return undefined;
}

function mapOneProperty(key: string, raw: unknown): NotionProperty {
  const prop = RawPropertySchema.parse(raw);
  const name = prop.name ?? key;
  if (prop.type === "title" || prop.type === "rich_text") {
    return NotionProperty.parse({ name, type: prop.type === "title" ? "title" : "text", notionType: prop.type });
  }
  if (prop.type === "select") {
    return NotionProperty.parse({ name, type: "select", notionType: "select", options: mapOptions(prop.select?.options ?? []) });
  }
  const typed = mapAddedProperty(name, prop);
  if (typed !== undefined) return typed;
  if (prop.type === "status") return mapStatusProperty(name, prop.status);
  if (PASSTHROUGH_TYPES.has(prop.type)) return NotionProperty.parse({ name, type: prop.type, notionType: prop.type });
  return NotionProperty.parse({ name, type: "unsupported", notionType: prop.type });
}

/** Maps a Notion API database/data-source `properties` record into `NotionProperty[]`. */
export function mapNotionProperties(raw: Record<string, unknown> | undefined): NotionProperty[] {
  if (!raw) return [];
  return Object.entries(raw).map(([key, value]) => mapOneProperty(key, value));
}
