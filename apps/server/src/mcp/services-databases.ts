import {
  PageId,
  PropertyId,
  type CollectionBundle,
  type CollectionId,
  type PropertyType,
  type ViewConfig,
  type ViewId,
  type ViewType,
} from "@tn/core/contracts";
import { z } from "zod";
import type { ServiceCtx } from "../db/ctx.ts";
import { AppError } from "../errors.ts";
import { createShownProperty } from "../modules/content/index.ts";
import { BLANK_FORMULA, storedFormula } from "./formulas.ts";
import type { PageLook, Parent, SchemaOp } from "./ports.ts";
import { resolveProperty } from "./refs.ts";
import type { McpServiceDeps } from "./service-deps.ts";
import { patchPageLook } from "./services-look.ts";

const ConfigRecord = z.record(z.string(), z.unknown());
const VIEW_IDENTITY_KEYS = new Set(["v", "id", "name", "type"]);

const nextWriteCtx = (ctx: ServiceCtx, newId: () => string): ServiceCtx => ({ ...ctx, clientMutationId: newId() });

function parseConfigRecord(raw: unknown): Record<string, unknown> {
  const parsed = ConfigRecord.safeParse(raw);
  if (!parsed.success) throw new AppError("VALIDATION_FAILED", "Property config must be an object");
  return parsed.data;
}

/** Reads a collection bundle and projects its properties and views for MCP consumers. */
export async function readCollection(deps: McpServiceDeps, ctx: ServiceCtx, id: CollectionId) {
  const bundle = await deps.collections.get(ctx, { collectionId: id });
  return {
    id: bundle.collection.id,
    pageId: PageId.parse(bundle.collection.id),
    title: bundle.collection.title,
    description: bundle.collection.description,
    properties: bundle.properties,
    views: bundle.views.map((v) => ({
      id: v.config.id,
      name: v.config.name,
      type: v.config.type,
      version: v.version,
      config: v.config,
    })),
  };
}

const RollupNames = z.object({ rollupVersion: z.literal(1), relation: z.string(), property: z.string(), function: z.string() });

/** The agent names the relation and the property; the stored config holds their ids. */
async function rollupConfig(deps: McpServiceDeps, ctx: ServiceCtx, { collectionId, config }: { collectionId: CollectionId; config: unknown }): Promise<Record<string, unknown>> {
  const { rollupVersion, relation, property, function: fn } = RollupNames.parse(config);
  const own = await deps.collections.get(ctx, { collectionId });
  const link = resolveProperty(own.properties.map((p) => p.def), relation);
  if (link.type !== "relation") throw new AppError("VALIDATION_FAILED", `${link.name} is not a relation`, { reason: "ROLLUP_RELATION" });
  const target = await deps.collections.get(ctx, { collectionId: link.config.targetCollectionId });
  const read = resolveProperty(target.properties.map((p) => p.def), property);
  return { rollupVersion, relationPropertyId: link.id, targetPropertyId: read.id, function: fn };
}

const FormulaDisplay = z.object({ formulaVersion: z.literal(1), expression: z.string() });

/** The agent's display formula, stored with property ids resolved against the database as it is now. */
async function formulaConfig(deps: McpServiceDeps, ctx: ServiceCtx, input: { collectionId: CollectionId; name: string; config: unknown }): Promise<Record<string, unknown>> {
  const { formulaVersion, expression } = FormulaDisplay.parse(input.config);
  const own = await deps.collections.get(ctx, { collectionId: input.collectionId });
  return { formulaVersion, expression: storedFormula(input.name, expression, own.properties.map((p) => p.def)) };
}

async function addProperty(deps: McpServiceDeps, ctx: ServiceCtx, input: { collectionId: CollectionId; name: string; type: PropertyType; config: unknown }): Promise<void> {
  const { collectionId, name, type } = input;
  const nextCtx = () => nextWriteCtx(ctx, deps.newId);
  const config =
    type === "rollup" ? await rollupConfig(deps, ctx, input)
    : type === "formula" ? await formulaConfig(deps, ctx, input)
    : parseConfigRecord(input.config);
  await createShownProperty(deps, { ctx: nextCtx(), nextCtx }, { collectionId, name, type, config });
}

