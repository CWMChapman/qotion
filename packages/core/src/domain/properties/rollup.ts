import { type DateValue, MAX_ROLLUP_ITEMS, type PropertyDefParsed, ROLLUP_ITEM_MAX, type RollupFunction, type RollupValue, parseDateValue } from "@tn/core/contracts";
import { dateValueDay } from "../dates/index.ts";
import { type ValueContext, isEmptyValue } from "./compare.ts";
import { formatValue } from "./format.ts";
import { filesOf } from "./files.ts";
import { findOption } from "./options.ts";
import { peopleOf, peopleText } from "./people.ts";

// Pure rollup arithmetic. `values` are the target property's values of the related pages the viewer can read, in
// relation order; computed targets (formula, created/edited) are already evaluated.

type Context = ValueContext & { zone?: string | undefined };
type TargetType = PropertyDefParsed["type"];

const ALWAYS: readonly RollupFunction[] = ["show_original", "show_unique", "count_all", "count_values", "count_unique", "count_empty", "count_not_empty", "percent_empty", "percent_not_empty"];
const MATH: readonly RollupFunction[] = ["sum", "average", "median", "min", "max", "range"];
const DATES: readonly RollupFunction[] = ["earliest_date", "latest_date", "date_range"];
const CHECKS: readonly RollupFunction[] = ["checked", "unchecked", "percent_checked"];

/** The functions a rollup may apply to a target of this type; none for a relation, a rollup or an unknown type. */
export function rollupFunctionsFor(type: TargetType): readonly RollupFunction[] {
  if (type === "relation" || type === "rollup" || type === "unknown") return [];
  if (type === "number" || type === "formula") return [...ALWAYS, ...MATH];
  if (type === "date" || type === "created_time" || type === "last_edited_time") return [...ALWAYS, ...DATES];
  return type === "checkbox" ? [...ALWAYS, ...CHECKS] : ALWAYS;
}

/** The single values inside a list value: each option, person or file counts on its own. */
function itemsOf(def: PropertyDefParsed, v: unknown): unknown[] {
  if (def.type === "multi_select") return Array.isArray(v) ? v.flatMap((id: unknown) => (typeof id === "string" && findOption(def, id) !== undefined ? [id] : [])) : [];
  if (def.type === "person") return peopleOf(v);
  if (def.type === "files") return filesOf(v);
  return isEmptyValue(def, v) ? [] : [v];
}

const asStart = (item: unknown): string => parseDateValue(item)?.start ?? "";

/** How one item of a type is listed; the other types show as they do in a cell. */
const ITEM_TEXT: Partial<Record<TargetType, (item: unknown, ctx: Context, def: PropertyDefParsed) => string>> = {
  multi_select: (item, _ctx, def) => (typeof item === "string" ? (findOption(def, item)?.name ?? "") : ""),
  person: (item, ctx) => peopleText([item], ctx),
  files: (item) => filesOf([item])[0]?.name ?? "",
  checkbox: (item) => (item === true ? "Yes" : "No"),
  date: asStart,
  created_time: asStart,
  last_edited_time: asStart,
};

function itemText(def: PropertyDefParsed, item: unknown, ctx: Context): string {
  return ITEM_TEXT[def.type]?.(item, ctx, def) ?? formatValue(def, item, { ...ctx, zone: ctx.zone ?? "UTC" });
}

const textsOf = (def: PropertyDefParsed, values: readonly unknown[], ctx: Context): string[] =>
  values.flatMap((v) => itemsOf(def, v)).map((item) => itemText(def, item, ctx).slice(0, ROLLUP_ITEM_MAX)).filter((text) => text !== "");

type Input = { def: PropertyDefParsed; values: readonly unknown[]; ctx: Context };

const number = (value: number | null): RollupValue => ({ kind: "number", value });
const share = (part: number, total: number): RollupValue => ({ kind: "number", value: total === 0 ? null : part / total, format: "percent" });
const emptyCount = ({ def, values }: Input): number => values.filter((v) => itemsOf(def, v).length === 0).length;
const checkedCount = ({ values }: Input): number => values.filter((v) => v === true).length;
const list = (items: readonly string[]): RollupValue => ({ kind: "list", items: items.slice(0, MAX_ROLLUP_ITEMS) });

