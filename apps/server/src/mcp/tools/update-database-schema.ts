import {
  type CollectionId,
  type Property,
  type PropertyId,
  UpdateDatabaseSchemaInput,
  UpdateDatabaseSchemaOutput,
} from "@tn/core/contracts";
import type { z } from "zod";
import { AppError } from "../../errors.ts";
import type { ServiceCtx } from "../../db/ctx.ts";
import type { SchemaOp } from "../ports.ts";
import { defineToolDef, type ToolEnv } from "../tool.ts";
import { addOptions, draftConfig, type OptionDraft, setDefault, startDraft, updateOptions } from "./option-edits.ts";
import { toPropertyConfig } from "./property-config.ts";
import { toSchemaEntries } from "./schema-entries.ts";
import { type PropertyFinder, propertyFinder, refuseRemoveWithChanges } from "./schema-refs.ts";

type Input = z.infer<typeof UpdateDatabaseSchemaInput>;
type Output = z.infer<typeof UpdateDatabaseSchemaOutput>;
type Step = { op: SchemaOp; labels: string[] };

/** One config write per property for add_options, update_options and set_default, in that order. */
function optionSteps(find: PropertyFinder, input: Input): Step[] {
  const drafts = new Map<string, OptionDraft>();
  const draftFor = (ref: string): OptionDraft => {
    const prop = find(ref);
    const draft = drafts.get(prop.def.id) ?? startDraft(prop);
    drafts.set(prop.def.id, draft);
    return draft;
  };
  for (const item of input.add_options ?? []) addOptions(draftFor(item.property), item);
  for (const item of input.update_options ?? []) updateOptions(draftFor(item.property), item);
  for (const item of input.set_default ?? []) setDefault(draftFor(item.property), item);
  return [...drafts.values()].map((draft) => ({
    op: { op: "set_config", propertyId: draft.prop.def.id, version: draft.prop.version, config: draftConfig(draft) },
    labels: draft.labels,
  }));
}

function propertySteps(find: PropertyFinder, input: Input): Step[] {
  const steps: Step[] = [];
  for (const item of input.rename ?? []) {
    const prop = find(item.property);
    steps.push({
      op: { op: "rename", propertyId: prop.def.id, version: prop.version, name: item.name },
      labels: [`rename:${prop.def.name}->${item.name}`],
    });
  }
  for (const ref of input.remove ?? []) {
    const prop = find(ref);
    steps.push({ op: { op: "remove", propertyId: prop.def.id, version: prop.version }, labels: [`remove:${prop.def.name}`] });
  }
  return [...steps, ...optionSteps(find, input)];
}

/**
 * Order: add, rename, remove, option edits (add_options, update_options, set_default), set_formula (sees the new names), description.
 * Properties are named by id, current name or the name a rename of this call gives them; all steps are built (and so
 * validated) before the first one runs.
 */
function buildSteps(properties: readonly Property[], input: Input): Step[] {
  const find = propertyFinder(properties, input);
  refuseRemoveWithChanges(find, input);
  const added: Step[] = (input.add ?? []).map((spec) => ({
    op: { op: "add", name: spec.name, type: spec.type, config: toPropertyConfig(spec) },
    labels: [`add:${spec.name}`],
  }));
  const formulas: Step[] = (input.set_formula ?? []).map((item) => {
    const prop = find(item.property);
    return { op: { op: "set_formula", propertyId: prop.def.id, expression: item.expression }, labels: [`set_formula:${prop.def.name}`] };
  });
  const description: Step[] =
    input.description === undefined ? [] : [{ op: { op: "set_description", description: input.description }, labels: ["description"] }];
  return [...added, ...propertySteps(find, input), ...formulas, ...description];
}

function withAppliedDetails(err: AppError, applied: readonly string[]): AppError {
  const base =
    typeof err.details === "object" && err.details !== null && !Array.isArray(err.details)
      ? err.details
      : {};
  return new AppError(err.code, err.message, { ...base, applied: [...applied] });
}

type Target = { env: ToolEnv; ctx: ServiceCtx; collectionId: CollectionId };

/**
 * A step on a property an earlier step of this call already changed carries that property's current version
 * (a rename followed by its option edits); others keep the version read before the call, so an outside edit is
 * still refused as stale.
 */
async function withCurrentVersion(target: Target, op: SchemaOp, touched: ReadonlySet<PropertyId>): Promise<SchemaOp> {
  if (!("version" in op) || !touched.has(op.propertyId)) return op;
  const col = await target.env.services.collection(target.ctx, target.collectionId);
  const current = col.properties.find((p) => p.def.id === op.propertyId);
  if (current === undefined) throw new AppError("NOT_FOUND");
  return { ...op, version: current.version };
}

async function executeUpdateDatabaseSchema(env: ToolEnv, input: Input): Promise<Output> {
  const { ctx, located } = await env.resolve(input.database_id);
  if (located.kind !== "database") throw new AppError("NOT_FOUND");
  const col = await env.services.collection(ctx, located.collectionId);
  const steps = buildSteps(col.properties, input);
  const applied: string[] = [];
  const touched = new Set<PropertyId>();
  for (const step of steps) {
    try {
      const op = await withCurrentVersion({ env, ctx, collectionId: located.collectionId }, step.op, touched);
      await env.services.applySchemaOp(ctx, located.collectionId, op);
      if ("propertyId" in op) touched.add(op.propertyId);
      applied.push(...step.labels);
    } catch (err) {
      if (err instanceof AppError) throw withAppliedDetails(err, applied);
      throw err;
    }
  }
  const updated = await env.services.collection(ctx, located.collectionId);
  return { id: located.collectionId, schema: toSchemaEntries(updated.properties), applied };
}

export const updateDatabaseSchema = defineToolDef({
  name: "update_database_schema",
  input: UpdateDatabaseSchemaInput,
  output: UpdateDatabaseSchemaOutput,
  write: true,
  run: (env, input) => executeUpdateDatabaseSchema(env, input),
});
