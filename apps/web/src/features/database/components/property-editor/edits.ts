// Pure edits to a property definition's config, one per user action. Each returns the next config for
// `updateProperty`, or null when the action does not apply to the property's type. No I/O.
import { type OptionId, type PropertyType, type PropertyDef, type SelectOption, type StatusGroup, type StatusGroupId } from "@tn/core/contracts";
import { optionsOf } from "@tn/core/domain";

type Config = PropertyDef["config"];

export const TYPE_LABELS: Record<PropertyType, string> = {
  title: "Title", text: "Text", number: "Number", select: "Select", multi_select: "Multi-select", status: "Status", date: "Date", url: "URL", email: "Email", phone: "Phone", checkbox: "Checkbox", files: "Files & media", formula: "Formula",
  created_time: "Created time", last_edited_time: "Last edited time", created_by: "Created by", last_edited_by: "Last edited by", person: "Person", relation: "Relation", rollup: "Rollup",
};
/** The type menu's order (Notion's). */
const TYPE_MENU_ORDER: readonly PropertyType[] = [
  "text", "number", "select", "multi_select", "status", "date", "person", "url", "email", "phone", "checkbox", "files", "formula", "relation", "rollup",
  "created_time", "last_edited_time", "created_by", "last_edited_by",
];
/** Types a user can switch a property to or add. A title is never added or switched to. */
export const SETTABLE_TYPES = TYPE_MENU_ORDER;

const STATUS_GROUPS: ReadonlyArray<{ id: StatusGroupId; name: string }> = [
  { id: "to_do", name: "To-do" },
  { id: "in_progress", name: "In progress" },
  { id: "complete", name: "Complete" },
];

const noConfig = (): Config => ({});

const DEFAULT_CONFIGS: Readonly<Record<PropertyType, () => Config>> = {
  title: noConfig,
  text: noConfig,
  number: () => ({ format: "number" }),
  select: () => ({ options: [] }),
  multi_select: () => ({ options: [] }),
  status: () => ({ options: [], groups: STATUS_GROUPS.map((g) => ({ ...g, optionIds: [] })) }),
  date: noConfig,
  url: noConfig,
  email: noConfig,
  phone: noConfig,
  files: noConfig,
  checkbox: noConfig,
  formula: () => ({ formulaVersion: 1, expression: "0" }),
  created_time: noConfig,
  last_edited_time: noConfig,
  created_by: noConfig,
  last_edited_by: noConfig,
  person: noConfig,
  // Never used: the target database is picked first, and a type is never switched to relation.
  relation: noConfig,
  // Never used either: its relation, property and calculation are picked first.
  rollup: noConfig,
};

/** The config a property of `type` starts with. Options start empty; a status has its three fixed groups. */
export function defaultConfig(type: PropertyType): Config {
  return DEFAULT_CONFIGS[type]();
}

export type OptionsDef = Extract<PropertyDef, { type: "select" | "multi_select" | "status" }>;
const hasOptions = (def: PropertyDef): def is OptionsDef => def.type === "select" || def.type === "multi_select" || def.type === "status";

/** Replaces the option list. Status options stay in their groups, so the new list must keep every id. */
export function setOptions(def: PropertyDef, options: SelectOption[]): Config | null {
  if (!hasOptions(def)) return null;
  if (def.type !== "status") return { options };
  return { ...def.config, options };
}

/** Renames or recolours one option. */
export function editOption(def: PropertyDef, id: string, patch: Partial<Pick<SelectOption, "name" | "color">>): Config | null {
  return setOptions(def, optionsOf(def).map((o) => (o.id === id ? { ...o, ...patch } : o)));
}

/** Moves an option one place up or down; in a status it can step over a group edge into the next group. */
export function moveOption(def: PropertyDef, id: string, delta: -1 | 1): Config | null {
  if (def.type === "status") return stepStatusOption(def, id, delta);
  const list = optionsOf(def);
  const from = list.findIndex((o) => o.id === id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= list.length) return null;
  const next = [...list];
  const [moved] = next.splice(from, 1);
  if (moved === undefined) return null;
  next.splice(to, 0, moved);
  return setOptions(def, next);
}

