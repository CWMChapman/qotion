import { and, asc, eq, gt, isNull } from "drizzle-orm";
import {
  CollectionId,
  PropertyDef,
  PropertyId,
  RowId,
  storedPropertyCreated,
  storedPropertyDeleted,
  storedPropertyUpdated,
  type RelationPairV1,
  type WorkspaceId,
} from "@tn/core/contracts";
import { keysBetween, relatedOf } from "@tn/core/domain";
import type { ServiceCtx } from "../../../db/ctx.ts";
import { embedJobCtx } from "../embeds/job-ctx.ts";
import { scopedRead, type Scoped } from "../../../db/scoped.ts";
import { withWrite, type ActivityInput } from "../../../db/withWrite.ts";
import { pages } from "../pages/tables.ts";
import { lockCollection, lockDbPage } from "../schema/locks.ts";
import { loadCollectionSchema, type CollectionSchema } from "../schema/read.ts";
import { mutualPair, writeRelationValue, type RelationSide, type RelationSyncDeps } from "../rows/relation-sync.ts";
import { parseStoredProps } from "../rows/lww.ts";
import { countLive, getProperty, insertProperty, listLivePositions, softDelete, touchCollection, updateProperty } from "./repo.ts";

// The reverse property of a two-way relation, created (with its values) or removed after the write that asked.

const MAX_PROPERTIES = 200;
const BATCH = 200;

type RelationDef = Extract<PropertyDef, { type: "relation" }>;
type Source = { collectionId: CollectionId; def: RelationDef; title: string };

async function loadSource(deps: RelationSyncDeps, payload: RelationPairV1, includeDeleted: boolean): Promise<Source | null> {
  const read = scopedRead(deps.db.orm, payload.workspaceId);
  const found = await getProperty(read, payload.propertyId, { includeDeleted });
  if (found === null || found.def.type !== "relation") return null;
  const schema = await loadCollectionSchema(read, found.collectionId);
  return schema === null ? null : { collectionId: found.collectionId, def: found.def, title: schema.title };
}

function reverseName(title: string, schema: CollectionSchema): string {
  const base = (title.trim() || "Related").slice(0, 90);
  const taken = new Set(schema.properties.map((p) => p.name.trim().toLowerCase()));
  let name = base;
  for (let i = 1; taken.has(name.toLowerCase()); i += 1) name = `${base} (${i})`;
  return name;
}

/**
 * The reverse property of this job; `nextCtx` writes as the user who asked for it. A view's mutation id is the same
 * on every attempt of the job, so a retry replays the views already written (a column hidden since stays hidden).
 */
export type ReverseCreated = { collectionId: CollectionId; propertyId: PropertyId; nextCtx: (viewId?: string) => ServiceCtx };

function reverseCreated({ deps, payload, source }: Env, key: string): ReverseCreated {
  const { workspaceId, actorId, pairPropertyId: propertyId } = payload;
  const nextCtx = (viewId?: string): ServiceCtx => ({
    ...embedJobCtx({ workspaceId, requestId: `relation-pair:${propertyId}`, now: deps.now(), newId: deps.newId }),
    actor: { kind: "user", userId: actorId },
    ...(viewId === undefined ? {} : { clientMutationId: `${key}:show:${viewId}` }),
  });
  return { collectionId: source.def.config.targetCollectionId, propertyId, nextCtx };
}

type Env = { deps: RelationSyncDeps; ctx: ServiceCtx; payload: RelationPairV1; source: Source };

type Written = Omit<ActivityInput, "workspaceId">;

type ReverseWrite = {
  verb: "property.create" | "property.delete";
  /** Returns null when there is nothing to do. */
  run: (s: Scoped, schema: CollectionSchema) => Promise<Written | null>;
  /** Told the stored event name when an earlier attempt of this job already committed the write. */
  onReplay?: (event: string | undefined) => void;
};

/** One workspace write on the reverse property. */
async function onReverse(env: Env, { verb, run, onReplay }: ReverseWrite): Promise<void> {
  const { deps, ctx, payload, source } = env;
  const target = source.def.config.targetCollectionId;
  const nothing = new Error("nothing to write");
  try {
    await withWrite<null>(deps.write, ctx, {
      intent: { verb, targetType: "property", targetId: payload.pairPropertyId },
      run: async (_tx, s) => {
        await lockDbPage(s, target, "update");
        await lockCollection(s, target, "update");
        const schema = await loadCollectionSchema(s, target);
        const activity = schema === null || schema.trashedAt !== null ? null : await run(s, schema);
        if (activity === null) throw nothing;
        return { result: null, activity };
      },
      replay: async (_tx, _s, prior) => {
        onReplay?.(prior.event?.event);
        return null;
      },
    });
  } catch (err) {
    if (err !== nothing) throw err;
  }
}

const activityOf = (env: Env, schema: CollectionSchema, { verb, event }: Pick<ActivityInput, "verb" | "event">): Written => ({
  verb,
  targetType: "property",
  targetId: env.payload.pairPropertyId,
  teamId: schema.teamId,
  event,
  diff: { v: 1, after: env.payload.pairPropertyId },
});

/**
 * Creates the reverse property, or points an existing one back at the source.
 * Returns whether this job created one, in this attempt or an earlier one.
 */
