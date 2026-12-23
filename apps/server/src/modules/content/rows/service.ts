import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import {
  CollectionId,
  PropertyId,
  RowId,
  isComputedPropertyType,
  storedCollectionTemplatesChanged,
  storedRowCreated,
  storedRowMoved,
  storedRowUpdated,
  validatePropertyValue,
  type CreateRowBody,
  type CreateRowResponse,
  type PatchRowBody,
  type PatchRowResponse,
  type PropertyDefParsed,
  PageId,
  type PropertyValue,
  type RowRefsQuery,
  type RowRefsResponse,
  type RowsPage,
  type RowsQuery,
  type UserId,
} from "@tn/core/contracts";
import { can, keyBetween, statusDefaults, textFromValue, type AccessFacts, type Actor } from "@tn/core/domain";
import { subjectOf, type ServiceCtx } from "../../../db/ctx.ts";
import { scopedRead, type Scoped, type ScopedRead } from "../../../db/scoped.ts";
import { withWrite, type WriteDeps } from "../../../db/withWrite.ts";
import { AppError } from "../../../errors.ts";
import { op, type WorkspaceAccess } from "../../workspaces/index.ts";
import { lockDbPage } from "../schema/locks.ts";
import { bumpCollectionVersion } from "../schema/templates-version.ts";
import { loadCollectionSchema, toRow, type CollectionSchema } from "../schema/read.ts";
import {
  computeOverwrote,
  mergeProps,
  parsePropVersions,
  parseStoredProps,
  stampPropVersions,
} from "./lww.ts";
import { assertImportTimes, assertNotFuture } from "./import-times.ts";
import { positionForMove } from "./move.ts";
import { assertRowFiles, touchesFiles } from "./row-files.ts";
import { checkRowPeople } from "./row-people.ts";
import { assertRowRelations, enqueueRelationSync, type RelationGrants } from "./row-relations.ts";
import { attachRollups } from "./rollups.ts";
import { findRowRefs, grantsFor, relatedRows, withRelated } from "./related.ts";
import { enqueueDeriveBlocks } from "../pages/duplicate-helpers.ts";
import {
  getRow,
  insertRow,
  isTemplatePage,
  listRowPositions,
  listRows,
  lockRow,
  updateRow,
  type StoredRowRecord,
} from "./repo.ts";
import { copyTemplateBody, loadRowTemplate, templatedProps } from "./from-template.ts";

const ROW_MAX_BYTES = 262_144;
const TITLE_MAX_LEN = 2_000;

export type RowServiceDeps = {
  write: WriteDeps;
  db: { orm: NodePgDatabase };
  access: WorkspaceAccess;
  now: () => Date;
  newId: () => string;
  /** Stores a template's live (not yet saved) edits before it is copied; unset where no collab server runs. */
  flushDocs?: (pageIds: readonly PageId[]) => Promise<void>;
};

export type ListRowsInput = RowsQuery & { collectionId: CollectionId };
export type CreateRowInput = CreateRowBody & {
  collectionId: CollectionId;
  /** Importer only (`CreateRowBody` is strict, so HTTP cannot send it): keeps the source's instants. */
  importTimes?: { createdAt: Date; updatedAt: Date };
  /** Importer only, as above: nobody is told they were assigned. */
  silent?: boolean;
};
export type PatchRowInput = PatchRowBody & {
  rowId: RowId;
  ifMatch?: number;
  /** Importer only, as for `importTimes`: the write keeps the source's last-edited instant. */
  importUpdatedAt?: Date;
  /** MCP only: relation values keep held pages the agent was never shown (trashed ones). */
  keepHidden?: boolean;
  /** Importer only, as for `CreateRowInput.silent`. */
  silent?: boolean;
};

function userActor(ctx: ServiceCtx): Actor {
  if (ctx.actor.kind === "system") throw new AppError("FORBIDDEN");
  return ctx.actor;
}

