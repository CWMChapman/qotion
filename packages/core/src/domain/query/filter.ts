import {
  type FilterGroupParsed,
  type FilterNodeParsed,
  type FilterOperator,
  type FilterRule,
  OPTION_PROPERTY_TYPES,
  OptionId,
  type PropertyDefParsed,
  type PropertyId,
  RowId,
  StatusGroupId,
  type ViewConfigParsed,
  isComputedPropertyType,
  isUnsupported,
  parseDateValue,
} from "@tn/core/contracts";
import { type DayKey, type QueryContext, dateValueDay, relativeRange, resolveRelative } from "../dates/index.ts";
import { isEmptyValue, optionsOf, relatedOf, rollupPlain, statusGroupOf, textFromValue } from "../properties/index.ts";
import { type QuickFilterState, type QueryRow, type Schema, getValue } from "./types.ts";

function dateKeyOf(v: unknown, zone: string): DayKey | null {
  const parsed = parseDateValue(v);
  if (!parsed) return null;
  return dateValueDay(parsed, zone);
}

function resolveDateTarget(rule: FilterRule, ctx: QueryContext): DayKey | undefined {
  const fv = rule.value;
  if (!fv) return undefined;
  if (fv.type === "relative") return resolveRelative(fv.value, ctx);
  if (fv.type === "exact") {
    const raw = String(fv.value);
    if (raw.includes("T")) {
      const parsed = parseDateValue({ start: raw });
      if (parsed) return dateValueDay(parsed, ctx.zone);
    }
    return raw.slice(0, 10);
  }
  return undefined;
}

const DATE_CMP: Readonly<Record<string, (d: DayKey, t: DayKey) => boolean>> = {
  date_is: (d, t) => d === t,
  date_is_before: (d, t) => d < t,
  date_is_after: (d, t) => d > t,
  date_is_on_or_before: (d, t) => d <= t,
  date_is_on_or_after: (d, t) => d >= t,
};

function matchDate(v: unknown, rule: FilterRule, ctx: QueryContext): boolean {
  if (rule.operator === "date_is_within") {
    if (rule.value?.type !== "range") return true;
    const day = dateKeyOf(v, ctx.zone);
    if (!day) return false;
    const range = relativeRange(rule.value.value, ctx);
    return day >= range.start && day <= range.end;
  }
  const target = resolveDateTarget(rule, ctx);
  if (target === undefined) return true;
  const day = dateKeyOf(v, ctx.zone);
  if (!day) return false;
  const cmp = DATE_CMP[rule.operator];
  return cmp ? cmp(day, target) : true;
}

/** A select or status rule naming an option the property no longer has; such a rule counts as empty. */
export function isStaleOptionRule(rule: FilterRule, def: PropertyDefParsed | undefined): boolean {
  if (def === undefined || !OPTION_PROPERTY_TYPES.has(def.type)) return false;
  if (!rule.operator.startsWith("enum_") && !rule.operator.startsWith("status_")) return false;
  const fv = rule.value;
  const target = fv?.type === "option" ? fv.optionId : fv?.type === "exact" ? fv.value : undefined;
  return target !== undefined && !optionsOf(def).some((o) => o.id === target);
}

/** A rule on a deleted property, or a group holding only such rules. It is kept (undo brings the property back) but ignored. */
export function isOrphanFilter(node: FilterNodeParsed, schema: Schema): boolean {
  if (isUnsupported(node)) return false;
  if (node.type === "property") return !schema.has(node.propertyId);
  return node.filters.length > 0 && node.filters.every((c) => isOrphanFilter(c, schema));
}

/** The view config as it applies now: rules and sorts on deleted properties left out. For reading, never for saving. */
export function liveViewConfig<T extends ViewConfigParsed>(config: T, schema: Schema): T {
  const prune = (g: FilterGroupParsed): FilterGroupParsed => ({
    ...g,
    filters: g.filters.filter((c) => !isOrphanFilter(c, schema)).map((c) => (!isUnsupported(c) && c.type === "group" ? prune(c) : c)),
  });
  const { filter } = config;
  return {
    ...config,
    filter: filter === undefined || filter.wrapsRoot === true ? filter : isOrphanFilter(filter, schema) ? undefined : prune(filter),
    sorts: config.sorts.filter((s) => schema.has(s.propertyId)),
  };
}

