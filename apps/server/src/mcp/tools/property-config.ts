import { CreateDatabaseInput, OptionId, type PropertyDef, type StatusGroupId } from "@tn/core/contracts";
import type { z } from "zod";
import { AppError } from "../../errors.ts";
import { newId } from "../../ids.ts";
import { BLANK_FORMULA } from "../formulas.ts";

// Agent property specs → stored property configs. Names stay names here: the service resolves
// rollup and formula references once the other properties exist.

type Spec = z.infer<typeof CreateDatabaseInput>["properties"][number];
type OptionInput = NonNullable<Spec["options"]>[number];
type StoredOption = { id: OptionId; name: string; color: string };

// Exhaustive: a new property type must say which config it starts with.
const SIMPLE_CONFIG: Record<Exclude<PropertyDef["type"], "select" | "multi_select" | "status" | "relation" | "rollup" | "formula">, Record<string, unknown>> = {
  number: { format: "number" },
  title: {},
  text: {},
  date: {},
  url: {},
  email: {},
  phone: {},
  checkbox: {},
  files: {},
  person: {},
  created_time: {},
  last_edited_time: {},
  created_by: {},
  last_edited_by: {},
};

const STATUS_GROUPS: readonly { id: StatusGroupId; name: string }[] = [
  { id: "to_do", name: "To-do" },
  { id: "in_progress", name: "In progress" },
  { id: "complete", name: "Complete" },
];

const DEFAULT_STATUS_OPTIONS: readonly OptionInput[] = [
  { name: "Not started", color: "gray", group: "to_do" },
  { name: "In progress", color: "blue", group: "in_progress" },
  { name: "Done", color: "green", group: "complete" },
];

const refuse = (property: string, message: string): never => {
  throw new AppError("VALIDATION_FAILED", `${property}: ${message}`);
};

export function mapOptions(optionsInput: readonly OptionInput[]): StoredOption[] {
  return optionsInput.map((o) => ({ id: OptionId.parse(newId()), name: o.name, color: o.color ?? "gray" }));
}

/** Status groups after adding `added` (in input order) to `groups`. */
export function groupOptions(
  groups: readonly { id: StatusGroupId; name: string; optionIds: readonly OptionId[] }[],
  added: readonly { id: OptionId; group?: StatusGroupId | undefined }[],
) {
  return groups.map((g) => ({
    ...g,
    optionIds: [...g.optionIds, ...added.filter((o) => (o.group ?? "to_do") === g.id).map((o) => o.id)],
  }));
}

function buildStatusConfig(spec: Spec): Record<string, unknown> {
  const input = spec.options !== undefined && spec.options.length > 0 ? spec.options : DEFAULT_STATUS_OPTIONS;
  const options = mapOptions(input);
  const groups = groupOptions(
    STATUS_GROUPS.map((g) => ({ ...g, optionIds: [] })),
    options.map((o, i) => ({ id: o.id, group: input[i]?.group })),
  );
  const wanted = spec.default_option?.trim().toLowerCase();
  const chosen = wanted === undefined ? undefined : options.find((o) => o.name.trim().toLowerCase() === wanted);
  if (wanted !== undefined && chosen === undefined) {
    refuse(spec.name, `default_option must name one of ${options.map((o) => o.name).join(", ")}`);
  }
  const defaultOptionId = chosen?.id ?? groups[0]?.optionIds[0] ?? options[0]?.id;
  return { options, groups, defaultOptionId };
}

function buildRelationConfig({ name, relation }: Spec): Record<string, unknown> {
  if (relation === undefined) {
    throw new AppError("VALIDATION_FAILED", `${name}: a relation needs relation.target_database_id`, { reason: "CONFIG_REQUIRED" });
  }
  // The server mints the real id of the other side.
  const pair = relation.two_way === true ? { propertyId: newId() } : null;
  return { targetCollectionId: relation.target_database_id, limit: relation.limit ?? "no_limit", pair };
}

function buildRollupConfig({ name, rollup }: Spec): Record<string, unknown> {
  if (rollup === undefined) {
    throw new AppError("VALIDATION_FAILED", `${name}: a rollup needs rollup.relation, rollup.property and rollup.function`, { reason: "CONFIG_REQUIRED" });
  }
  return { rollupVersion: 1, ...rollup };
}

const OPTION_TYPES: ReadonlySet<string> = new Set(["select", "multi_select", "status"]);

/** Which type each type-specific setting belongs to. */
const SETTING_OWNERS: readonly { set: (spec: Spec) => boolean; fits: (type: Spec["type"]) => boolean; message: string }[] = [
  { set: (s) => s.options !== undefined, fits: (t) => OPTION_TYPES.has(t), message: "only select, multi-select and status properties have options" },
  { set: (s) => s.options?.some((o) => o.group !== undefined) === true, fits: (t) => t === "status", message: "only status options have a group" },
  { set: (s) => s.default_option !== undefined, fits: (t) => t === "status", message: "only status properties take default_option" },
  { set: (s) => s.relation !== undefined, fits: (t) => t === "relation", message: "only relation properties take relation" },
  { set: (s) => s.rollup !== undefined, fits: (t) => t === "rollup", message: "only rollup properties take rollup" },
  { set: (s) => s.formula !== undefined, fits: (t) => t === "formula", message: "only formula properties take formula" },
];

/** Refuses settings that belong to another type. */
function assertSettingsFit(spec: Spec): void {
  const misfit = SETTING_OWNERS.find((o) => o.set(spec) && !o.fits(spec.type));
  if (misfit !== undefined) refuse(spec.name, misfit.message);
}

/** The formula expression stays in display form; the service stores it with property ids. */
export function toPropertyConfig(spec: Spec): Record<string, unknown> {
  assertSettingsFit(spec);
  if (spec.type === "select" || spec.type === "multi_select") {
    return { options: spec.options === undefined ? [] : mapOptions(spec.options) };
  }
  if (spec.type === "status") return buildStatusConfig(spec);
  if (spec.type === "relation") return buildRelationConfig(spec);
  if (spec.type === "rollup") return buildRollupConfig(spec);
  if (spec.type === "formula") return { formulaVersion: 1, expression: spec.formula?.expression ?? BLANK_FORMULA };
  return SIMPLE_CONFIG[spec.type];
}
