import { and, eq, isNull } from "drizzle-orm";
import {
  CollectionId,
  MAX_RELATED,
  PageId,
  PropertyId,
  RowId,
  UserId,
  parsePropertyDef,
  storedRowUpdated,
  type PropertyDefParsed,
  type PropertyValue,
  type RelationSyncV1,
  type WorkspaceId,
} from "@tn/core/contracts";
import { relatedOf } from "@tn/core/domain";
import { embedJobCtx } from "../embeds/job-ctx.ts";
import { scopedRead, type Scoped, type ScopedRead } from "../../../db/scoped.ts";
import { withWrite, type WriteDeps } from "../../../db/withWrite.ts";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { lockDbPage } from "../schema/locks.ts";
import { loadCollectionSchema } from "../schema/read.ts";
import { collectionProperties } from "../schema/tables.ts";
import { getRow, lockRow, updateRow } from "./repo.ts";
import type { RelationGrants } from "./row-relations.ts";
import { mergeProps, parsePropVersions, parseStoredProps, stampPropVersions } from "./lww.ts";

// Mirrors a two-way relation. State-based: for a (source row, target row) pair it makes the reverse value agree
// with what the source row holds NOW, so replays, retries and out-of-order jobs converge.

export type RelationSyncDeps = { write: WriteDeps; db: { orm: NodePgDatabase }; now: () => Date; newId: () => string };

type RelationDef = Extract<PropertyDefParsed, { type: "relation" }>;
export type RelationSide = { collectionId: CollectionId; def: RelationDef };

/** Who a mirrored value is stamped as: nobody, so no person is credited with (or excused for) the write. */
const MIRROR = UserId.parse("00000000-0000-0000-0000-000000000000");

/** A live relation property and its database, or null. */
export async function relationSide(read: ScopedRead, propertyId: PropertyId): Promise<RelationSide | null> {
  const [row] = await read.orm
    .select({ collectionId: collectionProperties.collectionId, def: collectionProperties.def })
    .from(collectionProperties)
    .where(and(eq(collectionProperties.workspaceId, read.workspaceId), eq(collectionProperties.id, propertyId), isNull(collectionProperties.deletedAt)))
    .limit(1);
  if (row === undefined) return null;
  const def = parsePropertyDef(row.def);
  return def.type === "relation" ? { collectionId: CollectionId.parse(row.collectionId), def } : null;
}

/** Writes one row's reverse value: `ids` is computed from its current one. Returns the ids it dropped. */
export async function writeRelationValue(
  deps: RelationSyncDeps,
  o: { workspaceId: WorkspaceId; side: RelationSide; rowId: RowId; key: string; next: (held: readonly RowId[]) => RowId[] },
): Promise<RowId[]> {
  const { side, rowId, workspaceId } = o;
  const read = scopedRead(deps.db.orm, workspaceId);
  const seen = await getRow(read, rowId);
  if (seen === null || seen.trashedAt !== null || seen.collectionId !== side.collectionId) return [];
  const before = relatedOf(parseStoredProps(seen.properties)[side.def.id]);
  if (JSON.stringify(o.next(before)) === JSON.stringify(before)) return [];
  const ctx = { ...embedJobCtx({ workspaceId, requestId: o.key, now: deps.now(), newId: deps.newId }), clientMutationId: o.key };
  return withWrite<RowId[]>(deps.write, ctx, {
    intent: { verb: "row.update", targetType: "row", targetId: rowId },
    run: async (_tx, s: Scoped) => {
      await lockDbPage(s, side.collectionId, "share");
      const schema = await loadCollectionSchema(s, side.collectionId, { lock: "share" });
      const locked = schema === null ? null : await lockRow(s, rowId);
      if (schema === null || locked === null) throw new Error("relation target vanished");
      const stored = parseStoredProps(locked.properties);
      const held = relatedOf(stored[side.def.id]);
      const ids = o.next(held).slice(0, MAX_RELATED);
      const changed: Record<PropertyId, PropertyValue | null> = { [side.def.id]: ids.length === 0 ? null : ids };
      const version = locked.version + 1;
      const author = UserId.parse(locked.createdBy);
      const updated = await updateRow(s, rowId, {
        properties: mergeProps(stored, changed),
        propVersions: stampPropVersions(parsePropVersions(locked.propVersions), [side.def.id], { version, actor: MIRROR }),
        // Not an edit by anyone: "Last edited" stays.
        touch: false,
        updatedBy: author,
        at: ctx.now,
      });
      return {
        result: held.filter((id) => !ids.includes(id)),
        activity: {
          verb: "row.update",
          targetType: "row",
          targetId: rowId,
          teamId: schema.teamId,
          event: storedRowUpdated(schema.teamId, { collectionId: side.collectionId, rowId, version: updated.version, changed }),
          diff: { v: 1, changed: [side.def.id] },
        },
      };
    },
    replay: async () => [],
  });
}