/** The children of an OR group; a deleted option among live "is" choices of one property (a quick filter) drops out. */
function orChoices(filters: readonly FilterNodeParsed[], schema: Schema): readonly FilterNodeParsed[] {
  const [first] = filters;
  if (first === undefined || isUnsupported(first) || first.type !== "property") return filters;
  const isChoice = (c: FilterNodeParsed): c is FilterRule =>
    !isUnsupported(c) && c.type === "property" && c.operator === "enum_is" && c.propertyId === first.propertyId;
  if (!filters.every(isChoice)) return filters;
  const live = filters.filter((c) => !isStaleOptionRule(c, schema.get(c.propertyId)));
  return live.length > 0 ? live : filters;
}

function matchStatus(v: unknown, rule: FilterRule, def: PropertyDefParsed | undefined): boolean {
  const fv = rule.value;
  if (!fv) return true;
  let hit: boolean;
  if (fv.type === "status_group") {
    hit = statusGroupOf(def, typeof v === "string" ? v : null)?.id === fv.groupId;
  } else if (fv.type === "option") {
    hit = v === fv.optionId;
  } else if (fv.type === "exact") {
    hit = v === fv.value;
  } else {
    return true;
  }
  return rule.operator === "status_is_not" ? !hit : hit;
}

function matchEnum(v: unknown, rule: FilterRule): boolean {
  const fv = rule.value;
  if (!fv) return true;
  const target = fv.type === "option" ? fv.optionId : fv.type === "exact" ? fv.value : undefined;
  if (target === undefined) return true;
  // A multi-select "is" means "contains".
  const hit = Array.isArray(v) ? v.includes(target) : v === target;
  return rule.operator === "enum_is" ? hit : !hit;
}

function matchPerson(v: unknown, rule: FilterRule, ctx: QueryContext): boolean {
  const fv = rule.value;
  if (fv?.type !== "user" && fv?.type !== "me") return true;
  const target = fv.type === "user" ? fv.userId : ctx.me;
  // "Me" with no viewer is nobody: fail closed rather than match every row.
  // A person value is a list, so the same operators read as contains / does not contain.
  const hit = Array.isArray(v) ? target !== undefined && v.includes(target) : target !== undefined && v === target;
  return rule.operator === "person_is" ? hit : !hit;
}

/** A rule without a page yet filters nothing. */
function matchRelation(v: unknown, rule: FilterRule): boolean {
  const fv = rule.value;
  if (fv?.type !== "row") return true;
  const hit = relatedOf(v).includes(fv.rowId);
  return rule.operator === "relation_contains" ? hit : !hit;
}

function matchCheckbox(v: unknown, rule: FilterRule): boolean {
  if (rule.value?.type !== "exact") return true;
  const hit = Boolean(v) === Boolean(rule.value.value);
  return rule.operator === "checkbox_is" ? hit : !hit;
}

const STRING_CMP: Readonly<Record<string, (s: string, t: string) => boolean>> = {
  string_is: (s, t) => s === t,
  string_is_not: (s, t) => s !== t,
  string_contains: (s, t) => s.includes(t),
  string_does_not_contain: (s, t) => !s.includes(t),
  string_starts_with: (s, t) => s.startsWith(t),
  string_ends_with: (s, t) => s.endsWith(t),
};

function matchString(v: unknown, rule: FilterRule): boolean {
  if (rule.value?.type !== "exact") return true;
  const target = String(rule.value.value);
  if (target === "") return true;
  const cmp = STRING_CMP[rule.operator];
  return cmp ? cmp(textFromValue(v).toLowerCase(), target.toLowerCase()) : true;
}

const NUMBER_CMP: Readonly<Record<string, (n: number, t: number) => boolean>> = {
  number_equals: (n, t) => n === t,
  number_does_not_equal: (n, t) => n !== t,
  number_greater_than: (n, t) => n > t,
  number_greater_than_or_equal_to: (n, t) => n >= t,
  number_less_than: (n, t) => n < t,
  number_less_than_or_equal_to: (n, t) => n <= t,
};

function matchNumber(v: unknown, rule: FilterRule): boolean {
  if (rule.value?.type !== "exact") return true;
  const t = Number(rule.value.value);
  if (typeof v !== "number" || Number.isNaN(v)) return false;
  const cmp = NUMBER_CMP[rule.operator];
  return cmp ? cmp(v, t) : true;
}

