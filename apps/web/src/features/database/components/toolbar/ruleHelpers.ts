import {
  FILTER_LIMITS,
  type FilterGroupParsed,
  type FilterOperator,
  type FilterRule,
  type FilterValue,
  type PropertyDefParsed,
  type PropertyId,
  RelativeDay,
  RelativeRange,
  type RollupKind,
  measureFilter,
  rollupKind,
} from "@tn/core/contracts";
import { type FormulaAst, type Schema, liveViewConfig, parseFormula } from "@tn/core/domain";
import { type DbRef, databaseActions, databaseSelectors, databaseStore } from "../../store.ts";

const STRING_OPS: FilterOperator[] = ["string_is", "string_is_not", "string_contains", "string_does_not_contain", "string_starts_with", "string_ends_with"];
const NUMBER_OPS: FilterOperator[] = [
  "number_equals", "number_does_not_equal", "number_greater_than", "number_greater_than_or_equal_to", "number_less_than", "number_less_than_or_equal_to",
];
export const DATE_OPS: FilterOperator[] = ["date_is", "date_is_before", "date_is_after", "date_is_on_or_before", "date_is_on_or_after", "date_is_within"];
export const EMPTY_OPS: FilterOperator[] = ["is_empty", "is_not_empty"];
export const PERSON_OPS: FilterOperator[] = ["person_is", "person_is_not"];
export const RELATION_OPS: FilterOperator[] = ["relation_contains", "relation_does_not_contain"];

/** Conditions offered per property type (formula: the number set, see `operatorsFor`). Unlisted types are read-only in the tree. */
export const RULE_OPERATORS: Readonly<Partial<Record<PropertyDefParsed["type"], readonly FilterOperator[]>>> = {
  title: [...STRING_OPS, ...EMPTY_OPS],
  text: [...STRING_OPS, ...EMPTY_OPS],
  url: [...STRING_OPS, ...EMPTY_OPS],
  email: [...STRING_OPS, ...EMPTY_OPS],
  phone: [...STRING_OPS, ...EMPTY_OPS],
  number: [...NUMBER_OPS, ...EMPTY_OPS],
  select: ["enum_is", "enum_is_not", ...EMPTY_OPS],
  multi_select: ["enum_is", "enum_is_not", ...EMPTY_OPS],
  status: ["status_is", "status_is_not", "status_is_group", ...EMPTY_OPS],
  date: [...DATE_OPS, ...EMPTY_OPS],
  checkbox: ["checkbox_is", "checkbox_is_not"],
  files: EMPTY_OPS,
  // Created/edited values are never empty, so "is empty" is not offered.
  created_time: DATE_OPS,
  last_edited_time: DATE_OPS,
  created_by: PERSON_OPS,
  last_edited_by: PERSON_OPS,
  person: [...PERSON_OPS, ...EMPTY_OPS],
  relation: [...RELATION_OPS, ...EMPTY_OPS],
  formula: [...NUMBER_OPS, ...EMPTY_OPS],
  // The number set; `operatorsFor` follows the calculation.
  rollup: [...NUMBER_OPS, ...EMPTY_OPS],
};

const ROLLUP_OPERATORS: Readonly<Record<RollupKind, readonly FilterOperator[]>> = {
  number: [...NUMBER_OPS, ...EMPTY_OPS],
  date: [...DATE_OPS, ...EMPTY_OPS],
  list: ["string_contains", "string_does_not_contain", ...EMPTY_OPS],
};

type ResultKind = "number" | "text" | "checkbox";
const COMPARISONS: readonly string[] = ["==", "!=", ">", "<", ">=", "<="];

type Kinds = { schema: Schema; seen: ReadonlySet<string> };
type Bin = Extract<FormulaAst, { k: "bin" }>;

function binKind(node: Bin, env: Kinds): ResultKind {
  if (COMPARISONS.includes(node.op)) return "checkbox";
  return node.op === "+" && [node.a, node.b].some((n) => resultKind(n, env) === "text") ? "text" : "number";
}

function callKind(node: Extract<FormulaAst, { k: "call" }>, env: Kinds): ResultKind {
  if (node.fn === "empty") return "checkbox";
  const [, then, otherwise] = node.args;
  if (node.fn !== "if" || then === undefined) return "number";
  // An empty then-branch says nothing about the type: the else-branch does.
  const typed = then.k === "lit" && then.v === null ? (otherwise ?? then) : then;
  return resultKind(typed, env);
}

