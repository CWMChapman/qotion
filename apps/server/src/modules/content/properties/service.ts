import {
  DERIVE_ROW_SEARCH_MAX_ROWS,
  OptionId,
  PageId,
  PropertyDef,
  PropertyId,
  storedPropertyCreated,
  storedPropertyDeleted,
  storedPropertyUpdated,
  type CollectionId,
  type CreatePropertyBody,
  type MovePropertyBody,
  type PropertyDefParsed,
  type PropertyResponse,
  type PropertyValue,
  type PutPropertyBody,
  type PutPropertyResponse,
  type RowId,
  type UserId,
  type WorkspaceId,
} from "@tn/core/contracts";
import { FormulaError, keysBetween, parseFormula } from "@tn/core/domain";
import type { ServiceCtx } from "../../../db/ctx.ts";
import type { Scoped } from "../../../db/scoped.ts";
import type { WriteTx } from "../../../db/tx.ts";
import { withWrite } from "../../../db/withWrite.ts";
import { AppError } from "../../../errors.ts";
import { getUsersByIds } from "../../identity/index.ts";
import { listMemberIds, op, type Op } from "../../workspaces/index.ts";
import { defaultPropertyConfig } from "../schema/defaults.ts";
import { lockCollection, lockDbPage } from "../schema/locks.ts";
import { loadCollectionSchema, type CollectionSchema } from "../schema/read.ts";
import { checkRelation, relationTarget, type RelationJob } from "./relation-config.ts";
import { checkRollup, rollupTarget } from "./rollup-config.ts";
import { type ConvertedRow, authorSource, convertValuesWith, withDerivedOptions } from "./convert.ts";
import { hasFormulaCycle } from "./formula-graph.ts";
import { createOpSupport, userActor, userOnly, type OpSupport, type PropertyServiceDeps } from "./op-support.ts";
import {
  applyConvertedValues,
  countLive,
  fillStatusDefault,
  getProperty,
  insertProperty,
  listLivePositions,
  listLiveSiblings,
  movePropertyPosition,
  rowsForConversion,
  rowsHoldingOptions,
  softDelete,
  toWireProperty,
  touchCollection,
  updateProperty,
} from "./repo.ts";

export type { PropertyServiceDeps } from "./op-support.ts";

export const MAX_LIVE_PROPERTIES = 200;
export const CONVERSION_THROTTLE_MS = 5_000;

export type CreatePropertyInput = CreatePropertyBody & {
  collectionId: CollectionId;
  /** `false` leaves existing rows empty instead of putting them on a status default (imports mirror their source). */
  backfillDefault?: boolean;
  /** Told when this create had already committed, so the current property is returned and nothing is written. */
  onReplay?: () => void;
};
export type UpdatePropertyInput = PutPropertyBody & { propertyId: PropertyId; ifMatch?: number };
export type MovePropertyInput = MovePropertyBody & { propertyId: PropertyId };
export type RemovePropertyInput = { propertyId: PropertyId };

async function lockAndLoadSchema(s: Scoped, collectionId: CollectionId): Promise<CollectionSchema> {
  const pageLocked = await lockDbPage(s, collectionId, "update");
  const colLocked = pageLocked ? await lockCollection(s, collectionId, "update") : false;
  if (!colLocked) throw new AppError("NOT_FOUND");
  const schema = await loadCollectionSchema(s, collectionId);
  if (schema === null) throw new AppError("NOT_FOUND");
  if (schema.trashedAt !== null) throw new AppError("PAGE_TRASHED");
  return schema;
}

function validateDef(raw: unknown): PropertyDef {
  const parsed = PropertyDef.safeParse(raw);
  if (!parsed.success) {
    throw new AppError("VALIDATION_FAILED", "Invalid property definition", { issues: parsed.error.issues });
  }
  return parsed.data;
}

function assertNameFree(def: PropertyDef, others: readonly PropertyDefParsed[]): void {
  const wanted = def.name.trim().toLowerCase();
  if (others.some((p) => p.id !== def.id && p.name.trim().toLowerCase() === wanted)) {
    throw new AppError("VALIDATION_FAILED", "A property with this name already exists", { reason: "DUPLICATE_NAME" });
  }
}

function validateFormulaAndCycles(def: PropertyDef, allDefs: readonly PropertyDefParsed[]): void {
  if (def.type !== "formula") return;
  try {
    parseFormula(def.config.expression);
  } catch (err) {
    if (err instanceof FormulaError) {
      throw new AppError("VALIDATION_FAILED", err.message, { reason: err.code });
    }
    throw err;
  }
  if (hasFormulaCycle(allDefs)) {
    throw new AppError("VALIDATION_FAILED", "Formula cycle detected", { reason: "FORMULA_CYCLE" });
  }
}

