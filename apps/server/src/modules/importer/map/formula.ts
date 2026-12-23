import type { PropertyId } from "@tn/core/contracts";
import { FormulaError, formulaFromDisplay } from "@tn/core/domain";

export type FormulaMapping = { ok: true; expression: string } | { ok: false; detail: string };

/**
 * Notion display formula (`prop("Name")`) to the stored form (`prop("<PropertyId>")`).
 * `formulaFromDisplay` parses the result with the formula grammar; any FormulaError means the formula is unsupported.
 */
export function mapFormula(src: string, idOf: (name: string) => PropertyId | undefined): FormulaMapping {
  try {
    return { ok: true, expression: formulaFromDisplay(src, idOf) };
  } catch (err) {
    if (err instanceof FormulaError) return { ok: false, detail: err.message };
    throw err;
  }
}
