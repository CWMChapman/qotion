import type { Property, PropertyId, UpdateDatabaseSchemaInput } from "@tn/core/contracts";
import { AppError } from "../../errors.ts";
import { resolveProperty } from "../refs.ts";

// Property references of one update_database_schema call, resolved against the schema read before any step runs.

type Input = UpdateDatabaseSchemaInput;

export type PropertyFinder = (ref: string) => Property;

function byCurrentName(properties: readonly Property[], ref: string): Property {
  const def = resolveProperty(
    properties.map((p) => p.def),
    ref,
  );
  const found = properties.find((p) => p.def.id === def.id);
  if (found === undefined) throw new AppError("NOT_FOUND");
  return found;
}

/** Finds a property by id or current name, else by the new name a `rename` of this call gives it. */
export function propertyFinder(properties: readonly Property[], input: Input): PropertyFinder {
  const renamed = new Map<string, string>();
  for (const item of input.rename ?? []) renamed.set(item.name.trim().toLowerCase(), item.property);
  return (ref) => {
    try {
      return byCurrentName(properties, ref);
    } catch (err) {
      const from = renamed.get(ref.trim().toLowerCase());
      if (from === undefined) throw err;
      return byCurrentName(properties, from);
    }
  };
}

function changedRefs(input: Input): string[] {
  return [
    ...(input.rename ?? []).map((i) => i.property),
    ...(input.add_options ?? []).map((i) => i.property),
    ...(input.update_options ?? []).map((i) => i.property),
    ...(input.set_default ?? []).map((i) => i.property),
    ...(input.set_formula ?? []).map((i) => i.property),
  ];
}

/** A removed property takes no other change in the same call; refused before anything is applied. */
export function refuseRemoveWithChanges(find: PropertyFinder, input: Input): void {
  const removed = new Set<PropertyId>();
  for (const ref of input.remove ?? []) {
    const prop = find(ref);
    if (removed.has(prop.def.id)) throw new AppError("VALIDATION_FAILED", `${prop.def.name}: removed twice`);
    removed.add(prop.def.id);
  }
  for (const ref of changedRefs(input)) {
    const prop = find(ref);
    if (removed.has(prop.def.id)) {
      throw new AppError("VALIDATION_FAILED", `${prop.def.name}: is removed in this call, so it cannot also be changed`);
    }
  }
}