async function enqueueRowSearchBatches(
  sup: OpSupport,
  tx: WriteTx,
  input: { workspaceId: WorkspaceId; rowIds: readonly RowId[] },
): Promise<void> {
  for (let i = 0; i < input.rowIds.length; i += DERIVE_ROW_SEARCH_MAX_ROWS) {
    const batch = input.rowIds.slice(i, i + DERIVE_ROW_SEARCH_MAX_ROWS);
    await sup.deps.write.jobs.enqueue(tx, "derive-row-search", {
      v: 1,
      workspaceId: input.workspaceId,
      rowIds: batch,
    });
  }
}

async function currentProperty(s: Scoped, targetId: string | undefined, includeDeleted = false): Promise<PropertyResponse> {
  if (targetId === undefined) throw new AppError("NOT_FOUND");
  const rec = await getProperty(s, PropertyId.parse(targetId), { includeDeleted });
  if (rec === null) throw new AppError("NOT_FOUND");
  return { property: toWireProperty(rec) };
}

/** Existing rows start on a new status property's default (Notion: "Not started"). Returns how many changed. */
async function backfillStatus(
  sup: OpSupport,
  tx: WriteTx,
  input: { s: Scoped; ctx: ServiceCtx; collectionId: CollectionId; def: PropertyDef },
): Promise<number> {
  const { s, ctx, collectionId, def } = input;
  if (def.type !== "status" || def.config.defaultOptionId === undefined) return 0;
  const actor = userActor(ctx).userId;
  const rowIds = await fillStatusDefault(s, { collectionId, propertyId: def.id, optionId: def.config.defaultOptionId, actor });
  await enqueueRowSearchBatches(sup, tx, { workspaceId: ctx.workspaceId, rowIds });
  return rowIds.length;
}

/** Queues the other side of a two-way relation, in the write's transaction. */
async function enqueueRelationPair(sup: OpSupport, tx: WriteTx, o: { ctx: ServiceCtx; propertyId: PropertyId; job: RelationJob | null }): Promise<void> {
  if (o.job === null) return;
  await sup.deps.write.jobs.enqueue(tx, "relation-pair", {
    v: 1,
    workspaceId: o.ctx.workspaceId,
    propertyId: o.propertyId,
    pairPropertyId: o.job.pairPropertyId,
    mode: o.job.mode,
    actorId: userActor(o.ctx).userId,
  });
}

function createOp(sup: OpSupport): Op<CreatePropertyInput, PropertyResponse> {
  const { deps } = sup;
  return op(
    "page.update",
    (ctx, input) => sup.pageFacts(ctx, PageId.parse(input.collectionId)),
    userOnly(async (ctx, input) => {
      const target = input.type === "relation" ? await relationTarget(deps, ctx, input.config) : null;
      const readable = input.type === "rollup" ? await rollupTarget(deps, ctx, input.config) : null;
      return withWrite(deps.write, ctx, {
        intent: { verb: "property.create", targetType: "property" },
        run: async (tx, s) => {
          const schema = await lockAndLoadSchema(s, input.collectionId);
          if ((await countLive(s, input.collectionId)) >= MAX_LIVE_PROPERTIES) {
            throw new AppError("VALIDATION_FAILED", "Property limit reached", { reason: "LIMIT_PROPERTIES" });
          }
          if (input.type === "title") {
            throw new AppError("VALIDATION_FAILED", "Cannot create a title property", { reason: "TITLE_TYPE_IMMUTABLE" });
          }
          const propId = PropertyId.parse(deps.newId());
          const config = input.config ?? defaultPropertyConfig(input.type, deps.newId);
          const parsed = validateDef({ v: 1, id: propId, name: input.name, type: input.type, config });
          const { def, job } = await checkRelation({ s, collectionId: input.collectionId, def: parsed, existing: null, target, newId: deps.newId });
          await checkRollup({ s, collectionId: input.collectionId, def, existing: null, readable });
          assertNameFree(def, schema.properties);
          validateFormulaAndCycles(def, [...schema.properties, def]);
          const livePositions = await listLivePositions(s, input.collectionId);
          const position = keysBetween(livePositions.at(-1) ?? null, null, 1)[0];
          if (position === undefined) throw new Error("keysBetween returned no key");
          const property = await insertProperty(s, { id: propId, collectionId: input.collectionId, def, position });
          await enqueueRelationPair(sup, tx, { ctx, propertyId: propId, job });
          const filled = input.backfillDefault === false ? 0 : await backfillStatus(sup, tx, { s, ctx, collectionId: input.collectionId, def });
          const collectionVersion = await touchCollection(s, input.collectionId, { at: ctx.now });
          return {
            result: { property },
            activity: {
              verb: "property.create",
              targetType: "property",
              targetId: propId,
              teamId: schema.teamId,
              event: storedPropertyCreated(schema.teamId, {
                collectionId: input.collectionId,
                propertyId: propId,
                version: property.version,
                collectionVersion,
                property,
                // Open clients read the rows again.
                valuesConverted: filled > 0,
              }),
              diff: { v: 1, after: propId },
            },
          };
        },
        replay: async (_tx, s, prior) => {
          input.onReplay?.();
          return currentProperty(s, prior.targetId);
        },
      });
    }),
  );
}