function userOnly<I, O>(
  run: (ctx: ServiceCtx, input: I, facts: AccessFacts) => Promise<O>,
): (ctx: ServiceCtx, input: I, facts: AccessFacts) => Promise<O> {
  return async (ctx, input, facts) => {
    userActor(ctx);
    return run(ctx, input, facts);
  };
}

async function collectionFacts(
  deps: RowServiceDeps,
  ctx: ServiceCtx,
  collectionId: CollectionId,
): Promise<AccessFacts> {
  const actor = userActor(ctx);
  const schema = await loadCollectionSchema(scopedRead(deps.db.orm, ctx.workspaceId), collectionId);
  if (schema === null || schema.trashedAt !== null) throw new AppError("NOT_FOUND");
  const facts = await deps.access.accessFacts(subjectOf(ctx), schema.teamId);
  if (facts.membership !== null && !can(actor, "page.read", facts)) throw new AppError("NOT_FOUND");
  return facts;
}

async function rowFacts(deps: RowServiceDeps, ctx: ServiceCtx, rowId: RowId): Promise<AccessFacts> {
  userActor(ctx);
  const row = await getRow(scopedRead(deps.db.orm, ctx.workspaceId), rowId);
  if (row === null || row.trashedAt !== null || row.collectionId === null) {
    throw new AppError("NOT_FOUND");
  }
  return collectionFacts(deps, ctx, CollectionId.parse(row.collectionId));
}

function validateProps(
  schema: CollectionSchema,
  rawProps: Record<string, unknown>,
): Record<PropertyId, PropertyValue | null> {
  const byId = new Map<PropertyId, PropertyDefParsed>(schema.properties.map((p) => [p.id, p]));
  const out: Record<PropertyId, PropertyValue | null> = {};
  for (const [rawKey, rawVal] of Object.entries(rawProps)) {
    const parsedKey = PropertyId.safeParse(rawKey);
    if (!parsedKey.success) {
      throw new AppError("VALIDATION_FAILED", `Unknown property ${rawKey}`, { reason: "UNKNOWN_PROPERTY" });
    }
    const def = byId.get(parsedKey.data);
    if (def === undefined) {
      throw new AppError("VALIDATION_FAILED", `Unknown or deleted property ${rawKey}`, { reason: "UNKNOWN_PROPERTY" });
    }
    // Also for null: it would stamp a prop version and emit a `row.updated` that changed nothing.
    if (isComputedPropertyType(def.type)) {
      throw new AppError("VALIDATION_FAILED", "a computed property has no writable value", {
        reason: "FORMULA_NOT_WRITABLE",
      });
    }
    const check = validatePropertyValue(def, rawVal);
    if (!check.ok) throw new AppError("VALIDATION_FAILED", check.message, { reason: check.reason });
    out[parsedKey.data] = check.value;
  }
  return out;
}

function extractTitle(schema: CollectionSchema, props: Record<PropertyId, PropertyValue>): string {
  if (schema.titlePropertyId === null) return "";
  const val = props[schema.titlePropertyId];
  return val === undefined ? "" : textFromValue(val).slice(0, TITLE_MAX_LEN);
}

function assertRowSize(props: Record<PropertyId, PropertyValue>): void {
  if (Buffer.byteLength(JSON.stringify(props), "utf8") > ROW_MAX_BYTES) {
    throw new AppError("VALIDATION_FAILED", "Row properties exceed 256 KiB", { reason: "ROW_TOO_LARGE" });
  }
}

function positionForCreate(
  siblings: ReadonlyArray<{ id: RowId; position: string }>,
  afterRowId: RowId | null | undefined,
): string {
  if (afterRowId === undefined) return keyBetween(siblings.at(-1)?.position ?? null, null);
  if (afterRowId === null) return keyBetween(null, siblings[0]?.position ?? null);
  const index = siblings.findIndex((s) => s.id === afterRowId);
  const after = siblings[index];
  if (after === undefined) {
    throw new AppError("VALIDATION_FAILED", "afterRowId is not a live row in this collection", { reason: "BAD_ANCHOR" });
  }
  const next = siblings.slice(index + 1).find((s) => s.position > after.position);
  return keyBetween(after.position, next?.position ?? null);
}

