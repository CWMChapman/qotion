import { and, eq, inArray, isNull } from "drizzle-orm";
import {
  CollectionId,
  PropertyId,
  RowId,
  TeamId,
  parsePropertyDef,
  type PropertyDefParsed,
  type PropertyValue,
} from "@tn/core/contracts";
import { can, relatedOf, type Actor } from "@tn/core/domain";
import { subjectOf, type ServiceCtx } from "../../../db/ctx.ts";
import type { Scoped, ScopedRead } from "../../../db/scoped.ts";
import type { WriteDeps } from "../../../db/withWrite.ts";
import { AppError } from "../../../errors.ts";
import type { WorkspaceAccess } from "../../workspaces/index.ts";
import { pages } from "../pages/tables.ts";
import { collectionProperties, collections } from "../schema/tables.ts";
import type { CollectionSchema } from "../schema/read.ts";

type RelationDef = Extract<PropertyDefParsed, { type: "relation" }>;
export type RelationGrant = { read: boolean; update: boolean };
/** What the actor may do with each relation's target database, read before the write transaction. */
export type RelationGrants = ReadonlyMap<CollectionId, RelationGrant>;

export function relationDefs(schema: Pick<CollectionSchema, "properties">): RelationDef[] {
  return schema.properties.filter((p): p is RelationDef => p.type === "relation");
}

/** The team of a live (not trashed) database, or null. */
export async function targetTeam(h: ScopedRead | Scoped, collectionId: CollectionId): Promise<TeamId | null> {
  const orm = "tx" in h ? h.tx.orm : h.orm;
  const [row] = await orm
    .select({ teamId: pages.teamId, trashedAt: pages.trashedAt })
    .from(collections)
    .innerJoin(pages, and(eq(pages.workspaceId, collections.workspaceId), eq(pages.id, collections.id)))
    .where(and(eq(collections.workspaceId, h.workspaceId), eq(collections.id, collectionId)))
    .limit(1);
  return row === undefined || row.trashedAt !== null ? null : TeamId.parse(row.teamId);
}

export async function grantFor(access: WorkspaceAccess, ctx: ServiceCtx, teamId: TeamId): Promise<RelationGrant> {
  if (ctx.actor.kind === "system") return { read: true, update: true };
  const actor: Actor = ctx.actor;
  const facts = await access.accessFacts(subjectOf(ctx), teamId);
  return { read: can(actor, "page.read", facts), update: can(actor, "page.update", facts) };
}

/** Grants for the targets of the relation properties `names` mentions. */
export async function relationGrants(
  deps: { access: WorkspaceAccess },
  ctx: ServiceCtx,
  o: { read: ScopedRead; schema: CollectionSchema; names: readonly string[] },
): Promise<RelationGrants> {
  const grants = new Map<CollectionId, RelationGrant>();
  const targets = new Set(relationDefs(o.schema).filter((d) => o.names.includes(d.id)).map((d) => d.config.targetCollectionId));
  for (const target of targets) {
    const teamId = await targetTeam(o.read, target);
    if (teamId !== null) grants.set(target, await grantFor(deps.access, ctx, teamId));
  }
  return grants;
}

/** Which of `ids` are live rows of the database. */
export async function liveRowsOf(s: Scoped, collectionId: CollectionId, ids: readonly RowId[]): Promise<Set<RowId>> {
  const rows = await s.tx.orm
    .select({ id: pages.id })
    .from(pages)
    .where(
      and(
        eq(pages.workspaceId, s.workspaceId),
        eq(pages.collectionId, collectionId),
        eq(pages.parentType, "collection"),
        isNull(pages.trashedAt),
        inArray(pages.id, [...ids]),
      ),
    );
  return new Set(rows.map((r) => RowId.parse(r.id)));
}

/** True while the paired property exists, so a write through this one reaches the other side. */
export async function pairIsLive(s: Scoped, def: RelationDef): Promise<boolean> {
  if (def.config.pair === null) return false;
  const [row] = await s.tx.orm
    .select({ def: collectionProperties.def })
    .from(collectionProperties)
    .where(
      and(
        eq(collectionProperties.workspaceId, s.workspaceId),
        eq(collectionProperties.id, def.config.pair.propertyId),
        isNull(collectionProperties.deletedAt),
      ),
    )
    .limit(1);
  return row !== undefined && parsePropertyDef(row.def).type === "relation";
}