async function setDescription(deps: McpServiceDeps, ctx: ServiceCtx, input: { collectionId: CollectionId; description: string }): Promise<void> {
  if (deps.collections.patch === undefined) throw new AppError("INTERNAL", "Database descriptions are not available");
  await deps.collections.patch(nextWriteCtx(ctx, deps.newId), input);
}

/** Replaces an existing formula's expression (display form) at the property's current version. */
async function setFormula(deps: McpServiceDeps, ctx: ServiceCtx, input: { bundle: CollectionBundle; propertyId: PropertyId; expression: string }): Promise<void> {
  const existing = input.bundle.properties.find((p) => p.def.id === input.propertyId);
  if (existing === undefined) throw new AppError("NOT_FOUND");
  const { def } = existing;
  if (def.type !== "formula") throw new AppError("VALIDATION_FAILED", `${def.name}: only formula properties take set_formula`);
  const expression = storedFormula(def.name, input.expression, input.bundle.properties.map((p) => p.def));
  await deps.properties.update(nextWriteCtx(ctx, deps.newId), {
    propertyId: def.id,
    ifMatch: existing.version,
    name: def.name,
    type: def.type,
    config: { ...def.config, expression },
  });
}

/** Applies a single schema operation (add, remove, rename, or set_config) to a collection. */
export async function applyDatabaseSchemaOp(
  deps: McpServiceDeps,
  ctx: ServiceCtx,
  input: { collectionId: CollectionId; op: SchemaOp },
): Promise<void> {
  const { collectionId, op } = input;
  if (op.op === "add") return addProperty(deps, ctx, { collectionId, name: op.name, type: op.type, config: op.config });
  if (op.op === "set_description") return setDescription(deps, ctx, { collectionId, description: op.description });
  const bundle = await deps.collections.get(ctx, { collectionId });
  if (op.op === "set_formula") return setFormula(deps, ctx, { bundle, propertyId: op.propertyId, expression: op.expression });
  const existing = bundle.properties.find((p) => p.def.id === op.propertyId);
  if (existing === undefined) throw new AppError("NOT_FOUND");
  if (op.op === "remove") {
    if (existing.version !== op.version) throw new AppError("STALE_VERSION");
    await deps.properties.remove(nextWriteCtx(ctx, deps.newId), { propertyId: op.propertyId });
    return;
  }
  const name = op.op === "rename" ? op.name : existing.def.name;
  const config = op.op === "set_config" ? parseConfigRecord(op.config) : existing.def.config;
  await deps.properties.update(nextWriteCtx(ctx, deps.newId), {
    propertyId: op.propertyId,
    ifMatch: op.version,
    name,
    type: existing.def.type,
    config,
  });
}

const nameKey = (name: string): string => name.trim().toLowerCase();

type NewProperty = { name: string; type: PropertyType; config: unknown };

/** The title's name: the one title entry, else "Name". */
function titleName(properties: readonly NewProperty[]): string {
  const titles = properties.filter((p) => p.type === "title");
  if (titles.length > 1) throw new AppError("VALIDATION_FAILED", "A database has one title property");
  return titles[0]?.name ?? "Name";
}

/** Rejects names the property service would refuse, before the database exists. */
function assertNamesUnique(properties: readonly NewProperty[]): void {
  const taken = new Set([nameKey(titleName(properties))]);
  for (const prop of properties) {
    if (prop.type === "title") continue;
    if (taken.has(nameKey(prop.name))) {
      throw new AppError("VALIDATION_FAILED", "A property with this name already exists", { reason: "DUPLICATE_NAME" });
    }
    taken.add(nameKey(prop.name));
  }
}

/** Formula expressions in display form, by property name. */
function formulaExpressions(properties: readonly NewProperty[]): { name: string; expression: string }[] {
  return properties.flatMap((p) => (p.type === "formula" ? [{ name: p.name, expression: FormulaDisplay.parse(p.config).expression }] : []));
}

/** Parses every formula against the names the database will have, so a bad one fails before anything is created. */
function assertFormulasParse(deps: McpServiceDeps, properties: readonly NewProperty[]): void {
  const names = [titleName(properties), ...properties.filter((p) => p.type !== "title").map((p) => p.name)];
  const defs = names.map((name) => ({ id: PropertyId.parse(deps.newId()), name }));
  for (const f of formulaExpressions(properties)) storedFormula(f.name, f.expression, defs);
}

