import { z } from "zod";
import { PropertyId } from "../ids.ts";
import { DateValue } from "./date.ts";

// A `rollup` property summarises a property of the pages a relation links. Its values are computed per viewer on every
// read and are never stored; `RollupValue` is the wire shape only.

export const RollupFunction = z
  .enum([
    "show_original", "show_unique",
    "count_all", "count_values", "count_unique", "count_empty", "count_not_empty", "percent_empty", "percent_not_empty",
    "sum", "average", "median", "min", "max", "range",
    "earliest_date", "latest_date", "date_range",
    "checked", "unchecked", "percent_checked",
  ])
  .meta({ id: "RollupFunction" });
export type RollupFunction = z.infer<typeof RollupFunction>;

export const MAX_ROLLUP_ITEMS = 100;
export const ROLLUP_ITEM_MAX = 500;

export type RollupKind = "number" | "date" | "list";

/** What a function gives, whatever it reads. */
export function rollupKind(fn: RollupFunction): RollupKind {
  if (fn === "show_original" || fn === "show_unique") return "list";
  return fn === "earliest_date" || fn === "latest_date" ? "date" : "number";
}

const NumberKind = z.object({
  kind: z.literal("number"),
  value: z.number().nullable(),
  // "percent": `value` is a fraction (0.5 shows as 50%).
  format: z.enum(["number", "number_with_commas", "percent"]).optional(),
});
const DateKind = z.object({ kind: z.literal("date"), value: DateValue.nullable() });
const ListKind = z.object({ kind: z.literal("list"), items: z.array(z.string().max(ROLLUP_ITEM_MAX)).max(MAX_ROLLUP_ITEMS) });
// The linked database (or the relation or the property) is not there, or the viewer cannot read it.
const NoneKind = z.object({ kind: z.literal("none") });

export const RollupValue = z
  .discriminatedUnion("kind", [NumberKind, DateKind, ListKind, NoneKind])
  .meta({ id: "RollupValue", description: "A rollup's value for the caller; computed on read, never stored" });
export type RollupValue = z.infer<typeof RollupValue>;

/** Tolerant reader: anything unreadable shows as no value. */
export function parseRollupValue(raw: unknown): RollupValue {
  const parsed = RollupValue.safeParse(raw);
  return parsed.success ? parsed.data : { kind: "none" };
}

/** The rollup values of one row, by rollup property id. */
export const RowRollups = z.record(PropertyId, RollupValue.catch({ kind: "none" })).meta({ id: "RowRollups", description: "Rollup values by property id" });
export type RowRollups = z.infer<typeof RowRollups>;
