import type { OptionId, PropertyDefParsed, SelectOption, StatusGroup, StatusGroupId } from "@tn/core/contracts";

function statusOptionsInGroupOrder(def: Extract<PropertyDefParsed, { type: "status" }>): SelectOption[] {
  const byId = new Map(def.config.options.map((o) => [o.id, o]));
  const seen = new Set<OptionId>();
  const ordered: SelectOption[] = [];
  for (const id of def.config.groups.flatMap((g) => g.optionIds)) {
    const opt = byId.get(id);
    if (!opt || seen.has(id)) continue;
    seen.add(id);
    ordered.push(opt);
  }
  for (const opt of def.config.options) {
    if (!seen.has(opt.id)) ordered.push(opt);
  }
  return ordered;
}

/** All options of a select, multi-select or status property, in display order (group order for status). */
export function optionsOf(def: PropertyDefParsed | undefined): SelectOption[] {
  if (!def) return [];
  if (def.type === "select" || def.type === "multi_select") return def.config.options;
  if (def.type === "status") return statusOptionsInGroupOrder(def);
  return [];
}

export interface OptionGroup {
  /** The status group's id; null for select / multi-select and for options in no group. */
  id: StatusGroupId | null;
  /** Heading text; null where the list has no heading. */
  name: string | null;
  options: SelectOption[];
}

function statusGroups(def: Extract<PropertyDefParsed, { type: "status" }>, keepEmpty: boolean): OptionGroup[] {
  const byId = new Map(def.config.options.map((o) => [o.id, o]));
  const seen = new Set<OptionId>();
  const out: OptionGroup[] = [];
  for (const g of def.config.groups) {
    const options: SelectOption[] = [];
    for (const id of g.optionIds) {
      const opt = byId.get(id);
      if (!opt || seen.has(id)) continue;
      seen.add(id);
      options.push(opt);
    }
    if (options.length > 0 || keepEmpty) out.push({ id: g.id, name: g.name, options });
  }
  const rest = def.config.options.filter((o) => !seen.has(o.id));
  if (rest.length > 0) out.push({ id: null, name: null, options: rest });
  return out;
}

/**
 * The options of a property split under their headings, in display order: one entry per status group in group
 * order, then a trailing unheaded entry for options in no group. Empty groups are left out unless `keepEmpty`.
 * Select and multi-select give one unheaded entry. Other types give none.
 */
export function groupedOptions(def: PropertyDefParsed | undefined, opts?: { keepEmpty?: boolean }): OptionGroup[] {
  if (def?.type === "select" || def?.type === "multi_select") return [{ id: null, name: null, options: def.config.options }];
  if (def?.type === "status") return statusGroups(def, opts?.keepEmpty === true);
  return [];
}

/** Find the status group containing `optionId`, or `undefined` if not a status property or not found. */
export function statusGroupOf(
  def: PropertyDefParsed | undefined,
  optionId: OptionId | string | null | undefined,
): StatusGroup | undefined {
  if (!def || def.type !== "status" || !optionId) return undefined;
  return def.config.groups.find((g) => g.optionIds.some((id) => id === optionId));
}

/** Find an option by id on a select or status property. */
export function findOption(
  def: PropertyDefParsed | undefined,
  optionId: OptionId | string | null | undefined,
): SelectOption | undefined {
  if (!optionId) return undefined;
  return optionsOf(def).find((o) => o.id === optionId);
}

/** The picked options of a multi-select value, in the value's order; unknown ids drop out. */
export function pickedOptions(def: PropertyDefParsed | undefined, v: unknown): SelectOption[] {
  if (!Array.isArray(v)) return [];
  const byId = new Map<unknown, SelectOption>(optionsOf(def).map((o) => [o.id, o]));
  return v.flatMap((id: unknown) => byId.get(id) ?? []);
}

/** The value each status property with a default gives a new row, by property id. */
export function statusDefaults(defs: Iterable<PropertyDefParsed>): Record<string, OptionId> {
  const out: Record<string, OptionId> = {};
  for (const def of defs) {
    if (def.type === "status" && def.config.defaultOptionId !== undefined) out[def.id] = def.config.defaultOptionId;
  }
  return out;
}
