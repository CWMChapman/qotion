import { z } from "zod";
import { OptionId, PropertyId, RowId, UserId, Uuid } from "../ids.ts";
import { StatusGroupId } from "./property-def.ts";

// Strict view filter schemas (writers). Tolerant reader: filter-tolerant.ts.

export const FilterOperator = z
  .enum([
    "is_empty", "is_not_empty",
    "string_is", "string_is_not", "string_contains", "string_does_not_contain", "string_starts_with", "string_ends_with",
    "number_equals", "number_does_not_equal", "number_greater_than", "number_greater_than_or_equal_to",
    "number_less_than", "number_less_than_or_equal_to",
    "date_is", "date_is_before", "date_is_after", "date_is_on_or_before", "date_is_on_or_after", "date_is_within",
    "enum_is", "enum_is_not", "status_is", "status_is_not", "status_is_group", "checkbox_is", "checkbox_is_not",
    "person_is", "person_is_not",
    "relation_contains", "relation_does_not_contain",
  ])
  .meta({ id: "FilterOperator" });
export type FilterOperator = z.infer<typeof FilterOperator>;

export const RelativeDay = z
  .enum(["today", "tomorrow", "yesterday", "one_week_ago", "one_week_from_now", "one_month_ago", "one_month_from_now"])
  .meta({ id: "RelativeDay" });
export type RelativeDay = z.infer<typeof RelativeDay>;

export const RelativeRange = z
  .enum(["this_week", "past_week", "next_week", "this_month", "past_month", "next_month"])
  .meta({ id: "RelativeRange" });
export type RelativeRange = z.infer<typeof RelativeRange>;

export const FilterValue = z
  .discriminatedUnion("type", [
    z.object({ type: z.literal("exact"), value: z.union([z.string().max(1000), z.number(), z.boolean()]) }),
    z.object({ type: z.literal("relative"), value: RelativeDay }),
    z.object({ type: z.literal("range"), value: RelativeRange }), // only with date_is_within
    z.object({ type: z.literal("option"), optionId: OptionId }),
    z.object({ type: z.literal("status_group"), groupId: StatusGroupId }),
    z.object({ type: z.literal("user"), userId: UserId }),
    z.object({ type: z.literal("me") }), // the viewer
    z.object({ type: z.literal("row"), rowId: RowId }), // a related page
  ])
  .meta({ id: "FilterValue" });
export type FilterValue = z.infer<typeof FilterValue>;

export const filterRuleShape = {
  type: z.literal("property"),
  propertyId: PropertyId,
  operator: FilterOperator,
  value: FilterValue.optional(),
};

type ValueKind = "none" | "string" | "number" | "boolean" | FilterValue["type"];

const STRING_OPS: FilterOperator[] = ["string_is", "string_is_not", "string_contains", "string_does_not_contain", "string_starts_with", "string_ends_with"];
const NUMBER_OPS: FilterOperator[] = ["number_equals", "number_does_not_equal", "number_greater_than", "number_greater_than_or_equal_to", "number_less_than", "number_less_than_or_equal_to"];
const DATE_OPS: FilterOperator[] = ["date_is", "date_is_before", "date_is_after", "date_is_on_or_before", "date_is_on_or_after"];

const OTHER_KINDS: Partial<Record<FilterOperator, readonly ValueKind[]>> = {
  date_is_within: ["range"],
  enum_is: ["option", "string", "none"],
  enum_is_not: ["option", "string", "none"],
  status_is: ["option", "string", "none"],
  status_is_not: ["option", "string", "none"],
  status_is_group: ["status_group", "none"],
  checkbox_is: ["boolean"],
  checkbox_is_not: ["boolean"],
  person_is: ["user", "me", "none"],
  person_is_not: ["user", "me", "none"],
  relation_contains: ["row", "none"],
  relation_does_not_contain: ["row", "none"],
};