function matchEmpty(v: unknown, op: FilterOperator, def: PropertyDefParsed | undefined): boolean {
  const empty = def ? isEmptyValue(def, v) : v === null || v === undefined || v === "";
  return op === "is_empty" ? empty : !empty;
}

type Matcher = (v: unknown, rule: FilterRule, env: { def: PropertyDefParsed | undefined; ctx: QueryContext }) => boolean;

/** By operator prefix. */
const MATCHERS: ReadonlyArray<readonly [string, Matcher]> = [
  ["date_", (v, rule, env) => matchDate(v, rule, env.ctx)],
  ["status_", (v, rule, env) => matchStatus(v, rule, env.def)],
  ["enum_", matchEnum],
  ["person_", (v, rule, env) => matchPerson(v, rule, env.ctx)],
  ["relation_", matchRelation],
  ["checkbox_", matchCheckbox],
  ["string_", matchString],
  ["number_", matchNumber],
];

function matchesRule(row: QueryRow, rule: FilterRule, env: { schema: Schema; ctx: QueryContext }): boolean {
  const def = env.schema.get(rule.propertyId);
  if (def?.type === "unknown" || isStaleOptionRule(rule, def)) return true;
  const raw = getValue(row, rule.propertyId, env.schema);
  const op = rule.operator;
  if (op === "is_empty" || op === "is_not_empty") return matchEmpty(raw, op, def);
  // A rollup compares as the number, date or text it computed.
  const v = def?.type === "rollup" ? rollupPlain(raw) : raw;
  const match = MATCHERS.find(([prefix]) => op.startsWith(prefix))?.[1];
  return match ? match(v, rule, { def, ctx: env.ctx }) : true;
}

function matchesNode(row: QueryRow, node: FilterNodeParsed, env: { schema: Schema; ctx: QueryContext }): boolean {
  if (isUnsupported(node)) return true;
  if (node.type === "property") return matchesRule(row, node, env);
  const filters = node.filters.filter((c) => !isOrphanFilter(c, env.schema));
  if (filters.length === 0) return true;
  return node.operator === "and"
    ? filters.every((c) => matchesNode(row, c, env))
    : orChoices(filters, env.schema).some((c) => matchesNode(row, c, env));
}

/** Evaluate a tolerant filter tree against a row (`unsupported` nodes and unknown properties match). */
export function matchesFilter(
  row: QueryRow,
  f: FilterGroupParsed | undefined,
  opts: { schema: Schema; ctx: QueryContext },
): boolean {
  if (!f) return true;
  return matchesNode(row, f, opts);
}

function buildQuickRule(
  propertyId: PropertyId,
  operator: "enum_is" | "status_is_group",
  rawValue: string,
): FilterRule | undefined {
  if (operator === "status_is_group") {
    const group = StatusGroupId.safeParse(rawValue);
    if (!group.success) return undefined;
    return { type: "property", propertyId, operator: "status_is_group", value: { type: "status_group", groupId: group.data } };
  }
  const opt = OptionId.safeParse(rawValue);
  const value = opt.success
    ? { type: "option" as const, optionId: opt.data }
    : { type: "exact" as const, value: rawValue };
  return { type: "property", propertyId, operator: "enum_is", value };
}

/** Convert quick-filter chip selections into an AND-of-ORs filter group, skipping unsupported chips. */
export function quickFiltersToGroup(
  qfs: ViewConfigParsed["quickFilters"],
  state: QuickFilterState,
): FilterGroupParsed {
  const filters: FilterGroupParsed[] = [];
  for (const q of qfs) {
    if (isUnsupported(q)) continue;
    const values = state[q.id] ?? [];
    if (values.length === 0) continue;
    const rules = values
      .map((val) => buildQuickRule(q.propertyId, q.operator, val))
      .filter((r): r is FilterRule => r !== undefined);
    if (rules.length > 0) {
      filters.push({ type: "group", operator: "or", filters: rules });
    }
  }
  return { type: "group", operator: "and", filters };
}

type DefaultCtx = QueryContext & { schema: Schema };

function enumDefault(fv: NonNullable<FilterRule["value"]>, multi: boolean): unknown {
  const picked = fv.type === "option" ? fv.optionId : fv.type === "exact" ? String(fv.value) : undefined;
  return multi && picked !== undefined ? [picked] : picked;
}