type StatusDef = Extract<PropertyDef, { type: "status" }>;

/** One step within the status groups: up from a group's first option lands last in the group above. */
function stepStatusOption(def: StatusDef, id: string, delta: -1 | 1): Config | null {
  const at = def.config.groups.findIndex((g) => g.optionIds.some((x) => x === id));
  const group = def.config.groups[at];
  if (group === undefined) return null;
  const idx = group.optionIds.findIndex((x) => x === id);
  if (delta === -1) {
    if (idx > 0) return placeStatusOption(def, id, { group: group.id, index: idx - 1 });
    const above = def.config.groups[at - 1];
    return above === undefined ? null : placeStatusOption(def, id, { group: above.id, index: above.optionIds.length });
  }
  if (idx < group.optionIds.length - 1) return placeStatusOption(def, id, { group: group.id, index: idx + 1 });
  const below = def.config.groups[at + 1];
  return below === undefined ? null : placeStatusOption(def, id, { group: below.id, index: 0 });
}

/**
 * Where a drop lands in a status editor whose rows are, per group, a heading followed by its options.
 * `groups` must not contain the dragged option; `slot` counts the rows above the drop (headings included).
 * A slot right before a heading belongs to the end of the group above; one right after it, to the start.
 */
export function statusDropTarget(groups: readonly StatusGroup[], slot: number): { group: StatusGroupId; index: number } {
  const first: StatusGroupId = groups[0]?.id ?? "to_do";
  let target = { group: first, index: 0 };
  let row = 0;
  for (const g of groups) {
    if (row++ < slot) target = { group: g.id, index: 0 };
    for (let i = 0; i < g.optionIds.length; i++) if (row++ < slot) target = { group: g.id, index: i + 1 };
  }
  return target;
}

/** The status groups without one option. */
export function groupsWithout(def: StatusDef, optionId: string): StatusGroup[] {
  return def.config.groups.map((g) => ({ ...g, optionIds: g.optionIds.filter((x) => x !== optionId) }));
}

/** Puts a status option at `index` of a group (clamped), taking it out of wherever it was. */
export function placeStatusOption(def: PropertyDef, optionId: string, to: { group: StatusGroupId; index: number }): Config | null {
  if (def.type !== "status") return null;
  const moved = def.config.options.find((o) => o.id === optionId);
  if (moved === undefined) return null;
  const groups = groupsWithout(def, optionId).map((g) => {
    if (g.id !== to.group) return g;
    const at = Math.max(0, Math.min(to.index, g.optionIds.length));
    return { ...g, optionIds: [...g.optionIds.slice(0, at), moved.id, ...g.optionIds.slice(at)] };
  });
  return { ...def.config, groups };
}

/** Puts a status option into one of the three groups. */
export function moveToGroup(def: PropertyDef, optionId: OptionId, groupId: StatusGroupId): Config | null {
  if (def.type !== "status") return null;
  const groups = def.config.groups.map((g) => ({
    ...g,
    optionIds: g.id === groupId ? [...g.optionIds.filter((x) => x !== optionId), optionId] : g.optionIds.filter((x) => x !== optionId),
  }));
  return { ...def.config, groups };
}

export function setNumberFormat(def: PropertyDef, format: "number" | "number_with_commas" | "percent"): Config | null {
  return def.type === "number" ? { format } : null;
}

/** `base`, or `base 1`, `base 2`… when another property already has that name. */
export function uniqueName(base: string, defs: ReadonlyArray<{ name: string }>): string {
  const taken = new Set(defs.map((d) => d.name));
  let name = base;
  for (let n = 1; taken.has(name); n++) name = `${base} ${n}`;
  return name;
}