// Operator → the value shapes it accepts (writers and the tolerant reader share it). enum/status accept a
// legacy exact name next to an option id because stored prototype filters use it.
// Number, date, option, status and person conditions may also have no value yet: such a rule filters nothing. Text rules
// say that with "", and date_is_within and checkbox rules always have a value.
function allowedKinds(op: FilterOperator): readonly ValueKind[] {
  if (STRING_OPS.includes(op)) return ["string"];
  if (NUMBER_OPS.includes(op)) return ["number", "none"];
  if (DATE_OPS.includes(op)) return ["relative", "string", "none"];
  return OTHER_KINDS[op] ?? ["none"];
}

function kindOf(value: FilterValue | undefined): ValueKind {
  if (value === undefined) return "none";
  if (value.type !== "exact") return value.type;
  return typeof value.value === "string" ? "string" : typeof value.value === "number" ? "number" : "boolean";
}

export function checkRuleValue(rule: { operator: FilterOperator; value?: FilterValue }, ctx: z.RefinementCtx): void {
  if (!allowedKinds(rule.operator).includes(kindOf(rule.value))) {
    ctx.addIssue({ code: "custom", path: ["value"], message: `value does not fit operator ${rule.operator}` });
  }
}

export const FilterRule = z.object(filterRuleShape).superRefine(checkRuleValue).meta({ id: "FilterRule" });
export type FilterRule = z.infer<typeof FilterRule>;

export const FilterGroupOperator = z.enum(["and", "or"]).meta({ id: "FilterGroupOperator" });
export type FilterGroupOperator = z.infer<typeof FilterGroupOperator>;

export const FILTER_LIMITS = { maxDepth: 4, maxRules: 50 } as const;

/** Any filter tree node: a group has `type: "group"` and `filters`; everything else counts as one rule. */
export type FilterTreeNode = { readonly type: string; readonly filters?: readonly FilterTreeNode[] };

/** Depth counts groups (root = 1); rules counts every non-group node, unsupported ones included. */
export function measureFilter(node: FilterTreeNode): { depth: number; rules: number } {
  if (node.type !== "group" || node.filters === undefined) return { depth: 0, rules: 1 };
  let depth = 0;
  let rules = 0;
  for (const child of node.filters) {
    const m = measureFilter(child);
    depth = Math.max(depth, m.depth);
    rules += m.rules;
  }
  return { depth: depth + 1, rules };
}

/** Root-only caps: depth ≤ 4, rules ≤ 50. */
export function checkFilterCaps(root: FilterTreeNode, ctx: z.RefinementCtx): void {
  const { depth, rules } = measureFilter(root);
  if (depth > FILTER_LIMITS.maxDepth) {
    ctx.addIssue({ code: "custom", message: `filter nesting ${depth} exceeds ${FILTER_LIMITS.maxDepth}` });
  }
  if (rules > FILTER_LIMITS.maxRules) {
    ctx.addIssue({ code: "custom", message: `filter has ${rules} rules, more than ${FILTER_LIMITS.maxRules}` });
  }
}

export type FilterGroup = { type: "group"; operator: FilterGroupOperator; filters: Array<FilterRule | FilterGroup> };

// Why unrolled and not z.lazy: the depth cap is then part of the schema, so 5,000 nested groups fail with a
// ZodError at level 5 instead of overflowing the stack, and the JSON Schema has no recursive/anonymous component.
function groupAtDepth(levels: number): z.ZodType<FilterGroup> {
  const children: z.ZodType<FilterRule | FilterGroup> =
    levels <= 1 ? FilterRule : z.union([FilterRule, groupAtDepth(levels - 1)]);
  return z.object({ type: z.literal("group"), operator: FilterGroupOperator, filters: z.array(children) });
}

export const FilterGroup = groupAtDepth(FILTER_LIMITS.maxDepth)
  .superRefine(checkFilterCaps)
  .meta({ id: "FilterGroup" });

export const QuickFilter = z
  .object({ id: Uuid, propertyId: PropertyId, operator: z.enum(["enum_is", "status_is_group"]) })
  .meta({ id: "QuickFilter" });
export type QuickFilter = z.infer<typeof QuickFilter>;
