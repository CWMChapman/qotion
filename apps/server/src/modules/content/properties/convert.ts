import { MAX_OPTIONS, OptionId, isComputedPropertyType, type PropertyDef, type PropertyDefParsed, type PropertyValue, type RowId, type SelectOption, type UserId } from "@tn/core/contracts";
import { coerceValue, coerceValueWith, optionsOf, richTextFromPlain, textFromValue } from "@tn/core/domain";

export type ConversionRow = {
  rowId: RowId;
  value: unknown;
};

export type ConvertedRow = {
  rowId: RowId;
  value: PropertyValue | null;
};

const MAX_OPTION_NAME = 100;

const textDefOf = ({ id, name }: PropertyDefParsed): PropertyDefParsed => ({ v: 1, id, name, type: "text", config: {} });

/** Member names, which turn a person value into text and back. */
type People = ReadonlyMap<UserId, string>;

/** The row value as the option name it would match or create: plain text, trimmed, cut to the name limit. */
function optionName(fromDef: PropertyDefParsed, value: unknown, people?: People): string {
  return textFromValue(coerceValueWith(fromDef, textDefOf(fromDef), { v: value, people })).trim().slice(0, MAX_OPTION_NAME).trim();
}

/** Text becomes one multi-select option per comma-separated part (Notion). */
function optionNames(fromDef: PropertyDefParsed, value: unknown, { to, people }: { to: PropertyDef["type"]; people?: People | undefined }): string[] {
  const name = optionName(fromDef, value, people);
  return to === "multi_select" ? name.split(",").map((part) => part.trim()) : [name];
}

const isOptionType = (def: PropertyDefParsed): boolean => def.type === "select" || def.type === "multi_select" || def.type === "status";

/**
 * Returns `toDef` with the options a type change to select or status needs, so converted values are kept:
 * the source's options (from select or status), else one option per distinct value, case-insensitively.
 * Options already on `toDef` come first. Values past the option limit get none (they convert to null).
 */
export function withDerivedOptions(
  rows: readonly ConversionRow[],
  { fromDef, toDef, people }: { fromDef: PropertyDefParsed; toDef: PropertyDef; people?: People | undefined },
  newId: () => string,
): PropertyDef {
  if ((toDef.type !== "select" && toDef.type !== "multi_select" && toDef.type !== "status") || isComputedPropertyType(fromDef.type)) return toDef;
  const taken = new Set(toDef.config.options.map((o) => o.name.toLowerCase()));
  const takenIds = new Set<string>(toDef.config.options.map((o) => o.id));
  const added: SelectOption[] = [];
  const add = (name: string, make: () => SelectOption) => {
    const key = name.toLowerCase();
    if (name === "" || taken.has(key) || toDef.config.options.length + added.length >= MAX_OPTIONS) return;
    taken.add(key);
    added.push(make());
  };
  if (isOptionType(fromDef)) {
    for (const o of optionsOf(fromDef)) if (!takenIds.has(o.id)) add(o.name, () => o);
  } else {
    for (const row of rows) {
      for (const name of optionNames(fromDef, row.value, { to: toDef.type, people })) {
        add(name, () => ({ id: OptionId.parse(newId()), name, color: "default" }));
      }
    }
  }
  const options = [...toDef.config.options, ...added];
  if (toDef.type !== "status") return { ...toDef, config: { options } };
  const addedIds = added.map((o) => o.id);
  const groups = toDef.config.groups.map((g) => (g.id === "to_do" ? { ...g, optionIds: [...g.optionIds, ...addedIds] } : g));
  return { ...toDef, config: { ...toDef.config, options, groups } };
}

export type AuthorType = "created_by" | "last_edited_by";

/** Created/Last edited by turned into Person: the one computed source whose values carry over. */
export function authorSource(from: PropertyDef["type"] | PropertyDefParsed["type"], to: PropertyDef["type"] | PropertyDefParsed["type"]): AuthorType | undefined {
  return to === "person" && (from === "created_by" || from === "last_edited_by") ? from : undefined;
}

/**
 * Converts stored row values from `fromDef` to `toDef` using `coerceValue`.
 * Computed source or target properties produce `null` (stored values are dropped), except `authorSource`,
 * whose rows carry the author's id as their value.
 */
export function convertValues(
  rows: readonly ConversionRow[],
  fromDef: PropertyDefParsed,
  toDef: PropertyDefParsed,
): ConvertedRow[] {
  return convertValuesWith(rows, { fromDef, toDef });
}

/** `convertValues` with member names, which person values need. */
export function convertValuesWith(
  rows: readonly ConversionRow[],
  { fromDef, toDef, people }: { fromDef: PropertyDefParsed; toDef: PropertyDefParsed; people?: People | undefined },
): ConvertedRow[] {
  const lost = isComputedPropertyType(fromDef.type) && authorSource(fromDef.type, toDef.type) === undefined;
  const drop = lost || isComputedPropertyType(toDef.type);
  const convert = (value: unknown): PropertyValue | null => {
    if (!isOptionType(toDef)) return coerceValueWith(fromDef, toDef, { v: value, people });
    // Match on the same cut-down name `withDerivedOptions` creates, so long values keep their option.
    // Option sources keep their own value shape: a multi-select converts pick by pick.
    if (isOptionType(fromDef)) return coerceValue(fromDef, toDef, value);
    return coerceValue(textDefOf(fromDef), toDef, richTextFromPlain(optionName(fromDef, value, people)));
  };
  return rows.map((row) => ({ rowId: row.rowId, value: drop ? null : convert(row.value) }));
}
