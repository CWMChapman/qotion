import { z } from "zod";
import {
  FILTER_LIMITS,
  FilterGroupOperator,
  type FilterRule,
  QuickFilter,
  checkFilterCaps,
  checkRuleValue,
  filterRuleShape,
} from "./filter.ts";

// Tolerant filter reader: anything this version cannot interpret becomes { type: "unsupported", raw }.
// The query engine matches it (true), the UI shows a read-only chip, and serialize writes `raw` back.

export type UnsupportedNode = { type: "unsupported"; raw: unknown };
export type FilterGroupParsed = {
  type: "group";
  operator: FilterGroupOperator;
  filters: Array<FilterRule | FilterGroupParsed | UnsupportedNode>;
  /** Reader-only: this `and` group only wraps an unreadable root; serialize writes the raw root back. */
  wrapsRoot?: true;
};
export type FilterNodeParsed = FilterRule | FilterGroupParsed | UnsupportedNode;

const GroupShape = z.looseObject({ type: z.literal("group"), operator: FilterGroupOperator, filters: z.array(z.unknown()) });
const RuleLoose = z.looseObject(filterRuleShape).superRefine(checkRuleValue);
const QuickFilterLoose = z.looseObject(QuickFilter.shape);
const FilterCaps = z.custom<FilterGroupParsed>().superRefine(checkFilterCaps);

export function isUnsupported(node: object): node is UnsupportedNode {
  return "type" in node && node.type === "unsupported" && "raw" in node;
}

// Why no `input`: ZodError.message stringifies it, and a deep subtree would overflow the stack.
function tooDeep(): z.ZodError {
  return new z.ZodError([
    { code: "custom", path: ["filter"], message: `filter nesting exceeds ${FILTER_LIMITS.maxDepth}` },
  ]);
}

// Why the depth guard: stop recursing into absurdly nested stored JSON before the caps check runs.
function parseNode(raw: unknown, depth: number): FilterNodeParsed {
  const group = GroupShape.safeParse(raw);
  if (group.success) {
    if (depth > FILTER_LIMITS.maxDepth) throw tooDeep();
    return { ...group.data, filters: group.data.filters.map((f) => parseNode(f, depth + 1)) };
  }
  const rule = RuleLoose.safeParse(raw);
  if (rule.success) return rule.data;
  return { type: "unsupported", raw };
}

/**
 * Parses a stored root filter and applies the root caps (ZodError when exceeded). A root that is not an
 * and/or group is held as the only member of a `wrapsRoot` `and` group (the query engine matches it as
 * true); serialize unwraps it, so the stored root is written back unchanged.
 */
export function parseFilterRoot(raw: unknown): FilterGroupParsed {
  const node = parseNode(raw, 1);
  const root: FilterGroupParsed =
    node.type === "group" ? node : { type: "group", operator: "and", filters: [{ type: "unsupported", raw }], wrapsRoot: true };
  return FilterCaps.parse(root);
}

export function serializeFilterNode(node: FilterNodeParsed): unknown {
  if (isUnsupported(node)) return node.raw;
  if (node.type === "group" && node.wrapsRoot === true) {
    const [only] = node.filters;
    if (node.filters.length === 1 && only !== undefined && isUnsupported(only)) return only.raw;
  }
  if (node.type === "group") {
    const group: Record<string, unknown> = { ...node, filters: node.filters.map(serializeFilterNode) };
    delete group["wrapsRoot"];
    return group;
  }
  return node;
}

export function parseQuickFilter(raw: unknown): QuickFilter | UnsupportedNode {
  const result = QuickFilterLoose.safeParse(raw);
  return result.success ? result.data : { type: "unsupported", raw };
}