type ConversionInput = { s: Scoped; ctx: ServiceCtx; schema: CollectionSchema; fromDef: PropertyDefParsed; toDef: PropertyDef };

function assertConversionAllowed({ ctx, schema }: ConversionInput): void {
  const last = schema.lastConversionAt;
  if (last !== null && ctx.now.getTime() - last.getTime() < CONVERSION_THROTTLE_MS) {
    throw new AppError("RATE_LIMITED", "Property type conversion throttled");
  }
}

/** Writes the new row values of `input.toDef` and queues their search text. */
async function writeRows(sup: OpSupport, tx: WriteTx, input: ConversionInput & { converted: readonly ConvertedRow[] }): Promise<number> {
  const { s, ctx, toDef, converted } = input;
  const count = await applyConvertedValues(s, converted, {
    propertyId: toDef.id,
    actor: userActor(ctx).userId,
    at: ctx.now,
  });
  await enqueueRowSearchBatches(sup, tx, {
    workspaceId: ctx.workspaceId,
    rowIds: converted.map((c) => c.rowId),
  });
  return count;
}

/** Only a conversion to or from person needs the members' names. */
async function memberNamesFor(s: Scoped, types: readonly string[]): Promise<ReadonlyMap<UserId, string> | undefined> {
  if (!types.includes("person")) return undefined;
  const ids = await listMemberIds(s.tx, s.workspaceId);
  const users = await getUsersByIds(s.tx, ids);
  return new Map(users.map((u) => [u.id, u.name]));
}

async function runTypeConversion(
  sup: OpSupport,
  tx: WriteTx,
  input: ConversionInput,
): Promise<{ def: PropertyDef; convertedRows: number }> {
  const { s, schema, fromDef } = input;
  assertConversionAllowed(input);
  const rows = await rowsForConversion(s, schema.id, { propertyId: input.toDef.id, author: authorSource(fromDef.type, input.toDef.type) });
  const people = await memberNamesFor(s, [fromDef.type, input.toDef.type]);
  const toDef = validateDef(withDerivedOptions(rows, { fromDef, toDef: input.toDef, people }, sup.deps.newId));
  const converted = convertValuesWith(rows, { fromDef, toDef, people });
  return { def: toDef, convertedRows: await writeRows(sup, tx, { ...input, toDef, converted }) };
}

const optionIds = (def: PropertyDefParsed): string[] =>
  def.type === "select" || def.type === "multi_select" || def.type === "status" ? def.config.options.map((o) => o.id) : [];

/** A multi-select keeps its other picks; a single-value property is cleared. */
function withoutOptions(value: unknown, removed: ReadonlySet<string>): PropertyValue | null {
  if (!Array.isArray(value)) return null;
  return value.flatMap((id) => {
    const parsed = OptionId.safeParse(id);
    return parsed.success && !removed.has(parsed.data) ? [parsed.data] : [];
  });
}

/**
 * Clears the values of options the new definition no longer has. Not throttled, and no name matching: a removed
 * option has no target. Only rows holding one are read and locked.
 */
async function runOptionRemoval(sup: OpSupport, tx: WriteTx, input: ConversionInput): Promise<number> {
  const kept = new Set(optionIds(input.toDef));
  const removed = optionIds(input.fromDef).filter((id) => !kept.has(id));
  const rows = await rowsHoldingOptions(input.s, { collectionId: input.schema.id, propertyId: input.toDef.id, optionIds: removed });
  if (rows.length === 0) return 0;
  const gone = new Set(removed);
  return writeRows(sup, tx, { ...input, converted: rows.map(({ rowId, value }) => ({ rowId, value: withoutOptions(value, gone) })) });
}

