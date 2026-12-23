import { CollectionId, PropertyId, type PropertyDef, type PropertyDefParsed } from "@tn/core/contracts";
import { subjectOf, type ServiceCtx } from "../../../db/ctx.ts";
import { scopedRead, type Scoped } from "../../../db/scoped.ts";
import { AppError } from "../../../errors.ts";
import { grantFor, targetTeam, type RelationGrant } from "../rows/row-relations.ts";
import type { PropertyServiceDeps } from "./op-support.ts";
import { getProperty } from "./repo.ts";

// Writing a relation property: the target must be a database the actor can read (edit, to add the other side).

export type RelationTarget = { collectionId: CollectionId; grant: RelationGrant } | null;

const targetError = () => new AppError("VALIDATION_FAILED", "That database cannot be linked", { reason: "RELATION_TARGET" });

/** Read before the write transaction: access reads use their own connection. */
export async function relationTarget(deps: PropertyServiceDeps, ctx: ServiceCtx, config: unknown): Promise<RelationTarget> {
  const raw: unknown = typeof config === "object" && config !== null && "targetCollectionId" in config ? config.targetCollectionId : null;
  const id = CollectionId.safeParse(raw);
  if (!id.success) return null;
  subjectOf(ctx);
  const teamId = await targetTeam(scopedRead(deps.db.orm, ctx.workspaceId), id.data);
  return teamId === null ? null : { collectionId: id.data, grant: await grantFor(deps.access, ctx, teamId) };
}

type RelationDef = Extract<PropertyDef, { type: "relation" }>;

export type RelationJob = { mode: "create" | "remove"; pairPropertyId: PropertyId };

/** Neither into nor out of relation: stored values would mean something else. */
function assertRelationConversion(from: PropertyDefParsed, to: PropertyDef): void {
  if (from.type !== to.type && (from.type === "relation" || to.type === "relation")) {
    throw new AppError("VALIDATION_FAILED", "Can't change the type of a relation", { reason: "RELATION_TYPE_IMMUTABLE" });
  }
}

type Pairing = { s: Scoped; collectionId: CollectionId; def: RelationDef; newId: () => string };

/** The reverse property to use: an existing one waiting for it (undo of a delete, an import), else a new id. */
async function pairId(o: Pairing, requested: PropertyId): Promise<PropertyId> {
  const found = await getProperty(o.s, requested);
  const def = found?.def;
  const waiting =
    found?.collectionId === o.def.config.targetCollectionId &&
    def?.type === "relation" &&
    requested !== o.def.id &&
    def.config.targetCollectionId === o.collectionId &&
    (def.config.pair === null || def.config.pair.propertyId === o.def.id || (await getProperty(o.s, def.config.pair.propertyId)) === null);
  return waiting ? requested : PropertyId.parse(o.newId());
}

type Checked = { def: PropertyDef; job: RelationJob | null };

type Input = Pairing & { existing: PropertyDefParsed | null; target: RelationTarget };

function assertAccess(target: RelationTarget, def: RelationDef, twoWayChange: boolean): void {
  if (target === null || target.collectionId !== def.config.targetCollectionId || !target.grant.read) throw targetError();
  if (twoWayChange && !target.grant.update) {
    throw new AppError("FORBIDDEN", "You can't edit the linked database", { reason: "RELATION_TARGET_READ_ONLY" });
  }
}

type RelationConfig = RelationDef["config"];

function assertSameTarget(before: RelationConfig | null, config: RelationConfig): void {
  if (before !== null && before.targetCollectionId !== config.targetCollectionId) {
    throw new AppError("VALIDATION_FAILED", "A relation's database can't change", { reason: "RELATION_TARGET_IMMUTABLE" });
  }
}

/** Checks a definition against what it replaces and says which pair job its change needs. `existing` is null on create. */
export async function checkRelation(o: Omit<Input, "def"> & { def: PropertyDef }): Promise<Checked> {
  const { def, existing } = o;
  if (existing !== null) assertRelationConversion(existing, def);
  if (def.type !== "relation") return { def, job: null };
  const before = existing?.type === "relation" ? existing.config : null;
  assertSameTarget(before, def.config);
  const had = before?.pair?.propertyId ?? null;
  const pairChanged = (def.config.pair !== null) !== (had !== null);
  // A rename never needs the target: it may have been closed or trashed since.
  if (before === null || pairChanged || before.limit !== def.config.limit) assertAccess(o.target, def, pairChanged);
  return withPair({ ...o, def }, had);
}

/** The definition to store: the pair it already has is kept, a new request gets its reverse property chosen. */
async function withPair(o: Pairing, had: PropertyId | null): Promise<Checked> {
  const { def } = o;
  if (def.config.pair === null) return { def, job: had === null ? null : { mode: "remove", pairPropertyId: had } };
  if (had !== null) return { def: { ...def, config: { ...def.config, pair: { propertyId: had } } }, job: null };
  const id = await pairId(o, def.config.pair.propertyId);
  return { def: { ...def, config: { ...def.config, pair: { propertyId: id } } }, job: { mode: "create", pairPropertyId: id } };
}