function propKind(id: PropertyId, env: Kinds): ResultKind {
  const def = env.schema.get(id);
  if (def === undefined || env.seen.has(id)) return "number";
  if (def.type === "formula") return formulaKind(def, env.schema, new Set([...env.seen, id]));
  if (def.type === "number") return "number";
  return def.type === "checkbox" ? "checkbox" : "text";
}

/** What a formula evaluates to, read from its expression: it decides which conditions make sense. */
function resultKind(node: FormulaAst, env: Kinds): ResultKind {
  switch (node.k) {
    case "lit":
      return typeof node.v === "string" ? "text" : "number";
    case "neg":
      return "number";
    case "bin":
      return binKind(node, env);
    case "call":
      return callKind(node, env);
    case "prop":
      return propKind(node.id, env);
  }
}

function formulaKind(def: Extract<PropertyDefParsed, { type: "formula" }>, schema: Schema, seen: ReadonlySet<string>): ResultKind {
  try {
    return resultKind(parseFormula(def.config.expression), { schema, seen });
  } catch {
    return "number";
  }
}

/** The conditions `def` takes; a formula's follow its result type (known only with the `schema`). */
export function operatorsFor(def: PropertyDefParsed, schema?: Schema): readonly FilterOperator[] | undefined {
  if (schema === undefined) return RULE_OPERATORS[def.type];
  if (def.type === "rollup") return ROLLUP_OPERATORS[rollupKind(def.config.function)];
  if (def.type !== "formula") return RULE_OPERATORS[def.type];
  const kind = formulaKind(def, schema, new Set([def.id]));
  return RULE_OPERATORS[kind];
}

export const OP_LABEL: Record<FilterOperator, string> = {
  is_empty: "is empty", is_not_empty: "is not empty", string_is: "is", string_is_not: "is not", string_contains: "contains",
  string_does_not_contain: "does not contain", string_starts_with: "starts with", string_ends_with: "ends with",
  number_equals: "=", number_does_not_equal: "≠", number_greater_than: ">", number_greater_than_or_equal_to: "≥", number_less_than: "<",
  number_less_than_or_equal_to: "≤", date_is: "is", date_is_before: "is before", date_is_after: "is after",
  date_is_on_or_before: "is on or before", date_is_on_or_after: "is on or after", date_is_within: "is within", enum_is: "is",
  enum_is_not: "is not", status_is: "is", status_is_not: "is not", status_is_group: "is in group", checkbox_is: "is", checkbox_is_not: "is not",
  person_is: "is", person_is_not: "is not", relation_contains: "contains", relation_does_not_contain: "does not contain",
};

/** A person property holds several people, so "is" reads as "contains". */
export function operatorLabel(def: PropertyDefParsed, op: FilterOperator): string {
  if (def.type !== "person" || !PERSON_OPS.includes(op)) return OP_LABEL[op];
  return op === "person_is" ? "contains" : "does not contain";
}

/** "one_week_ago" → "One week ago": the enum keys are stored values, these labels are display only. */
const words = (key: string): string => key.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
export const DAY_OPTIONS = RelativeDay.options.map((k): [string, string] => [k, words(k)]);
export const RANGE_OPTIONS = RelativeRange.options.map((k): [string, string] => [k, words(k)]);
export const CHECK_OPTIONS: Array<[string, string]> = [["true", "Checked"], ["false", "Unchecked"]];

export const EMPTY_ROOT: FilterGroupParsed = { type: "group", operator: "and", filters: [] };

export interface TreeCtx {
  dbRef: DbRef;
  schema: Schema;
  /** Properties a new or changed rule may use. */
  editable: PropertyDefParsed[];
  canAddRule: boolean;
}

/**
 * The value a condition starts with. Undefined means "filters nothing yet" (or takes no value); text starts empty,
 * which matches everything too, and the contract needs a value for checkbox and date range conditions here.
 */
function defaultValue(op: FilterOperator): FilterValue | undefined {
  if (op.startsWith("checkbox_")) return { type: "exact", value: true };
  if (op.startsWith("string_")) return { type: "exact", value: "" };
  if (op === "date_is_within") return { type: "range", value: "this_week" };
  return undefined;
}

type Kind = FilterValue["type"] | "string" | "number" | "boolean";

