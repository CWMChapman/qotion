import type { PropertyId } from "@tn/core/contracts";
import { FormulaError, formulaFromDisplay, formulaToDisplay } from "@tn/core/domain";
import { AppError } from "../errors.ts";

// Agents read and write formulas in display form, `prop("Name")`; stored formulas hold `prop("<PropertyId>")`.

type Named = { id: PropertyId; name: string };

/** A formula property made without an expression: an empty text, so it shows blank. */
export const BLANK_FORMULA = '""';

const nameKey = (name: string): string => name.trim().toLowerCase();

/** Display → stored expression. Names match case-insensitively (names are unique per database). */
export function storedFormula(property: string, expression: string, defs: readonly Named[]): string {
  try {
    return formulaFromDisplay(expression, (name) => defs.find((d) => nameKey(d.name) === nameKey(name))?.id);
  } catch (err) {
    if (err instanceof FormulaError) {
      throw new AppError("VALIDATION_FAILED", `${property}: ${err.message}`, { reason: err.code, property });
    }
    throw err;
  }
}

/** Stored → display expression; an id with no property stays as it is. */
export function displayFormula(expression: string, defs: readonly Named[]): string {
  return formulaToDisplay(expression, (id) => defs.find((d) => d.id === id)?.name);
}
