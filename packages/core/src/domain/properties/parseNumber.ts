import type { NumberFormat } from "@tn/core/contracts";

/** Commas only as thousands groups, so a decimal comma is never read as a bigger number. */
const NUMBER_INPUT = /^-?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?(e[+-]?\d+)?$/i;

export type ParsedNumber = { value: number; error?: never } | { value?: never; error: string };

/** The number a person typed, or why it cannot be stored. A percent column also accepts "50%" (stored as 50). */
export function parseNumberInput(text: string, format: NumberFormat): ParsedNumber {
  let digits = text.trim();
  if (format === "percent" && digits.endsWith("%")) digits = digits.slice(0, -1).trimEnd();
  const value = NUMBER_INPUT.test(digits) ? Number(digits.replace(/,/g, "")) : Number.NaN;
  if (!Number.isFinite(value)) return { error: "Not a number" };
  // "-0" is stored as 0.
  return { value: value === 0 ? 0 : value };
}
