import type { OptionId, Property, StatusGroupId, UpdateDatabaseSchemaInput } from "@tn/core/contracts";
import { AppError } from "../../errors.ts";
import { groupOptions, mapOptions } from "./property-config.ts";

// add_options, update_options and set_default on one property become one config write: options are kept by
// id, so renames, colors, groups and the default never touch row values.

type Input = UpdateDatabaseSchemaInput;
type AddItem = NonNullable<Input["add_options"]>[number];
type UpdateItem = NonNullable<Input["update_options"]>[number];
type DefaultItem = NonNullable<Input["set_default"]>[number];
type OptionUpdate = UpdateItem["options"][number];

type Option = { id: OptionId; name: string; color: string };
type Group = { id: StatusGroupId; name: string; optionIds: OptionId[] };

/** The option config of one property while the edits of a call are applied to it. */
export type OptionDraft = {
  prop: Property;
  options: Option[];
  /** Status only. */
  groups: Group[] | null;
  defaultOptionId: OptionId | undefined;
  labels: string[];
};

const refuse = (draft: OptionDraft, message: string): never => {
  throw new AppError("VALIDATION_FAILED", `${draft.prop.def.name}: ${message}`);
};

const key = (name: string): string => name.trim().toLowerCase();

export function startDraft(prop: Property): OptionDraft {
  const { def } = prop;
  if (def.type === "select" || def.type === "multi_select") {
    return { prop, options: [...def.config.options], groups: null, defaultOptionId: undefined, labels: [] };
  }
  if (def.type === "status") {
    const groups = def.config.groups.map((g) => ({ ...g, optionIds: [...g.optionIds] }));
    return { prop, options: [...def.config.options], groups, defaultOptionId: def.config.defaultOptionId, labels: [] };
  }
  throw new AppError("VALIDATION_FAILED", `${def.name}: only select, multi-select and status properties have options`);
}

function findOption(draft: OptionDraft, ref: string): Option {
  const byId = draft.options.find((o) => o.id === ref);
  if (byId !== undefined) return byId;
  const [found, ...more] = draft.options.filter((o) => key(o.name) === key(ref));
  if (found === undefined) {
    return refuse(draft, `no option "${ref}"; options are ${draft.options.map((o) => o.name).join(", ")}`);
  }
  if (more.length > 0) return refuse(draft, `more than one option is named "${ref}"; use its id`);
  return found;
}

/** Refuses a new name that matches an existing option, or another new one, ignoring case and outer spaces. */
function checkNewNames(draft: OptionDraft, names: readonly string[]): void {
  const taken = new Set(draft.options.map((o) => key(o.name)));
  for (const name of names) {
    if (taken.has(key(name))) refuse(draft, `an option named "${name}" already exists`);
    taken.add(key(name));
  }
}

export function addOptions(draft: OptionDraft, item: AddItem): void {
  if (draft.groups === null && item.options.some((o) => o.group !== undefined)) refuse(draft, "only status options have a group");
  checkNewNames(draft, item.options.map((o) => o.name));
  const added = mapOptions(item.options);
  draft.options.push(...added);
  if (draft.groups !== null) draft.groups = groupOptions(draft.groups, added.map((o, i) => ({ id: o.id, group: item.options[i]?.group })));
  draft.labels.push(`add_options:${draft.prop.def.name}`);
}

function moveToGroup(groups: Group[], id: OptionId, target: StatusGroupId): Group[] {
  return groups.map((g) => {
    const rest = g.optionIds.filter((o) => o !== id);
    return { ...g, optionIds: g.id === target ? [...rest, id] : rest };
  });
}

function updateOption(draft: OptionDraft, change: OptionUpdate): void {
  if (change.rename === undefined && change.color === undefined && change.group === undefined) {
    refuse(draft, `option "${change.name}" needs rename, color or group`);
  }
  const option = findOption(draft, change.name);
  if (change.group !== undefined) {
    if (draft.groups === null) return refuse(draft, "only status options have a group");
    draft.groups = moveToGroup(draft.groups, option.id, change.group);
  }
  const { rename } = change;
  if (rename !== undefined && draft.options.some((o) => o.id !== option.id && key(o.name) === key(rename))) {
    refuse(draft, `an option named "${rename}" already exists`);
  }
  draft.options = draft.options.map((o) =>
    o.id === option.id ? { ...o, ...(rename === undefined ? {} : { name: rename }), ...(change.color === undefined ? {} : { color: change.color }) } : o,
  );
}

export function updateOptions(draft: OptionDraft, item: UpdateItem): void {
  for (const change of item.options) updateOption(draft, change);
  draft.labels.push(`update_options:${draft.prop.def.name}`);
}

export function setDefault(draft: OptionDraft, item: DefaultItem): void {
  if (draft.groups === null) refuse(draft, "only status properties have a default option");
  const option = findOption(draft, item.option);
  draft.defaultOptionId = option.id;
  draft.labels.push(`set_default:${draft.prop.def.name}->${option.name}`);
}

/** The stored config the draft ends with; other config keys are kept. */
export function draftConfig(draft: OptionDraft): Record<string, unknown> {
  if (draft.groups === null) return { options: draft.options };
  const { def } = draft.prop;
  const base = def.type === "status" ? def.config : {};
  const defaultField = draft.defaultOptionId === undefined ? {} : { defaultOptionId: draft.defaultOptionId };
  return { ...base, options: draft.options, groups: draft.groups, ...defaultField };
}