type Reconcile = { workspaceId: WorkspaceId; source: RelationSide; reverse: RelationSide; key: string };

/** Makes `targetId`'s reverse value contain `sourceId` exactly when the source row links the target. */
async function reconcile(deps: RelationSyncDeps, r: Reconcile, [sourceId, targetId]: readonly [RowId, RowId]): Promise<void> {
  const source = await getRow(scopedRead(deps.db.orm, r.workspaceId), sourceId);
  if (source === null || source.collectionId !== r.source.collectionId) return;
  const wanted = relatedOf(parseStoredProps(source.properties)[r.source.def.id]).includes(targetId);
  const one = r.reverse.def.config.limit === "one";
  const dropped = await writeRelationValue(deps, {
    workspaceId: r.workspaceId,
    side: r.reverse,
    rowId: targetId,
    key: `${r.key}:${targetId}:${sourceId}`,
    next: (held) => {
      if (!wanted) return held.filter((id) => id !== sourceId);
      if (held.includes(sourceId)) return [...held];
      return one ? [sourceId] : [...held, sourceId];
    },
  });
  // A one-page reverse side took the link over: the page that held it stops linking the target.
  for (const other of dropped.filter((id) => wanted && id !== sourceId)) {
    await writeRelationValue(deps, {
      workspaceId: r.workspaceId,
      side: r.source,
      rowId: other,
      key: `${r.key}:${targetId}:${other}:drop`,
      next: (held) => held.filter((id) => id !== targetId),
    });
  }
}

/** The two live sides of a two-way relation, only while each names the other. */
export async function mutualPair(read: ScopedRead, propertyId: PropertyId): Promise<{ source: RelationSide; reverse: RelationSide } | null> {
  const source = await relationSide(read, propertyId);
  if (source === null || source.def.config.pair === null) return null;
  const reverse = await relationSide(read, source.def.config.pair.propertyId);
  if (reverse?.def.config.pair?.propertyId !== propertyId || reverse.collectionId !== source.def.config.targetCollectionId) return null;
  return { source, reverse };
}

export function createRelationSyncHandler(deps: RelationSyncDeps) {
  return async (payload: RelationSyncV1, meta: { jobId: string }): Promise<void> => {
    const pair = await mutualPair(scopedRead(deps.db.orm, payload.workspaceId), payload.propertyId);
    if (pair === null) return;
    const r = { workspaceId: payload.workspaceId, ...pair, key: `relation-sync:${meta.jobId}` };
    for (const targetId of new Set([...payload.added, ...payload.removed])) await reconcile(deps, r, [payload.rowId, targetId]);
  };
}

/** A copied row links the same pages: tell their reverse side. */
export async function enqueueCopiedRelations(
  s: Scoped,
  jobs: Pick<WriteDeps["jobs"], "enqueue">,
  o: { collectionId: CollectionId; rowId: PageId; properties: Record<string, unknown>; grants: RelationGrants },
): Promise<void> {
  const schema = await loadCollectionSchema(s, o.collectionId);
  for (const def of schema?.properties ?? []) {
    // Without edit access on the target the copy's links stay one-way.
    if (def.type !== "relation" || def.config.pair === null || o.grants.get(def.config.targetCollectionId)?.update !== true) continue;
    const added = relatedOf(o.properties[def.id]);
    if (added.length === 0) continue;
    await jobs.enqueue(s.tx, "relation-sync", { v: 1, workspaceId: s.workspaceId, propertyId: def.id, rowId: RowId.parse(o.rowId), added, removed: [] });
  }
}