type CreateTxArgs = { s: Scoped; input: CreateRowInput; grants: RelationGrants };

async function createInTx(
  deps: RowServiceDeps,
  ctx: ServiceCtx,
  args: CreateTxArgs,
): Promise<{ result: CreateRowResponse; rowId: RowId; teamId: CollectionSchema["teamId"]; event: ReturnType<typeof storedRowCreated> }> {
  const { s, input, grants } = args;
  assertImportTimes(input.importTimes, ctx.now);
  // Lock order: DB page FOR SHARE -> collections FOR SHARE.
  await lockDbPage(s, input.collectionId, "share");
  const schema = await loadCollectionSchema(s, input.collectionId, { lock: "share" });
  if (schema === null || schema.trashedAt !== null) throw new AppError("NOT_FOUND");

  const template = input.templateId === undefined ? null : await loadRowTemplate(s, input.collectionId, input.templateId);
  const requested = validateProps(schema, input.props ?? {});
  const validated = await assertRowRelations(s, { schema, values: requested, stored: {}, grants });
  const rowId = RowId.parse(deps.newId());
  await assertRowFiles(s, { schema, rowId, values: validated, stored: {} });
  const actor = userActor(ctx).userId;
  const quiet = input.importTimes !== undefined || input.silent === true;
  await checkRowPeople(deps.write.jobs, { s, ctx, actorId: actor, rowId, write: { schema, values: validated, stored: {} }, quiet });
  // A template's value beats the property's status default; an explicit value beats both.
  const fromTemplate = template === null ? {} : { ...validateProps(schema, statusDefaults(schema.properties)), ...templatedProps(template, schema) };
  const initialProps = mergeProps(fromTemplate, validated);
  assertRowSize(initialProps);
  await enqueueRelationSync({ s, jobs: deps.write.jobs, rowId, grants }, { schema, values: initialProps, stored: {} });

  const siblings = await listRowPositions(s, input.collectionId);
  const position = positionForCreate(siblings, input.afterRowId);
  const keys = Object.keys(initialProps).map((k) => PropertyId.parse(k));
  const propVersions = stampPropVersions({}, keys, { version: 1, actor });

  const raw = await insertRow(s, {
    id: rowId,
    collectionId: input.collectionId,
    title: extractTitle(schema, initialProps),
    properties: initialProps,
    propVersions,
    position,
    createdBy: actor,
    ...(template === null ? {} : { template: template.format }),
    ...input.importTimes,
    at: ctx.now,
  });
  if (template !== null) {
    await copyTemplateBody(s, { actorUserId: actor, at: ctx.now, newId: deps.newId, jobs: deps.write.jobs }, { templateId: template.id, rowId });
  }
  const row = toRow(raw, schema);
  const event = storedRowCreated(schema.teamId, { collectionId: input.collectionId, rowId, version: row.version, row });
  return { result: { row }, rowId, teamId: schema.teamId, event };
}

type PatchedRow = {
  result: PatchRowResponse;
  teamId: CollectionSchema["teamId"];
  event: ReturnType<typeof storedRowUpdated>;
  changedKeys: PropertyId[];
};

type LockedPatch = {
  jobs: WriteDeps["jobs"];
  grants: RelationGrants;
  isTemplate: boolean;
  s: Scoped;
  input: PatchRowInput;
  schema: CollectionSchema;
  locked: StoredRowRecord;
  actor: UserId;
};

/** A move with no values: only the position (and `version`) change. */
function isPureMove(input: PatchRowInput): boolean {
  return input.move !== undefined && Object.keys(input.props ?? {}).length === 0;
}

