import type { DateValue, RollupValue } from "@tn/core/contracts";

// Reading a computed rollup value (filters, sorts, formulas, display).

export function isRollupValue(v: unknown): v is RollupValue {
  return typeof v === "object" && v !== null && "kind" in v && (v.kind === "number" || v.kind === "date" || v.kind === "list" || v.kind === "none");
}

const tidy = (n: number): number => Number(n.toPrecision(12));

/**
 * The plain value behind a rollup: a number (a percentage as 0..100, like number properties), a date, the list as
 * text, or null.
 */
export function rollupPlain(v: unknown): number | string | DateValue | null {
  if (!isRollupValue(v) || v.kind === "none") return null;
  if (v.kind === "list") return v.items.length === 0 ? null : v.items.join(", ");
  if (v.kind === "date") return v.value;
  if (v.value === null) return null;
  return tidy(v.format === "percent" ? v.value * 100 : v.value);
}
