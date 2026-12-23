import { z } from "zod";
import { OptionId, PropertyId } from "../ids.ts";
import { OptionColor } from "./colors.ts";
import { RelationConfig } from "./relation.ts";
import { RollupFunction } from "./rollup.ts";

// Strict schemas (writers, REST inputs, OpenAPI). Tolerant reader: property-def-tolerant.ts.

const Name = z.string().min(1).max(100);

export const SelectOption = z
  .object({ id: OptionId, name: Name, color: OptionColor })
  .meta({ id: "SelectOption", description: "Select/status option; rows store its id" });
export type SelectOption = z.infer<typeof SelectOption>;

// Fixed forever (Notion model): exactly these three groups.
export const StatusGroupId = z.enum(["to_do", "in_progress", "complete"]).meta({ id: "StatusGroupId" });
export type StatusGroupId = z.infer<typeof StatusGroupId>;

export const StatusGroup = z
  .object({ id: StatusGroupId, name: Name, optionIds: z.array(OptionId).max(200) })
  .meta({ id: "StatusGroup", description: "One of the three fixed status groups and its option ids" });
export type StatusGroup = z.infer<typeof StatusGroup>;

export const PropertyType = z
  .enum(["title", "text", "number", "select", "multi_select", "status", "date", "url", "email", "phone", "checkbox", "files", "formula", "created_time", "last_edited_time", "created_by", "last_edited_by", "person", "relation", "rollup"])
  .meta({ id: "PropertyType" });
export type PropertyType = z.infer<typeof PropertyType>;

/** Types whose values are computed: never stored, never writable. */
export const COMPUTED_PROPERTY_TYPES = ["formula", "created_time", "last_edited_time", "created_by", "last_edited_by", "rollup"] as const satisfies readonly PropertyType[];
export type ComputedPropertyType = (typeof COMPUTED_PROPERTY_TYPES)[number];

export function isComputedPropertyType(type: unknown): type is ComputedPropertyType {
  return COMPUTED_PROPERTY_TYPES.some((computed) => computed === type);
}

export const NumberFormat = z.enum(["number", "number_with_commas", "percent"]).meta({ id: "NumberFormat" });
export type NumberFormat = z.infer<typeof NumberFormat>;

export const MAX_OPTIONS = 200;
export const MAX_FORMULA_LENGTH = 1_000;

/** Exactly three groups, each group id once. */
export function checkStatusGroups(groups: ReadonlyArray<{ id: StatusGroupId }>, ctx: z.RefinementCtx): void {
  const ids = new Set(groups.map((g) => g.id));
  if (groups.length !== StatusGroupId.options.length || ids.size !== groups.length) {
    ctx.addIssue({ code: "custom", message: "status needs exactly the groups to_do, in_progress, complete" });
  }
}

/** The types whose values name options of the property. */
export const OPTION_PROPERTY_TYPES: ReadonlySet<string> = new Set(["select", "multi_select", "status"]);

type OptionsConfig = { options: ReadonlyArray<{ id: string }>; groups?: ReadonlyArray<{ optionIds: readonly string[] }>; defaultOptionId?: string };

/** Writers only: option ids unique; status groups partition the options; the default option exists. */
export function checkOptionConfig(config: OptionsConfig, ctx: z.RefinementCtx): void {
  const ids = config.options.map((o) => o.id);
  const known = new Set(ids);
  if (known.size !== ids.length) ctx.addIssue({ code: "custom", path: ["options"], message: "option ids must be unique" });
  if (config.defaultOptionId !== undefined && !known.has(config.defaultOptionId)) {
    ctx.addIssue({ code: "custom", path: ["defaultOptionId"], message: "defaultOptionId must be one of the options" });
  }
  if (config.groups === undefined) return;
  const grouped = config.groups.flatMap((g) => g.optionIds);
  const partition = grouped.length === ids.length && new Set(grouped).size === grouped.length && grouped.every((id) => known.has(id));
  if (!partition) ctx.addIssue({ code: "custom", path: ["groups"], message: "each option must be in exactly one status group" });
}

const EmptyConfig = z.object({});
const NumberConfig = z.object({ format: NumberFormat.default("number") });
const SelectConfig = z.object({ options: z.array(SelectOption).max(MAX_OPTIONS) }).superRefine(checkOptionConfig);
const StatusConfig = z.object({
  options: z.array(SelectOption).max(MAX_OPTIONS),
  groups: z.array(StatusGroup).superRefine(checkStatusGroups),
  defaultOptionId: OptionId.optional(),
}).superRefine(checkOptionConfig);
// Formula references are `prop("<PropertyId>")`; the grammar is versioned by formulaVersion.
const FormulaConfig = z.object({ formulaVersion: z.literal(1), expression: z.string().max(MAX_FORMULA_LENGTH) });

// Ids, never names: renaming the relation or the target property touches nothing.
const RollupConfigSchema = z.object({
  rollupVersion: z.literal(1),
  relationPropertyId: PropertyId,
  targetPropertyId: PropertyId,
  function: RollupFunction,
  numberFormat: NumberFormat.optional(),
});

const base = { v: z.literal(1), id: PropertyId, name: Name };

export const PropertyDef = z
  .discriminatedUnion("type", [
    z.object({ ...base, type: z.literal("title"), config: EmptyConfig }),
    z.object({ ...base, type: z.literal("text"), config: EmptyConfig }),
    z.object({ ...base, type: z.literal("number"), config: NumberConfig }),
    z.object({ ...base, type: z.literal("select"), config: SelectConfig }),
    z.object({ ...base, type: z.literal("multi_select"), config: SelectConfig }),
    z.object({ ...base, type: z.literal("status"), config: StatusConfig }),
    z.object({ ...base, type: z.literal("date"), config: EmptyConfig }),
    z.object({ ...base, type: z.literal("url"), config: EmptyConfig }),
    z.object({ ...base, type: z.literal("email"), config: EmptyConfig }),
    z.object({ ...base, type: z.literal("phone"), config: EmptyConfig }),
    z.object({ ...base, type: z.literal("checkbox"), config: EmptyConfig }),
    z.object({ ...base, type: z.literal("files"), config: EmptyConfig }),
    z.object({ ...base, type: z.literal("formula"), config: FormulaConfig }),
    // Computed from row metadata, never stored.
    z.object({ ...base, type: z.literal("created_time"), config: EmptyConfig }),
    z.object({ ...base, type: z.literal("last_edited_time"), config: EmptyConfig }),
    z.object({ ...base, type: z.literal("created_by"), config: EmptyConfig }),
    z.object({ ...base, type: z.literal("last_edited_by"), config: EmptyConfig }),
    z.object({ ...base, type: z.literal("person"), config: EmptyConfig }),
    z.object({ ...base, type: z.literal("relation"), config: RelationConfig }),
    z.object({ ...base, type: z.literal("rollup"), config: RollupConfigSchema }),
  ])
  .meta({ id: "PropertyDefV1", description: "Database property definition (stored JSONB, v1)" });
export type PropertyDef = z.infer<typeof PropertyDef>;