async function movedPosition(s: Scoped, schema: CollectionSchema, { rowId, move }: PatchRowInput) {
  return move === undefined ? null : positionForMove(s, schema.id, { movingId: rowId, move });
}

async function applyMove(ctx: ServiceCtx, { s, input, schema, actor }: LockedPatch): Promise<PatchedRow> {
  const position = await movedPosition(s, schema, input);
  const updated = await updateRow(s, input.rowId, {
    ...(position === null ? {} : { position }),
    touch: false,
    updatedBy: actor,
    at: ctx.now,
  });
  const row = toRow(updated, schema);
  const event = storedRowMoved(schema.teamId, {
    collectionId: schema.id,
    rowId: input.rowId,
    version: row.version,
    position: row.position,
  });
  return { result: { row, version: row.version, overwrote: [] }, teamId: schema.teamId, event, changedKeys: [] };
}

async function applyValues(ctx: ServiceCtx, { jobs, grants, s, input, schema, locked, actor, isTemplate }: LockedPatch): Promise<PatchedRow> {
  assertNotFuture(input.importUpdatedAt, ctx.now);
  const stored = parseStoredProps(locked.properties);
  const asked = validateProps(schema, input.props ?? {});
  const validated = await assertRowRelations(s, { schema, values: asked, stored, grants, keepHidden: input.keepHidden });
  const changedKeys = Object.keys(validated).map((k) => PropertyId.parse(k));
  const beforePv = parsePropVersions(locked.propVersions);
  const overwrote = computeOverwrote(beforePv, changedKeys, { ifMatch: input.ifMatch, actor });
  await assertRowFiles(s, { schema, rowId: input.rowId, values: validated, stored: locked.properties });
  // Templates are not rows, and imports notify nobody.
  const quiet = isTemplate || input.importUpdatedAt !== undefined || input.silent === true;
  await checkRowPeople(jobs, { s, ctx, actorId: actor, rowId: input.rowId, write: { schema, values: validated, stored }, quiet });
  const nextProps = mergeProps(stored, validated);
  assertRowSize(nextProps);
  if (!isTemplate) await enqueueRelationSync({ s, jobs, rowId: input.rowId, grants }, { schema, values: validated, stored });
  // Derive owns the page's file references, the ones its properties name included.
  if (touchesFiles(schema, changedKeys)) await enqueueDeriveBlocks(s, jobs, PageId.parse(input.rowId));

  const newVersion = locked.version + 1;
  const nextPv = stampPropVersions(beforePv, changedKeys, { version: newVersion, actor });
  const titleUpdate =
    schema.titlePropertyId !== null && changedKeys.includes(schema.titlePropertyId)
      ? extractTitle(schema, nextProps)
      : undefined;
  const position = await movedPosition(s, schema, input);

  const updatedRaw = await updateRow(s, input.rowId, {
    ...(titleUpdate === undefined ? {} : { title: titleUpdate }),
    ...(position === null ? {} : { position }),
    properties: nextProps,
    propVersions: nextPv,
    touch: true,
    updatedBy: actor,
    at: input.importUpdatedAt ?? ctx.now,
  });
  const row = toRow(updatedRaw, schema);
  const event = storedRowUpdated(schema.teamId, {
    collectionId: schema.id,
    rowId: input.rowId,
    version: row.version,
    changed: validated,
    ...(position === null ? {} : { position }),
  });
  return { result: { row, version: row.version, overwrote }, teamId: schema.teamId, event, changedKeys };
}

type PatchTarget = { input: PatchRowInput; isTemplate: boolean; jobs: WriteDeps["jobs"]; grants: RelationGrants };

/** A database template has no place among the rows, so it cannot be moved. */
function assertMovable({ input, isTemplate }: PatchTarget): void {
  if (isTemplate && input.move !== undefined) throw new AppError("INVALID_PARENT");
}