async function ensureReverse(env: Env): Promise<boolean> {
  const { deps, ctx, payload, source } = env;
  let created = false;
  const onReplay = (event: string | undefined): void => void (created = event === "property.created");
  const run: ReverseWrite["run"] = async (s, schema) => {
    const existing = await getProperty(s, payload.pairPropertyId, { includeDeleted: true });
    const back = { propertyId: payload.propertyId };
    const collectionId = schema.id;
    if (existing === null) {
      if ((await countLive(s, collectionId)) >= MAX_PROPERTIES) return null;
      const def = PropertyDef.parse({ v: 1, id: payload.pairPropertyId, name: reverseName(source.title, schema), type: "relation", config: { targetCollectionId: source.collectionId, limit: "no_limit", pair: back } });
      const position = keysBetween((await listLivePositions(s, collectionId)).at(-1) ?? null, null, 1)[0] ?? "";
      const property = await insertProperty(s, { id: payload.pairPropertyId, collectionId, def, position });
      const collectionVersion = await touchCollection(s, collectionId, { at: ctx.now });
      const event = storedPropertyCreated(schema.teamId, { collectionId, propertyId: payload.pairPropertyId, version: property.version, collectionVersion, property, valuesConverted: false });
      created = true;
      return activityOf(env, schema, { verb: "property.create", event });
    }
    const def = existing.def;
    if (existing.deletedAt !== null || def.type !== "relation" || def.config.pair?.propertyId === payload.propertyId) return null;
    const next = PropertyDef.parse({ ...def, config: { ...def.config, pair: back } });
    const property = await updateProperty(s, { id: def.id, def: next, expectedVersion: existing.version });
    const collectionVersion = await touchCollection(s, collectionId, { at: deps.now() });
    const event = storedPropertyUpdated(schema.teamId, { collectionId, propertyId: def.id, version: property.version, collectionVersion, property, valuesConverted: false });
    return activityOf(env, schema, { verb: "property.create", event });
  };
  await onReverse(env, { verb: "property.create", run, onReplay });
  return created;
}

type SourceRow = { id: string; properties: unknown };

async function sourceRows(env: Env, after: string | null): Promise<SourceRow[]> {
  const { deps, payload, source } = env;
  return deps.db.orm
    .select({ id: pages.id, properties: pages.properties })
    .from(pages)
    .where(
      and(
        eq(pages.workspaceId, payload.workspaceId),
        eq(pages.collectionId, source.collectionId),
        eq(pages.parentType, "collection"),
        isNull(pages.trashedAt),
        after === null ? undefined : gt(pages.id, after),
      ),
    )
    .orderBy(asc(pages.id))
    .limit(BATCH);
}

/** Adds each source row to the reverse value of the rows it already links (set-add, so it can run again). */
async function backfill(env: Env, reverse: RelationSide, key: string): Promise<void> {
  const workspaceId: WorkspaceId = env.payload.workspaceId;
  let after: string | null = null;
  for (;;) {
    const rows: SourceRow[] = await sourceRows(env, after);
    const wanted = new Map<RowId, RowId[]>();
    for (const row of rows) {
      for (const target of relatedOf(parseStoredProps(row.properties)[env.source.def.id])) {
        wanted.set(target, [...(wanted.get(target) ?? []), RowId.parse(row.id)]);
      }
    }
    for (const [rowId, sources] of wanted) {
      const next = (held: readonly RowId[]) => {
        const all = [...held, ...sources.filter((id) => !held.includes(id))];
        if (reverse.def.config.limit !== "one") return all;
        // A page it already holds from these sources stays, so a replay never flips it.
        const kept = held.find((id) => sources.includes(id));
        return kept === undefined ? all.slice(-1) : [kept];
      };
      await writeRelationValue(env.deps, { workspaceId, side: reverse, rowId, key: `${key}:${rowId}:${rows[0]?.id}`, next });
    }
    after = rows.at(-1)?.id ?? null;
    if (rows.length < BATCH) return;
  }
}

async function removeReverse(env: Env): Promise<void> {
  const { ctx, payload, source } = env;
  if (source.def.config.pair?.propertyId === payload.pairPropertyId) return;
  const run: ReverseWrite["run"] = async (s, schema) => {
    const existing = await getProperty(s, payload.pairPropertyId);
    if (existing === null || existing.collectionId !== schema.id || existing.def.type !== "relation") return null;
    if (existing.def.config.pair?.propertyId !== payload.propertyId) return null;
    await softDelete(s, PropertyId.parse(payload.pairPropertyId), ctx.now);
    const collectionVersion = await touchCollection(s, schema.id, { at: ctx.now });
    const event = storedPropertyDeleted(schema.teamId, { collectionId: schema.id, propertyId: payload.pairPropertyId, collectionVersion });
    return activityOf(env, schema, { verb: "property.delete", event });
  };
  await onReverse(env, { verb: "property.delete", run });
}

export function createRelationPairHandler(deps: RelationSyncDeps, onReverseCreated?: (created: ReverseCreated) => Promise<void>) {
  return async (payload: RelationPairV1, meta: { jobId: string }): Promise<void> => {
    const key = `relation-pair:${meta.jobId}`;
    // Turning two-way off still applies when the source itself was deleted right after.
    const source = await loadSource(deps, payload, payload.mode === "remove");
    if (source === null) return;
    const ctx = { ...embedJobCtx({ workspaceId: payload.workspaceId, requestId: key, now: deps.now(), newId: deps.newId }), clientMutationId: key };
    const env = { deps, ctx, payload, source };
    if (payload.mode === "remove") return removeReverse(env);
    if (source.def.config.pair?.propertyId !== payload.pairPropertyId) return;
    const created = await ensureReverse(env);
    const pair = await mutualPair(scopedRead(deps.db.orm, payload.workspaceId), payload.propertyId);
    if (pair === null) return;
    // Not for a reverse property removed since the attempt that made it.
    if (created) await onReverseCreated?.(reverseCreated(env, key));
    await backfill(env, pair.reverse, key);
  };
}