/** The kinds of value condition `op` takes: a stored value type, or the type of an exact value. */
function kindsOf(op: FilterOperator): readonly Kind[] {
  if (EMPTY_OPS.includes(op)) return [];
  if (op === "date_is_within") return ["range"];
  if (DATE_OPS.includes(op)) return ["relative", "string"];
  if (op === "status_is_group") return ["status_group"];
  if (op.startsWith("enum_") || op.startsWith("status_")) return ["option", "string"];
  if (op.startsWith("number_")) return ["number"];
  if (PERSON_OPS.includes(op)) return ["user", "me"];
  if (RELATION_OPS.includes(op)) return ["row"];
  return op.startsWith("checkbox_") ? ["boolean"] : ["string"];
}

function takes(op: FilterOperator, value: FilterValue): boolean {
  const kind = value.type === "exact" ? typeof value.value : value.type;
  return kindsOf(op).some((k) => k === kind);
}

/** `rule` with `value`, or with no value at all. */
export function withValue(rule: FilterRule, value: FilterValue | undefined): FilterRule {
  const { propertyId, operator } = rule;
  return { type: "property", propertyId, operator, ...(value === undefined ? {} : { value }) };
}

/** A new rule on `def` with the first condition it supports. */
export function freshRule(def: PropertyDefParsed, schema?: Schema): FilterRule {
  const ops = operatorsFor(def, schema) ?? [];
  // Text starts on "contains" (as in Notion), so typing part of a value finds it.
  const operator = def.type !== "formula" && ops.includes("string_contains") ? "string_contains" : (ops[0] ?? "is_empty");
  return withValue({ type: "property", propertyId: def.id, operator }, defaultValue(operator));
}

/** Switch a rule to another condition, keeping its value when the new condition takes the same kind. */
export function retarget(rule: FilterRule, op: FilterOperator): FilterRule {
  const kept = rule.value !== undefined && takes(op, rule.value) ? rule.value : defaultValue(op);
  return withValue({ ...rule, operator: op }, kept);
}

/** The rule the user just added, waiting for its row to mount and focus its value. */
let ruleToFocus: string | null = null;

export function requestRuleFocus(viewId: DbRef["viewId"], path: readonly number[]): void {
  ruleToFocus = `${viewId}:${path.join(".")}`;
}

/** Drop a request no row has taken. */
export function clearRuleFocus(): void {
  ruleToFocus = null;
}

/** True once for the row that was asked for. */
export function takeRuleFocus(viewId: DbRef["viewId"], path: readonly number[]): boolean {
  if (ruleToFocus !== `${viewId}:${path.join(".")}`) return false;
  ruleToFocus = null;
  return true;
}

/** Apply `fn` to the group at `path` (empty path = the root). Immutable. */
export function mapGroup(group: FilterGroupParsed, path: readonly number[], fn: (g: FilterGroupParsed) => FilterGroupParsed): FilterGroupParsed {
  const [i, ...rest] = path;
  if (i === undefined) return fn(group);
  return { ...group, filters: group.filters.map((child, j) => (j !== i || child.type !== "group" ? child : mapGroup(child, rest, fn))) };
}

/** Apply `fn` to the rule at `path` (a child of the root or deeper). Immutable. */
export function mapRule(group: FilterGroupParsed, path: readonly number[], fn: (n: FilterRule) => FilterRule): FilterGroupParsed {
  const [i, ...rest] = path;
  if (i === undefined) return group;
  return {
    ...group,
    filters: group.filters.map((child, j) => {
      if (j !== i) return child;
      if (child.type === "property") return rest.length === 0 ? fn(child) : child;
      return child.type === "group" ? mapRule(child, rest, fn) : child;
    }),
  };
}

/**
 * Save an edited filter tree on the view, omitting `filter` when the root is empty.
 * False when the view did not change, because the store refused the config.
 */
export function commitFilter(dbRef: DbRef, edit: (root: FilterGroupParsed) => FilterGroupParsed): boolean {
  const view = () => databaseSelectors.view(databaseStore.getState(), dbRef.viewId);
  const before = view();
  databaseActions.updateView(dbRef.viewId, (c) => {
    let next = edit(c.filter ?? EMPTY_ROOT);
    // The cap is on what is saved: when it is hit, rules on deleted properties (hidden) make room for shown ones.
    if (measureFilter(next).rules > FILTER_LIMITS.maxRules) {
      const schema = databaseSelectors.schema(databaseStore.getState(), dbRef.collectionId);
      next = liveViewConfig({ ...c, filter: next }, schema).filter ?? EMPTY_ROOT;
    }
    if (next.filters.length === 0 && next.wrapsRoot !== true) {
      const nextConfig = { ...c };
      delete nextConfig.filter;
      return nextConfig;
    }
    return { ...c, filter: next };
  });
  return view() !== before;
}