async function patchInTx(ctx: ServiceCtx, s: Scoped, { input, isTemplate, jobs, grants }: PatchTarget): Promise<PatchedRow> {
  const preRead = await getRow(s, input.rowId);
  if (preRead === null || preRead.trashedAt !== null || preRead.collectionId === null) {
    throw new AppError("NOT_FOUND");
  }
  const collectionId = CollectionId.parse(preRead.collectionId);
  // Lock order: DB page FOR SHARE -> collections FOR SHARE -> row FOR UPDATE.
  await lockDbPage(s, collectionId, "share");
  // A template write bumps the collection's version, so it takes that lock exclusively up front.
  const schema = await loadCollectionSchema(s, collectionId, { lock: isTemplate ? "update" : "share" });
  if (schema === null || schema.trashedAt !== null) throw new AppError("NOT_FOUND");
  assertMovable({ input, isTemplate, jobs, grants });
  const locked = await lockRow(s, input.rowId);
  if (locked === null || locked.trashedAt !== null || locked.collectionId !== collectionId) {
    throw new AppError("NOT_FOUND");
  }
  const args = { jobs, grants, s, input, schema, locked, isTemplate, actor: userActor(ctx).userId };
  return isPureMove(input) ? applyMove(ctx, args) : applyValues(ctx, args);
}

async function replayRow(s: Scoped, rowId: RowId): Promise<CreateRowResponse> {
  const row = await getRow(s, rowId);
  if (row === null || row.collectionId === null) throw new AppError("NOT_FOUND");
  const schema = await loadCollectionSchema(s, CollectionId.parse(row.collectionId));
  if (schema === null) throw new AppError("NOT_FOUND");
  return { row: toRow(row, schema) };
}

/** A move that names no neighbour and changes no value has nothing to write. */
function isNoopMove(input: PatchRowInput): boolean {
  return isPureMove(input) && input.move?.afterRowId === null && input.move.beforeRowId === null;
}

async function unchangedRow(s: ScopedRead, rowId: RowId): Promise<PatchRowResponse> {
  const stored = await getRow(s, rowId);
  if (stored === null || stored.trashedAt !== null || stored.collectionId === null) throw new AppError("NOT_FOUND");
  const schema = await loadCollectionSchema(s, CollectionId.parse(stored.collectionId));
  if (schema === null || schema.trashedAt !== null) throw new AppError("NOT_FOUND");
  const row = toRow(stored, schema);
  return { row, version: row.version, overwrote: [] };
}

function listOp(deps: RowServiceDeps) {
  return op(
    "page.read",
    (ctx, input: ListRowsInput) => collectionFacts(deps, ctx, input.collectionId),
    userOnly(async (ctx, input): Promise<RowsPage> => {
      const read = scopedRead(deps.db.orm, ctx.workspaceId);
      const schema = await loadCollectionSchema(read, input.collectionId);
      if (schema === null || schema.trashedAt !== null) throw new AppError("NOT_FOUND");
      const page = await listRows(read, input.collectionId, {
        ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
        limit: input.limit,
        ...(input.ids === undefined ? {} : { ids: input.ids }),
        includeTrashed: input.includeTrashed === "true",
      });
      const rows = await attachRollups(deps, ctx, { read, schema, rows: page.rows.map((r) => toRow(r, schema)) });
      const related = await relatedRows(deps, ctx, { read, schema, rows });
      return { rows, nextCursor: page.nextCursor, truncated: page.truncated, ...(related.length === 0 ? {} : { related }) };
    }),
  );
}