async function renameTitle(deps: McpServiceDeps, ctx: ServiceCtx, input: { bundle: CollectionBundle; name: string }): Promise<void> {
  const title = input.bundle.properties.find((p) => p.def.type === "title");
  if (title === undefined || title.def.name === input.name) return;
  const { def } = title;
  await deps.properties.update(nextWriteCtx(ctx, deps.newId), { propertyId: def.id, ifMatch: title.version, name: input.name, type: def.type, config: def.config });
}

/** Formulas are added blank, then given their expressions once every property they may name exists. */
async function addAllProperties(deps: McpServiceDeps, ctx: ServiceCtx, input: { collectionId: CollectionId; properties: readonly NewProperty[] }): Promise<void> {
  const { collectionId } = input;
  for (const prop of input.properties) {
    if (prop.type === "title") continue;
    const config = prop.type === "formula" ? { formulaVersion: 1, expression: BLANK_FORMULA } : prop.config;
    await addProperty(deps, ctx, { collectionId, name: prop.name, type: prop.type, config });
  }
  const formulas = formulaExpressions(input.properties).filter((f) => f.expression !== BLANK_FORMULA);
  if (formulas.length === 0) return;
  const bundle = await deps.collections.get(ctx, { collectionId });
  for (const f of formulas) {
    const prop = bundle.properties.find((p) => p.def.type === "formula" && nameKey(p.def.name) === nameKey(f.name));
    if (prop !== undefined) await setFormula(deps, ctx, { bundle, propertyId: prop.def.id, expression: f.expression });
  }
}

/** Without a block in its page, an inline database counts as removed and goes to Trash. */
async function showInPage(deps: McpServiceDeps, ctx: ServiceCtx, { pageId, bundle }: { pageId: PageId; bundle: CollectionBundle }): Promise<void> {
  const [view] = bundle.views;
  if (view === undefined) throw new AppError("INTERNAL", "A new database has no view");
  await deps.docWriter.placeDatabaseBlock(nextWriteCtx(ctx, deps.newId), { pageId, databaseId: bundle.collection.id, viewId: view.config.id });
}

/** Creates a collection with its title name, description and properties, in sequence. */
export async function createDatabaseWithProperties(
  deps: McpServiceDeps,
  ctx: ServiceCtx,
  input: { parent: Exclude<Parent, { type: "collection" }>; title: string; inline: boolean; description?: string; look?: PageLook; properties: NewProperty[] },
): Promise<{ collectionId: CollectionId; pageId: PageId; warnings: string[] }> {
  assertNamesUnique(input.properties);
  assertFormulasParse(deps, input.properties);
  const created = await deps.collections.create(nextWriteCtx(ctx, deps.newId), { parent: input.parent, inline: input.inline, title: input.title });
  const collectionId = created.collection.id;
  await renameTitle(deps, ctx, { bundle: created, name: titleName(input.properties) });
  if (input.description !== undefined && input.description !== "") await setDescription(deps, ctx, { collectionId, description: input.description });
  await addAllProperties(deps, ctx, { collectionId, properties: input.properties });
  const pageId = PageId.parse(collectionId);
  const warnings = await patchPageLook(deps, ctx, { pageId, look: input.look });
  // Last: when a step above fails, the unfinished database stays out of the page and is cleaned up.
  if (input.inline && input.parent.type === "page") await showInPage(deps, ctx, { pageId: input.parent.pageId, bundle: created });
  return { collectionId, pageId, warnings };
}

/** Creates a view as the database's last tab, like the app does; the server puts one with no anchor first. Drops server-managed keys from the config. */
export async function createCollectionView(
  deps: McpServiceDeps,
  ctx: ServiceCtx,
  input: { collectionId: CollectionId; name: string; type: ViewType; config: ViewConfig },
): Promise<{ id: ViewId }> {
  const config = Object.fromEntries(Object.entries(input.config).filter(([k]) => !VIEW_IDENTITY_KEYS.has(k)));
  const { views } = await deps.collections.get(ctx, { collectionId: input.collectionId });
  const { view } = await deps.views.create(nextWriteCtx(ctx, deps.newId), {
    collectionId: input.collectionId,
    name: input.name,
    type: input.type,
    config,
    afterViewId: views.at(-1)?.config.id ?? null,
  });
  return { id: view.config.id };
}
