// The table footer's "Calculate" values, from the rows the view shows. Pure.
import { type PropertyDefParsed, type ViewCalculation, parseDateValue, rollupKind } from "@tn/core/contracts";
import { formatValue, isEmptyValue, rollupPlain } from "@tn/core/domain";

export const CALC_LABELS: Record<ViewCalculation, string> = {
  count_all: "Count all", count_values: "Count values", count_unique: "Count unique", count_empty: "Count empty",
  count_not_empty: "Count not empty", percent_empty: "Percent empty", percent_not_empty: "Percent not empty",
  sum: "Sum", average: "Average", median: "Median", min: "Min", max: "Max", range: "Range",
  earliest: "Earliest date", latest: "Latest date", checked: "Checked", unchecked: "Unchecked", percent_checked: "Percent checked",
};

const COMMON: readonly ViewCalculation[] = ["count_all", "count_values", "count_unique", "count_empty", "count_not_empty", "percent_empty", "percent_not_empty"];

export function calculationsFor(def: PropertyDefParsed): readonly ViewCalculation[] {
  if (def.type === "checkbox") return ["count_all", "checked", "unchecked", "percent_checked"];
  if (def.type === "number") return [...COMMON, "sum", "average", "median", "min", "max", "range"];
  if (def.type === "date" || def.type === "created_time" || def.type === "last_edited_time") return [...COMMON, "earliest", "latest"];
  if (def.type === "rollup") {
    const kind = rollupKind(def.config.function);
    if (kind === "number") return [...COMMON, "sum", "average", "median", "min", "max", "range"];
    return kind === "date" ? [...COMMON, "earliest", "latest"] : COMMON;
  }
  return COMMON;
}

const percent = (part: number, total: number): string => `${total === 0 ? 0 : Math.round((part / total) * 100)}%`;
const round = (n: number): string => String(Math.round(n * 100) / 100);

function median(sorted: readonly number[]): number {
  const mid = Math.floor(sorted.length / 2);
  const upper = sorted[mid] ?? 0;
  return sorted.length % 2 === 1 ? upper : ((sorted[mid - 1] ?? 0) + upper) / 2;
}

function numeric(kind: ViewCalculation, values: readonly unknown[]): string {
  const nums = values.filter((v): v is number => typeof v === "number" && Number.isFinite(v)).sort((a, b) => a - b);
  const first = nums[0];
  const last = nums.at(-1);
  if (first === undefined || last === undefined) return "";
  const sum = nums.reduce((total, n) => total + n, 0);
  const by: Partial<Record<ViewCalculation, number>> = { sum, average: sum / nums.length, median: median(nums), min: first, max: last, range: last - first };
  return round(by[kind] ?? 0);
}

interface Column {
  def: PropertyDefParsed;
  zone: string;
  total: number;
  filled: readonly unknown[];
  checked: number;
}

/** A multi-select counts its picks, and a person column its people, one by one. */
const picks = ({ def, filled }: Column): unknown[] => filled.flatMap((v) => ((def.type === "multi_select" || def.type === "person") && Array.isArray(v) ? Array.from<unknown>(v) : [v]));

function dateEdge({ def, filled, zone }: Column, edge: 0 | -1): string {
  const picked = filled.flatMap((v) => parseDateValue(def.type === "rollup" ? rollupPlain(v) : v) ?? []).sort((a, b) => a.start.localeCompare(b.start)).at(edge);
  return picked === undefined ? "" : formatValue(def, def.type === "rollup" ? { kind: "date", value: picked } : picked, { zone });
}

const BY_KIND: Partial<Record<ViewCalculation, (c: Column) => string>> = {
  count_all: (c) => String(c.total),
  count_values: (c) => String(picks(c).length),
  count_unique: (c) => String(new Set(picks(c).map((v) => JSON.stringify(v))).size),
  count_empty: (c) => String(c.total - c.filled.length),
  count_not_empty: (c) => String(c.filled.length),
  percent_empty: (c) => percent(c.total - c.filled.length, c.total),
  percent_not_empty: (c) => percent(c.filled.length, c.total),
  checked: (c) => String(c.checked),
  unchecked: (c) => String(c.total - c.checked),
  percent_checked: (c) => percent(c.checked, c.total),
  earliest: (c) => dateEdge(c, 0),
  latest: (c) => dateEdge(c, -1),
};

/** The footer text of one column; `values` has one entry per row of the view. */
export function calculate(kind: ViewCalculation, def: PropertyDefParsed, { values, zone }: { values: readonly unknown[]; zone: string }): string {
  const filled = values.filter((v) => !isEmptyValue(def, v));
  const column = { def, zone, total: values.length, filled, checked: values.filter((v) => v === true).length };
  return BY_KIND[kind]?.(column) ?? numeric(kind, def.type === "rollup" ? filled.map(rollupPlain) : filled);
}