type Values = Record<PropertyId, PropertyValue | null>;
export type RelationWrite = {
  schema: CollectionSchema;
  values: Values;
  stored: Record<string, unknown>;
  grants: RelationGrants;
  /** The writer never saw trashed pages (MCP reads), so its list does not drop them. */
  keepHidden?: boolean | undefined;
};

const targetError = () => new AppError("VALIDATION_FAILED", "That page cannot be linked here", { reason: "RELATION_TARGET" });

/** Without edit access on the target, only a relation that writes nothing there may change. */
async function assertOneWay(s: Scoped, def: RelationDef): Promise<void> {
  if (await pairIsLive(s, def)) throw new AppError("FORBIDDEN", "You can't edit the linked database", { reason: "RELATION_TARGET_READ_ONLY" });
}

/** The new list, with the held trashed pages a writer who could not see them left out. */
async function withHidden(s: Scoped, def: RelationDef, { w, held }: { w: RelationWrite; held: readonly RowId[] }): Promise<RowId[]> {
  const next = [...relatedOf(w.values[def.id])];
  const missing = held.filter((id) => !next.includes(id));
  if (w.keepHidden !== true || missing.length === 0 || (def.config.limit === "one" && next.length > 0)) return next;
  const live = await liveRowsOf(s, def.config.targetCollectionId, missing);
  return [...next, ...missing.filter((id) => !live.has(id))];
}

/** A one-page relation never grows past one; a longer list from before the limit may only shrink. */
function assertLimit(def: RelationDef, next: readonly RowId[], added: readonly RowId[]): void {
  if (def.config.limit === "one" && next.length > 1 && added.length > 0) {
    throw new AppError("VALIDATION_FAILED", "this relation holds one page", { reason: "INVALID_VALUE" });
  }
}

async function assertLiveTargets(s: Scoped, def: RelationDef, added: readonly RowId[]): Promise<void> {
  if (added.length > 0 && (await liveRowsOf(s, def.config.targetCollectionId, added)).size !== added.length) throw targetError();
}

async function assertOne(s: Scoped, def: RelationDef, w: RelationWrite): Promise<PropertyValue | null> {
  const held = relatedOf(w.stored[def.id]);
  const grant = w.grants.get(def.config.targetCollectionId);
  const asked = relatedOf(w.values[def.id]);
  const added = asked.filter((id) => !held.includes(id));
  assertLimit(def, asked, added);
  if (added.length > 0 && grant?.read !== true) throw targetError();
  // Links the actor cannot see are theirs to keep, never to drop.
  if (grant?.read !== true) return held.length > 0 ? held : null;
  const next = await withHidden(s, def, { w, held });
  const removed = held.filter((id) => !next.includes(id));
  if (added.length + removed.length > 0 && !grant.update) await assertOneWay(s, def);
  await assertLiveTargets(s, def, added);
  if (next.length > asked.length) return next;
  return w.values[def.id] ?? null;
}

/** Checks the pages a write links; returns the values to store. Ids the row already holds are not re-checked. */
export async function assertRowRelations(s: Scoped, write: RelationWrite): Promise<Values> {
  const out: Values = { ...write.values };
  for (const def of relationDefs(write.schema)) {
    if (def.id in write.values) out[def.id] = await assertOne(s, def, write);
  }
  return out;
}

type SyncWrite = { s: Scoped; jobs: Pick<WriteDeps["jobs"], "enqueue">; rowId: RowId; grants: RelationGrants };

/**
 * Mirrors the change of every two-way relation this write touched, from the same transaction. Without edit access
 * on the target (a template's value, a copy) the link stays one-way.
 */
export async function enqueueRelationSync(
  { s, jobs, rowId, grants }: SyncWrite,
  { schema, values, stored }: { schema: CollectionSchema; values: Values; stored: Record<string, unknown> },
): Promise<void> {
  for (const def of relationDefs(schema)) {
    if (def.config.pair === null || !(def.id in values) || grants.get(def.config.targetCollectionId)?.update !== true) continue;
    const held = relatedOf(stored[def.id]);
    const next = relatedOf(values[def.id]);
    const added = next.filter((id) => !held.includes(id));
    const removed = held.filter((id) => !next.includes(id));
    if (added.length + removed.length === 0) continue;
    await jobs.enqueue(s.tx, "relation-sync", { v: 1, workspaceId: s.workspaceId, propertyId: PropertyId.parse(def.id), rowId, added, removed });
  }
}
