import type { CreateDatabaseOutput, Property, PropertyDef } from "@tn/core/contracts";
import { displayFormula } from "../formulas.ts";

type Entry = CreateDatabaseOutput["schema"][number];

function toSchemaEntry(def: PropertyDef, defs: readonly PropertyDef[]): Entry {
  const base = { id: def.id, name: def.name, type: def.type };
  if (def.type === "select" || def.type === "multi_select") {
    return { ...base, options: def.config.options.map((o) => ({ id: o.id, name: o.name, color: o.color })) };
  }
  if (def.type === "status") {
    const { options, groups, defaultOptionId } = def.config;
    const groupOf = (id: string) => groups.find((g) => g.optionIds.some((o) => o === id))?.id;
    const defaultName = options.find((o) => o.id === defaultOptionId)?.name;
    return {
      ...base,
      options: options.map((o) => ({ id: o.id, name: o.name, color: o.color, group: groupOf(o.id) })),
      ...(defaultName === undefined ? {} : { default_option: defaultName }),
    };
  }
  if (def.type === "formula") return { ...base, formula: { expression: displayFormula(def.config.expression, defs) } };
  return base;
}

/** The schema as agents see it: option groups, the status default and formulas in display form. */
export function toSchemaEntries(properties: readonly Property[]): Entry[] {
  const defs = properties.map((p) => p.def);
  return defs.map((def) => toSchemaEntry(def, defs));
}