function defaultForRule(c: FilterRule, ctx: QueryContext, multi: boolean): unknown {
  if (!c.value) return undefined;
  if (c.operator === "enum_is") return enumDefault(c.value, multi);
  if (c.operator === "status_is" && c.value.type === "option") {
    return c.value.optionId;
  }
  if (c.operator === "checkbox_is" && c.value.type === "exact") {
    return Boolean(c.value.value);
  }
  if ((c.operator === "date_is_on_or_after" || c.operator === "date_is") && c.value.type === "relative") {
    return { start: resolveRelative(c.value.value, ctx) };
  }
  return undefined;
}

/** The default a rule gives a new row; a deleted option or a computed property gives none. */
function liveDefault(c: FilterRule, ctx: DefaultCtx): unknown {
  const def = ctx.schema.get(c.propertyId);
  if (def === undefined || isComputedPropertyType(def.type) || isStaleOptionRule(c, def)) return undefined;
  return defaultForRule(c, ctx, def.type === "multi_select");
}

type Defaults = Record<PropertyId, unknown>;

/** Caps the OR-branch combinations tried for one filter. */
const MAX_CANDIDATES = 64;

/** The AND-level values only (the first value of a property wins); a one-child OR is the same as that child. */
function andDefaults(node: FilterNodeParsed, ctx: DefaultCtx): Defaults {
  if (isUnsupported(node)) return {};
  if (node.type === "property") {
    const val = liveDefault(node, ctx);
    return val === undefined ? {} : { [node.propertyId]: val };
  }
  if (node.operator === "or" && node.filters.length !== 1) return {};
  return node.filters.reduce<Defaults>((out, c) => ({ ...andDefaults(c, ctx), ...out }), {});
}

/** Possible default sets of one node, in preference order: one per combination of OR branches that yield a value. */
function defaultCandidates(node: FilterNodeParsed, ctx: DefaultCtx): Defaults[] {
  if (isUnsupported(node) || node.type === "property") return [andDefaults(node, ctx)];
  if (node.operator === "or") {
    const found = node.filters.flatMap((c) => defaultCandidates(c, ctx)).filter((d) => Object.keys(d).length > 0);
    return found.length > 0 ? found.slice(0, MAX_CANDIDATES) : [{}];
  }
  return node.filters.reduce<Defaults[]>(
    (out, c) => {
      const next = defaultCandidates(c, ctx);
      return out.flatMap((a) => next.map((b) => ({ ...b, ...a }))).slice(0, MAX_CANDIDATES);
    },
    [{}],
  );
}

/** `node` without the rules no default can fill, and without the groups that empties; undefined if nothing is left. */
function fillablePart(node: FilterNodeParsed, ctx: DefaultCtx): FilterNodeParsed | undefined {
  if (isUnsupported(node)) return node;
  if (node.type === "property") return liveDefault(node, ctx) === undefined ? undefined : node;
  const filters = node.filters.map((c) => fillablePart(c, ctx)).filter((c) => c !== undefined);
  return filters.length === 0 && node.filters.length > 0 ? undefined : { ...node, filters };
}

/** Values a new row gets besides the filter's: `under` the filter defaults (status defaults), `over` them (a group value). */
type NewRowBase = { under?: Record<string, unknown>; over?: Record<string, unknown> };

const DRAFT_ROW_ID = RowId.parse("00000000-0000-4000-8000-000000000000");

/**
 * Default property values for a new row created under `f`. OR branches are tried in order, and the first whose row
 * (`ctx.under`, then the defaults, then `ctx.over`) matches the fillable rules of `f` wins; if none matches, only
 * the AND-level values are returned. `under` and `over` are not part of the result.
 */
export function defaultsFromFilter(
  f: FilterGroupParsed | undefined,
  schema: Schema,
  ctx: QueryContext & NewRowBase,
): Record<PropertyId, unknown> {
  if (!f) return {};
  const env = { ...ctx, schema };
  const check = fillablePart(f, env);
  const matches = (props: Defaults): boolean => {
    const draft: QueryRow = { id: DRAFT_ROW_ID, createdTime: ctx.now.toISOString(), props: { ...ctx.under, ...props, ...ctx.over } };
    return check === undefined || matchesNode(draft, check, { schema, ctx });
  };
  return defaultCandidates(f, env).find(matches) ?? andDefaults(f, env);
}