/** The row rewrite a definition change needs: a type conversion, or clearing removed options. */
async function convertForUpdate(sup: OpSupport, tx: WriteTx, input: ConversionInput): Promise<{ def: PropertyDef; convertedRows: number }> {
  if (input.fromDef.type !== input.toDef.type) return runTypeConversion(sup, tx, input);
  return { def: input.toDef, convertedRows: await runOptionRemoval(sup, tx, input) };
}

/** Rejects a stale write, and any change into or out of the title type. */
function assertUpdatable(existing: { version: number; def: { type: string } }, type: string, expectedVersion: number): void {
  if (existing.version !== expectedVersion) {
    throw new AppError("STALE_VERSION", "Property version mismatch", { expected: existing.version, got: expectedVersion });
  }
  if ((existing.def.type === "title") !== (type === "title")) {
    throw new AppError("VALIDATION_FAILED", "Title property type cannot be changed", { reason: "TITLE_TYPE_IMMUTABLE" });
  }
}

function updateOp(sup: OpSupport): Op<UpdatePropertyInput, PutPropertyResponse> {
  const { deps } = sup;
  return op(
    "page.update",
    (ctx, input) => sup.propertyFacts(ctx, input.propertyId),
    userOnly(async (ctx, input) => {
      if (input.ifMatch === undefined) {
        throw new AppError("VALIDATION_FAILED", "If-Match header is required", { reason: "IF_MATCH_REQUIRED" });
      }
      const expectedVersion = input.ifMatch;
      const target = input.type === "relation" ? await relationTarget(deps, ctx, input.config) : null;
      const readable = input.type === "rollup" ? await rollupTarget(deps, ctx, input.config) : null;
      return withWrite(deps.write, ctx, {
        intent: { verb: "property.update", targetType: "property", targetId: input.propertyId },
        run: async (tx, s) => {
          const initial = await getProperty(s, input.propertyId);
          if (initial === null) throw new AppError("NOT_FOUND");
          const schema = await lockAndLoadSchema(s, initial.collectionId);
          const existing = await getProperty(s, input.propertyId);
          if (existing === null) throw new AppError("NOT_FOUND");
          assertUpdatable(existing, input.type, expectedVersion);
          const parsed = validateDef({ v: 1, id: input.propertyId, name: input.name, type: input.type, config: input.config });
          const { def: requested, job } = await checkRelation({ s, collectionId: existing.collectionId, def: parsed, existing: existing.def, target, newId: deps.newId });
          await checkRollup({ s, collectionId: existing.collectionId, def: requested, existing: existing.def, readable });
          // Databases saved before names had to be unique keep working until the name itself changes.
          if (requested.name.trim().toLowerCase() !== existing.def.name.trim().toLowerCase()) assertNameFree(requested, schema.properties);
          validateFormulaAndCycles(requested, schema.properties.map((p) => (p.id === input.propertyId ? requested : p)));
          const typeChanged = existing.def.type !== requested.type;
          // A type change can add options to the definition, so the converted one is what gets stored.
          const { def, convertedRows } = await convertForUpdate(sup, tx, { s, ctx, schema, fromDef: existing.def, toDef: requested });
          const property = await updateProperty(s, { id: input.propertyId, def, expectedVersion });
          await enqueueRelationPair(sup, tx, { ctx, propertyId: input.propertyId, job });
          const collectionVersion = await touchCollection(s, existing.collectionId, { at: ctx.now, ...(typeChanged ? { conversionAt: ctx.now } : {}) });
          return {
            result: { property, convertedRows },
            activity: {
              verb: "property.update",
              targetType: "property",
              targetId: input.propertyId,
              teamId: schema.teamId,
              event: storedPropertyUpdated(schema.teamId, {
                collectionId: existing.collectionId,
                propertyId: input.propertyId,
                version: property.version,
                collectionVersion,
                property,
                valuesConverted: typeChanged || convertedRows > 0,
              }),
              diff: { v: 1, before: input.propertyId, after: input.propertyId },
            },
          };
        },
        replay: async (_tx, s, prior) => ({ ...(await currentProperty(s, prior.targetId)), convertedRows: 0 }),
      });
    }),
  );
}

/** A position right after `afterId` (null: before the first), among the siblings without the moved property. */
function positionAfter(siblings: readonly { id: PropertyId; position: string }[], afterId: PropertyId | null): string {
  const bounds = (() => {
    if (afterId === null) return { prev: null, next: siblings[0]?.position ?? null };
    const index = siblings.findIndex((x) => x.id === afterId);
    const after = siblings[index];
    if (after === undefined) throw new AppError("VALIDATION_FAILED", "Anchor property is not a sibling", { reason: "BAD_ANCHOR" });
    return { prev: after.position, next: siblings.slice(index + 1).find((x) => x.position > after.position)?.position ?? null };
  })();
  const position = keysBetween(bounds.prev, bounds.next, 1)[0];
  if (position === undefined) throw new Error("keysBetween returned no key");
  return position;
}

