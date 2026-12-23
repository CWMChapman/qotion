import { and, asc, eq, ilike, inArray, isNull } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { CollectionId, RELATED_MAX, RowId, type RelatedRef, type Row, type RowsPage } from "@tn/core/contracts";
import { relatedOf } from "@tn/core/domain";
import type { ServiceCtx } from "../../../db/ctx.ts";
import { scopedRead, type ScopedRead } from "../../../db/scoped.ts";
import type { WorkspaceAccess } from "../../workspaces/index.ts";
import { pages } from "../pages/tables.ts";
import { loadCollectionSchema, type CollectionSchema } from "../schema/read.ts";
import { attachRollups } from "./rollups.ts";
import { grantFor, relationDefs, relationGrants, targetTeam, type RelationGrants } from "./row-relations.ts";

const CHUNK = 5_000;

type ReadDeps = { access: WorkspaceAccess; db: { orm: NodePgDatabase } };

const refColumns = { id: pages.id, collectionId: pages.collectionId, title: pages.title, icon: pages.icon };
type RefRecord = { id: string; collectionId: string | null; title: string; icon: string | null };

const toRef = (r: RefRecord): RelatedRef => ({
  id: RowId.parse(r.id),
  collectionId: CollectionId.parse(r.collectionId),
  title: r.title.slice(0, 2_000),
  ...(r.icon === null || r.icon === "" ? {} : { icon: r.icon.slice(0, 64) }),
});

const liveRows = (read: ScopedRead, collectionId: CollectionId) =>
  and(
    eq(pages.workspaceId, read.workspaceId),
    eq(pages.collectionId, collectionId),
    eq(pages.parentType, "collection"),
    isNull(pages.trashedAt),
  );

/** The ids each target database is asked for, from the relation values of `rows`. */
function wantedIds(schema: Pick<CollectionSchema, "properties">, rows: readonly Row[]): Map<CollectionId, Set<RowId>> {
  const out = new Map<CollectionId, Set<RowId>>();
  for (const def of relationDefs(schema)) {
    const ids = out.get(def.config.targetCollectionId) ?? new Set<RowId>();
    for (const row of rows) for (const id of relatedOf(row.props[def.id])) ids.add(id);
    if (ids.size > 0) out.set(def.config.targetCollectionId, ids);
  }
  return out;
}

/** The live pages these rows' relations name that the caller may read; the rest stay bare ids in `props`. */
export async function relatedRows(
  deps: { access: WorkspaceAccess },
  ctx: ServiceCtx,
  o: { read: ScopedRead; schema: Pick<CollectionSchema, "properties">; rows: readonly Row[] },
): Promise<RelatedRef[]> {
  const out: RelatedRef[] = [];
  for (const [collectionId, ids] of wantedIds(o.schema, o.rows)) {
    const teamId = await targetTeam(o.read, collectionId);
    if (teamId === null || !(await grantFor(deps.access, ctx, teamId)).read) continue;
    const all = [...ids];
    for (let i = 0; i < all.length && out.length < RELATED_MAX; i += CHUNK) {
      const found = await o.read.orm.select(refColumns).from(pages).where(and(liveRows(o.read, collectionId), inArray(pages.id, all.slice(i, i + CHUNK))));
      out.push(...found.map(toRef));
    }
  }
  return out.slice(0, RELATED_MAX);
}

const escapeLike = (value: string): string => value.replace(/[\\%_]/g, "\\$&");

/** Rows of one database by title, in manual order (the relation picker). */
export async function findRowRefs(read: ScopedRead, o: { collectionId: CollectionId; q: string; limit: number }): Promise<RelatedRef[]> {
  const match = o.q === "" ? undefined : ilike(pages.title, `%${escapeLike(o.q)}%`);
  const rows = await read.orm
    .select(refColumns)
    .from(pages)
    .where(and(liveRows(read, o.collectionId), match))
    .orderBy(asc(pages.position), asc(pages.id))
    .limit(o.limit);
  return rows.map(toRef);
}

/** Adds what the caller may see of linked pages: the pages relation values name, and the rollups over them. */
export async function withRelated<T extends { row: RowsPage["rows"][number] }>(deps: ReadDeps, ctx: ServiceCtx, response: T): Promise<T & { related?: RowsPage["related"] }> {
  const read = scopedRead(deps.db.orm, ctx.workspaceId);
  const schema = await loadCollectionSchema(read, response.row.collectionId);
  if (schema === null) return response;
  const [row = response.row] = await attachRollups(deps, ctx, { read, schema, rows: [response.row] });
  const related = await relatedRows(deps, ctx, { read, schema, rows: [response.row] });
  return { ...response, row, ...(related.length === 0 ? {} : { related }) };
}

/** Read before the write: access reads use their own connection, which a transaction must not wait for. */
export async function grantsFor(deps: ReadDeps, ctx: ServiceCtx, { collectionId, props }: { collectionId: CollectionId; props?: Record<string, unknown> | undefined }) {
  const read = scopedRead(deps.db.orm, ctx.workspaceId);
  const schema = await loadCollectionSchema(read, collectionId);
  if (schema === null) return new Map() satisfies RelationGrants;
  return relationGrants(deps, ctx, { read, schema, names: Object.keys(props ?? {}) });
}
