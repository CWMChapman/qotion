import {
  type FilterRule,
  type FilterValue,
  type PropertyDefParsed,
  type RowId,
  type UnsupportedNode,
  type UserId,
  isUnsupported,
} from "@tn/core/contracts";
import { findOption } from "../properties/index.ts";
import type { Schema } from "./types.ts";

const OP_TEXT: Readonly<Record<string, string>> = {
  date_is: "is",
  date_is_before: "is before",
  date_is_after: "is after",
  date_is_on_or_before: "is on or before",
  date_is_on_or_after: "is on or after",
  date_is_within: "is within",
  enum_is: "is",
  enum_is_not: "is not",
  status_is: "is",
  status_is_not: "is not",
  status_is_group: "is",
  checkbox_is: "is",
  checkbox_is_not: "is not",
  person_is: "is",
  person_is_not: "is not",
  relation_contains: "contains",
  relation_does_not_contain: "does not contain",
  is_empty: "is empty",
  is_not_empty: "is not empty",
};

const REL_DAY_TEXT: Readonly<Record<string, string>> = {
  today: "Today",
  tomorrow: "Tomorrow",
  yesterday: "Yesterday",
  one_week_ago: "One week ago",
  one_week_from_now: "One week from now",
  one_month_ago: "One month ago",
  one_month_from_now: "One month from now",
};

const REL_RANGE_TEXT: Readonly<Record<string, string>> = {
  this_week: "This week",
  past_week: "Past week",
  next_week: "Next week",
  this_month: "This month",
  past_month: "Past month",
  next_month: "Next month",
};

type People = ReadonlyMap<UserId, string> | undefined;
type Related = ReadonlyMap<RowId, string> | undefined;
type Names = { people: People; related: Related };
type ValueDescriber = (fv: FilterValue, def: PropertyDefParsed | undefined, names: Names) => string;

const VALUE_DESCRIBE: Readonly<Record<FilterValue["type"], ValueDescriber>> = {
  relative: (fv) => (fv.type === "relative" ? (REL_DAY_TEXT[fv.value] ?? fv.value) : ""),
  range: (fv) => (fv.type === "range" ? (REL_RANGE_TEXT[fv.value] ?? fv.value) : ""),
  option: (fv, def) => (fv.type === "option" ? (findOption(def, fv.optionId)?.name ?? fv.optionId) : ""),
  status_group: (fv, def) => {
    if (fv.type !== "status_group") return "";
    return def?.type === "status"
      ? (def.config.groups.find((g) => g.id === fv.groupId)?.name ?? fv.groupId)
      : fv.groupId;
  },
  exact: (fv) => (fv.type === "exact" ? String(fv.value) : ""),
  user: (fv, _def, { people }) => (fv.type === "user" ? (people?.get(fv.userId) ?? "Unknown user") : ""),
  row: (fv, _def, { related }) => (fv.type === "row" ? (related?.get(fv.rowId) ?? "a page") : ""),
  me: () => "Me",
};

function describeValue(fv: FilterValue | undefined, def: PropertyDefParsed | undefined, names: Names): string {
  if (!fv) return "";
  return VALUE_DESCRIBE[fv.type](fv, def, names);
}

/** Human-readable description of a filter rule or `"Unsupported filter"` for unknown nodes. */
export function describeFilter(
  node: FilterRule | UnsupportedNode,
  schema: Schema,
  ctx?: { people?: ReadonlyMap<UserId, string>; related?: ReadonlyMap<RowId, string> },
): string {
  if (isUnsupported(node)) return "Unsupported filter";
  const def = schema.get(node.propertyId);
  const propName = def?.name ?? node.propertyId;
  const op = OP_TEXT[node.operator] ?? node.operator.replace(/_/g, " ");
  const val = describeValue(node.value, def, { people: ctx?.people, related: ctx?.related });
  return `${propName} ${op} ${val}`.trim();
}
