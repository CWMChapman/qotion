import type { CollectionId, NotionProperty, PropertyDef, PropertyId } from "@tn/core/contracts";
import type { ServiceCtx } from "../../../db/ctx.ts";
import { mapFormula } from "../map/formula.ts";
import {
  createMutationId,
  metaFor,
  optionExternalId,
  propertyExternalId,
  putRef,
  updateMutationId,
  withMutationId,
} from "./refs.ts";
import type { ImportServiceDeps, PropertyPlanResult, PropertyTargets } from "./types.ts";
import type { OptionId } from "@tn/core/contracts";

const optionMapOf = (def: PropertyDef): Map<string, OptionId> =>
  def.type === "select" || def.type === "multi_select" || def.type === "status"
    ? new Map(def.config.options.map((o) => [o.name, o.id]))
    : new Map();

type Deps = ImportServiceDeps;

async function putOptionRefs(o: {
  deps: Deps;
  ctx: ServiceCtx;
  dbId: string;
  name: string;
  def: PropertyDef;
}): Promise<void> {
  if (o.def.type !== "select" && o.def.type !== "multi_select" && o.def.type !== "status") return;
  for (const option of o.def.config.options) {
    await putRef(o.deps.externalRefs, o.ctx, {
      targetType: "option",
      externalId: optionExternalId(o.dbId, o.name, option.name),
      targetId: option.id,
      meta: metaFor({}),
    });
  }
}

/** The second of two paired properties of one database names the first, which this run has just created. */
function withSelfPair(def: PropertyDef, o: { exportProps: readonly NotionProperty[]; collectionId: CollectionId; plan: PropertyPlanResult }): PropertyDef["config"] {
  if (def.type !== "relation" || def.config.targetCollectionId !== o.collectionId) return def.config;
  const other = o.exportProps.find((p) => p.name === def.name)?.relation?.pairPropertyName;
  const target = other === undefined ? undefined : o.plan.byName.get(other);
  return target?.version != null && target.def.type === "relation" ? { ...def.config, pair: { propertyId: target.def.id } } : def.config;
}

type RollupIds = { exportProps: readonly NotionProperty[]; collectionId: CollectionId; plan: PropertyPlanResult };

/** The planned ids of the relation and of a property of this database, replaced by the ones the server minted. */
function rollupIds(def: Extract<PropertyDef, { type: "rollup" }>, o: RollupIds): PropertyDef["config"] {
  const names = o.exportProps.find((p) => p.name === def.name)?.rollup;
  const relation = names === undefined ? undefined : o.plan.byName.get(names.relation);
  if (names === undefined || relation?.def.type !== "relation") return def.config;
  const own = relation.def.config.targetCollectionId === o.collectionId ? o.plan.byName.get(names.property)?.id : undefined;
  return { ...def.config, relationPropertyId: relation.id, ...(own === undefined ? {} : { targetPropertyId: own }) };
}

async function applyCreates(o: {
  deps: Deps;
  ctx: ServiceCtx;
  collectionId: CollectionId;
  plan: PropertyPlanResult;
  dbId: string;
  exportProps: readonly NotionProperty[];
}): Promise<void> {
  for (const entry of o.plan.planned.creates) {
    const config = entry.def.type === "rollup" ? rollupIds(entry.def, o) : withSelfPair(entry.def, o);
    const created = await o.deps.content.properties.create(
      withMutationId(o.ctx, createMutationId("property", propertyExternalId(o.dbId, entry.name), entry.generation)),
      // No status backfill: a row that is empty in Notion stays empty, on a re-import too.
      { collectionId: o.collectionId, name: entry.name, type: entry.def.type, config, backfillDefault: false },
    );
    const actual = created.property;
    o.plan.byName.set(entry.name, { id: actual.def.id, def: actual.def, version: actual.version, optionIdsByName: optionMapOf(actual.def) });
    await putRef(o.deps.externalRefs, o.ctx, {
      targetType: "property",
      externalId: propertyExternalId(o.dbId, entry.name),
      targetId: actual.def.id,
      meta: metaFor({ generation: entry.generation }),
    });
    await putOptionRefs({ deps: o.deps, ctx: o.ctx, dbId: o.dbId, name: entry.name, def: actual.def });
  }
}

async function applyUpdates(o: {
  deps: Deps;
  ctx: ServiceCtx;
  plan: PropertyPlanResult;
  dbId: string;
  runId: string;
  nextOrdinal: () => number;
}): Promise<void> {
  for (const entry of o.plan.planned.updates) {
    const target = o.plan.byName.get(entry.name);
    if (target === undefined || target.version === null) continue;
    const updated = await o.deps.content.properties.update(withMutationId(o.ctx, updateMutationId(o.runId, o.nextOrdinal())), {
      propertyId: target.id,
      ifMatch: target.version,
      name: entry.name,
      type: entry.def.type,
      config: entry.def.config,
    });
    const actual = updated.property;
    o.plan.byName.set(entry.name, { id: actual.def.id, def: actual.def, version: actual.version, optionIdsByName: optionMapOf(actual.def) });
    await putRef(o.deps.externalRefs, o.ctx, {
      targetType: "property",
      externalId: propertyExternalId(o.dbId, entry.name),
      targetId: actual.def.id,
      meta: metaFor({}),
    });
    await putOptionRefs({ deps: o.deps, ctx: o.ctx, dbId: o.dbId, name: entry.name, def: actual.def });
  }
}

