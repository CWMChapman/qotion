// Pure helpers for select/multi-select/status option lists. The caller writes the returned config through the store.
import { type OptionColor, type PropertyDef, type SelectOption, type StatusGroupId } from "@tn/core/contracts";

/** Colours a new option cycles through (the neutral "default" is left for options the user sets by hand). */
export const NEW_OPTION_COLORS = ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"] satisfies OptionColor[];

/** The colour for the next option of a list that already has `count` options. */
export const nextOptionColor = (count: number): OptionColor => NEW_OPTION_COLORS[count % NEW_OPTION_COLORS.length] ?? "default";

/**
 * The config with `option` appended. A status option joins `groupId` (default "to do"); other types ignore it.
 * Returns null for property types that have no options.
 */
export function withOption(def: PropertyDef, option: SelectOption, groupId: StatusGroupId = "to_do"): PropertyDef["config"] | null {
  if (def.type === "select" || def.type === "multi_select") return { options: [...def.config.options, option] };
  if (def.type === "status") {
    const groups = def.config.groups.map((g) => (g.id === groupId ? { ...g, optionIds: [...g.optionIds, option.id] } : g));
    return { ...def.config, options: [...def.config.options, option], groups };
  }
  return null;
}