function moveOp(sup: OpSupport): Op<MovePropertyInput, PropertyResponse> {
  const { deps } = sup;
  return op(
    "page.update",
    (ctx, input) => sup.propertyFacts(ctx, input.propertyId),
    userOnly((ctx, input) =>
      withWrite(deps.write, ctx, {
        intent: { verb: "property.move", targetType: "property", targetId: input.propertyId },
        run: async (_tx, s) => {
          const initial = await getProperty(s, input.propertyId);
          if (initial === null) throw new AppError("NOT_FOUND");
          const schema = await lockAndLoadSchema(s, initial.collectionId);
          const existing = await getProperty(s, input.propertyId);
          if (existing === null) throw new AppError("NOT_FOUND");
          if (input.afterPropertyId === input.propertyId) {
            throw new AppError("VALIDATION_FAILED", "A property cannot follow itself", { reason: "BAD_ANCHOR" });
          }
          const live = await listLiveSiblings(s, existing.collectionId);
          const siblings = live.filter((x) => x.id !== input.propertyId);
          // Already right after the anchor (or already first): nothing to move, mint, bump or log.
          const at = live.findIndex((x) => x.id === input.propertyId);
          const predecessor = at > 0 ? (live[at - 1]?.id ?? null) : null;
          if (predecessor === input.afterPropertyId) return { result: { property: toWireProperty(existing) }, activity: null };
          const position = positionAfter(siblings, input.afterPropertyId);
          const property = await movePropertyPosition(s, { id: input.propertyId, position });
          const collectionVersion = await touchCollection(s, existing.collectionId, { at: ctx.now });
          return {
            result: { property },
            activity: {
              verb: "property.move",
              targetType: "property",
              targetId: input.propertyId,
              teamId: schema.teamId,
              event: storedPropertyUpdated(schema.teamId, {
                collectionId: existing.collectionId,
                propertyId: input.propertyId,
                version: property.version,
                collectionVersion,
                property,
                valuesConverted: false,
              }),
              diff: { v: 1, before: input.propertyId, after: input.propertyId },
            },
          };
        },
        replay: async (_tx, s, prior) => currentProperty(s, prior.targetId),
      }),
    ),
  );
}

function removeOp(sup: OpSupport): Op<RemovePropertyInput, PropertyResponse> {
  const { deps } = sup;
  return op(
    "page.update",
    (ctx, input) => sup.propertyFacts(ctx, input.propertyId),
    userOnly((ctx, input) =>
      withWrite(deps.write, ctx, {
        intent: { verb: "property.delete", targetType: "property", targetId: input.propertyId },
        run: async (_tx, s) => {
          const initial = await getProperty(s, input.propertyId);
          if (initial === null) throw new AppError("NOT_FOUND");
          const schema = await lockAndLoadSchema(s, initial.collectionId);
          const existing = await getProperty(s, input.propertyId);
          if (existing === null) throw new AppError("NOT_FOUND");
          if (existing.def.type === "title") {
            throw new AppError("VALIDATION_FAILED", "Cannot delete the title property", { reason: "TITLE_TYPE_IMMUTABLE" });
          }
          const property = await softDelete(s, input.propertyId, ctx.now);
          const collectionVersion = await touchCollection(s, existing.collectionId, { at: ctx.now });
          return {
            result: { property },
            activity: {
              verb: "property.delete",
              targetType: "property",
              targetId: input.propertyId,
              teamId: schema.teamId,
              event: storedPropertyDeleted(schema.teamId, {
                collectionId: existing.collectionId,
                propertyId: input.propertyId,
                collectionVersion,
              }),
              diff: { v: 1, before: input.propertyId },
            },
          };
        },
        replay: async (_tx, s, prior) => currentProperty(s, prior.targetId, true),
      }),
    ),
  );
}

/** Properties service: every method is an `op("page.update", ...)` on the owning DB page. */
export function createPropertyService(deps: PropertyServiceDeps) {
  const sup = createOpSupport(deps);
  return {
    create: createOp(sup),
    update: updateOp(sup),
    move: moveOp(sup),
    remove: removeOp(sup),
  };
}

export type PropertyService = ReturnType<typeof createPropertyService>;