async function applyTitle(o: {
  deps: Deps;
  ctx: ServiceCtx;
  plan: PropertyPlanResult;
  dbId: string;
  runId: string;
  nextOrdinal: () => number;
}): Promise<void> {
  const title = o.plan.planned.title;
  if (title === null) return;
  const target = o.plan.byName.get(title.name);
  if (target !== undefined && title.rename && target.version !== null) {
    const updated = await o.deps.content.properties.update(withMutationId(o.ctx, updateMutationId(o.runId, o.nextOrdinal())), {
      propertyId: target.id,
      ifMatch: target.version,
      name: title.name,
      type: "title",
      config: {},
    });
    o.plan.byName.set(title.name, { id: updated.property.def.id, def: updated.property.def, version: updated.property.version, optionIdsByName: new Map() });
  }
  await putRef(o.deps.externalRefs, o.ctx, {
    targetType: "property",
    externalId: propertyExternalId(o.dbId, title.name),
    targetId: title.id,
    meta: metaFor({ generation: 0 }),
  });
}

async function remapFormulas(o: {
  deps: Deps;
  ctx: ServiceCtx;
  exportProps: readonly NotionProperty[];
  plan: PropertyPlanResult;
  runId: string;
  nextOrdinal: () => number;
}): Promise<void> {
  const idOf = (name: string): PropertyId | undefined => o.plan.byName.get(name)?.id;
  for (const prop of o.exportProps) {
    if (prop.type !== "formula") continue;
    const target = o.plan.byName.get(prop.name);
    if (target === undefined || target.version === null) continue;
    const mapped = mapFormula(prop.formula ?? "", idOf);
    if (!mapped.ok) continue;
    const stored = target.def.type === "formula" ? target.def.config.expression : undefined;
    if (stored === mapped.expression) continue;
    const updated = await o.deps.content.properties.update(withMutationId(o.ctx, updateMutationId(o.runId, o.nextOrdinal())), {
      propertyId: target.id,
      ifMatch: target.version,
      name: prop.name,
      type: "formula",
      config: { formulaVersion: 1, expression: mapped.expression },
    });
    o.plan.byName.set(prop.name, { id: updated.property.def.id, def: updated.property.def, version: updated.property.version, optionIdsByName: new Map() });
  }
}

async function upsertUnchanged(o: { deps: Deps; ctx: ServiceCtx; plan: PropertyPlanResult; dbId: string }): Promise<void> {
  for (const entry of o.plan.planned.unchanged) {
    const target = o.plan.byName.get(entry.name);
    if (target === undefined) continue;
    await putRef(o.deps.externalRefs, o.ctx, {
      targetType: "property",
      externalId: propertyExternalId(o.dbId, entry.name),
      targetId: target.id,
      meta: metaFor({}),
    });
    await putOptionRefs({ deps: o.deps, ctx: o.ctx, dbId: o.dbId, name: entry.name, def: target.def });
  }
}

/** Applies a planned property set: creates first, then formula expressions remapped to the real ids. */
export async function applyProperties(o: {
  deps: Deps;
  ctx: ServiceCtx;
  exportProps: readonly NotionProperty[];
  collectionId: CollectionId;
  plan: PropertyPlanResult;
  dbId: string;
  runId: string;
  nextOrdinal: () => number;
}): Promise<PropertyTargets> {
  // The title is renamed first: until then it holds "Name", which another property of the export may use.
  await applyTitle({ deps: o.deps, ctx: o.ctx, plan: o.plan, dbId: o.dbId, runId: o.runId, nextOrdinal: o.nextOrdinal });
  await applyCreates({ deps: o.deps, ctx: o.ctx, collectionId: o.collectionId, plan: o.plan, dbId: o.dbId, exportProps: o.exportProps });
  await applyUpdates({ deps: o.deps, ctx: o.ctx, plan: o.plan, dbId: o.dbId, runId: o.runId, nextOrdinal: o.nextOrdinal });
  await upsertUnchanged({ deps: o.deps, ctx: o.ctx, plan: o.plan, dbId: o.dbId });
  await remapFormulas({ deps: o.deps, ctx: o.ctx, exportProps: o.exportProps, plan: o.plan, runId: o.runId, nextOrdinal: o.nextOrdinal });
  return o.plan.byName;
}
