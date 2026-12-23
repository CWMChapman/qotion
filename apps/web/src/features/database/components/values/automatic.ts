import { isComputedPropertyType } from "@tn/core/contracts";

/** The tooltip of a created/edited value. A formula has none: its own editor explains it. */
export function automaticHint(type: string): string | undefined {
  if (type === "rollup") return "Calculated from a relation";
  return type !== "formula" && isComputedPropertyType(type) ? "Set automatically" : undefined;
}