function createOp(deps: RowServiceDeps) {
  return op(
    "page.create",
    (ctx, input: CreateRowInput) => collectionFacts(deps, ctx, input.collectionId),
    userOnly(async (ctx, input) => {
      // Before the write transaction: a store takes its own `page_docs` row lock.
      if (input.templateId !== undefined) await deps.flushDocs?.([input.templateId]);
      const grants = await grantsFor(deps, ctx, { collectionId: input.collectionId, props: input.props });
      const result = await withWrite(deps.write, ctx, {
        intent: { verb: "row.create", targetType: "row" },
        run: async (tx, s) => {
          const created = await createInTx(deps, ctx, { s, input, grants });
          await deps.write.jobs.enqueue(tx, "derive-row-search", {
            v: 1,
            workspaceId: ctx.workspaceId,
            rowIds: [created.rowId],
          });
          return {
            result: created.result,
            activity: {
              verb: "row.create",
              targetType: "row",
              targetId: created.rowId,
              teamId: created.teamId,
              event: created.event,
            },
          };
        },
        replay: async (_tx, s, prior) => replayRow(s, RowId.parse(prior.targetId)),
      });
      return withRelated(deps, ctx, result);
    }),
  );
}

async function templatesChangedEvent(ctx: ServiceCtx, s: Scoped, patched: PatchedRow) {
  const { collectionId } = patched.result.row;
  const version = await bumpCollectionVersion(s, collectionId, ctx.now);
  return storedCollectionTemplatesChanged(patched.teamId, { collectionId, version });
}

function patchOp(deps: RowServiceDeps) {
  return op(
    "page.update",
    (ctx, input: PatchRowInput) => rowFacts(deps, ctx, input.rowId),
    userOnly(async (ctx, input) => {
      const read = scopedRead(deps.db.orm, ctx.workspaceId);
      const isTemplate = await isTemplatePage(read, input.rowId);
      if (isNoopMove(input) && !isTemplate) return withRelated(deps, ctx, await unchangedRow(read, input.rowId));
      // `row.move` is not notifiable and a move leaves search text alone. A template is not a row: its writes
      // never notify, and clients hear `collection.templates_changed` instead of a row event.
      const verb = isTemplate ? "template.update" : isPureMove(input) ? "row.move" : "row.update";
      const targetType = isTemplate ? "template" : "row";
      const current = await getRow(read, input.rowId);
      const grants = current?.collectionId == null ? new Map() : await grantsFor(deps, ctx, { collectionId: CollectionId.parse(current.collectionId), props: input.props });
      const result = await withWrite(deps.write, ctx, {
        intent: { verb, targetType, targetId: input.rowId },
        run: async (tx, s) => {
          const patched = await patchInTx(ctx, s, { input, isTemplate, jobs: deps.write.jobs, grants });
          const event = isTemplate ? await templatesChangedEvent(ctx, s, patched) : patched.event;
          if (verb === "row.update") {
            await deps.write.jobs.enqueue(tx, "derive-row-search", {
              v: 1,
              workspaceId: ctx.workspaceId,
              rowIds: [input.rowId],
            });
          }
          return {
            result: patched.result,
            activity: {
              verb,
              targetType,
              targetId: input.rowId,
              teamId: patched.teamId,
              event,
              ...(verb === "row.update" ? { diff: { v: 1, changed: patched.changedKeys } } : {}),
            },
          };
        },
        replay: async (_tx, s, prior) => {
          const { row } = await replayRow(s, RowId.parse(prior.targetId));
          return { row, version: row.version, overwrote: [] };
        },
      });
      return withRelated(deps, ctx, result);
    }),
  );
}

export type RowRefsInput = RowRefsQuery & { collectionId: CollectionId };

function refsOp(deps: RowServiceDeps) {
  return op(
    "page.read",
    (ctx, input: RowRefsInput) => collectionFacts(deps, ctx, input.collectionId),
    userOnly(async (ctx, input): Promise<RowRefsResponse> => {
      const read = scopedRead(deps.db.orm, ctx.workspaceId);
      return { refs: await findRowRefs(read, { collectionId: input.collectionId, q: input.q ?? "", limit: input.limit }) };
    }),
  );
}

/** Database rows service; every member is an `op` (`assertEveryMethodIsOp`). */
export function createRowService(deps: RowServiceDeps) {
  return { list: listOp(deps), create: createOp(deps), patch: patchOp(deps), refs: refsOp(deps) };
}

export type RowService = ReturnType<typeof createRowService>;