function median(sorted: readonly number[]): number {
  const mid = Math.floor(sorted.length / 2);
  const upper = sorted[mid] ?? 0;
  return sorted.length % 2 === 1 ? upper : ((sorted[mid - 1] ?? 0) + upper) / 2;
}

type MathFunction = "sum" | "average" | "median" | "min" | "max" | "range";

const MATH_OF: Readonly<Record<MathFunction, (sorted: readonly number[]) => number | null>> = {
  sum: (n) => n.reduce((a, b) => a + b, 0),
  average: (n) => (n.length === 0 ? null : n.reduce((a, b) => a + b, 0) / n.length),
  median: (n) => (n.length === 0 ? null : median(n)),
  min: (n) => n[0] ?? null,
  max: (n) => n.at(-1) ?? null,
  range: (n) => (n.length === 0 ? null : (n.at(-1) ?? 0) - (n[0] ?? 0)),
};

/** A percent-formatted number property stores 50 for 50%; a percent rollup value is the fraction. */
function math(fn: MathFunction, { def, values }: Input): RollupValue {
  const sorted = values.filter((v): v is number => typeof v === "number" && Number.isFinite(v)).sort((a, b) => a - b);
  const result = MATH_OF[fn](sorted);
  const format = def.type === "number" ? def.config.format : "number";
  if (format === "number") return number(result);
  return { kind: "number", value: format === "percent" && result !== null ? result / 100 : result, format };
}

const instant = (text: string): number => Date.parse(text);

function datesOf({ values }: Input): DateValue[] {
  return values.flatMap((v) => parseDateValue(v) ?? []);
}

const justStart = (d: DateValue, start: string): DateValue => ({ start, ...(d.zone === undefined || !start.includes("T") ? {} : { zone: d.zone }) });

function earliest(input: Input): DateValue | null {
  const first = datesOf(input).sort((a, b) => instant(a.start) - instant(b.start))[0];
  return first === undefined ? null : justStart(first, first.start);
}

function latest(input: Input): DateValue | null {
  const end = (d: DateValue) => d.end ?? d.start;
  const last = datesOf(input).sort((a, b) => instant(end(a)) - instant(end(b))).at(-1);
  return last === undefined ? null : justStart(last, end(last));
}

/** Whole calendar days between the earliest and latest date, each read in its own zone (else the caller's). */
function dateRange(input: Input): RollupValue {
  const first = earliest(input);
  const last = latest(input);
  if (first === null || last === null) return number(null);
  const zone = input.ctx.zone ?? "UTC";
  return number(Math.round((instant(dateValueDay(last, zone)) - instant(dateValueDay(first, zone))) / 86_400_000));
}

const COMPUTE: Readonly<Record<RollupFunction, (input: Input) => RollupValue>> = {
  show_original: ({ def, values, ctx }) => list(textsOf(def, values, ctx)),
  show_unique: ({ def, values, ctx }) => list([...new Set(textsOf(def, values, ctx))]),
  count_all: ({ values }) => number(values.length),
  count_values: ({ def, values }) => number(values.reduce<number>((n, v) => n + itemsOf(def, v).length, 0)),
  count_unique: ({ def, values, ctx }) => number(new Set(textsOf(def, values, ctx)).size),
  count_empty: (i) => number(emptyCount(i)),
  count_not_empty: (i) => number(i.values.length - emptyCount(i)),
  percent_empty: (i) => share(emptyCount(i), i.values.length),
  percent_not_empty: (i) => share(i.values.length - emptyCount(i), i.values.length),
  sum: (i) => math("sum", i),
  average: (i) => math("average", i),
  median: (i) => math("median", i),
  min: (i) => math("min", i),
  max: (i) => math("max", i),
  range: (i) => math("range", i),
  earliest_date: (i) => ({ kind: "date", value: earliest(i) }),
  latest_date: (i) => ({ kind: "date", value: latest(i) }),
  date_range: dateRange,
  checked: (i) => number(checkedCount(i)),
  unchecked: (i) => number(i.values.length - checkedCount(i)),
  percent_checked: (i) => share(checkedCount(i), i.values.length),
};

export function computeRollup(fn: RollupFunction, def: PropertyDefParsed, { values, ctx = {} }: { values: readonly unknown[]; ctx?: Context }): RollupValue {
  return COMPUTE[fn]({ def, values, ctx });
}
