import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lt, ne, or, sql, type SQL } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { z } from "zod";
import {
  CollectionId,
  DOC_SCHEMA_VERSION,
  PageId,
  RowId,
  type PropertyId,
  type PropertyValue,
  type UserId,
} from "@tn/core/contracts";
import type { Scoped, ScopedRead } from "../../../db/scoped.ts";
import { AppError } from "../../../errors.ts";
import { latestEditorSql } from "../docs/editors/repo.ts";
import { seedDocState } from "../docs/seed.ts";
import { previewOf } from "../docs/store/repo.ts";
import { pageDocs } from "../docs/tables.ts";
import { readDbTeamForShare } from "../pages/repo.ts";
import { pages } from "../pages/tables.ts";
import { lockDbPage } from "../schema/locks.ts";
import type { RawRowPage } from "../schema/read.ts";
import type { PropVersions } from "./lww.ts";

export type Handle = Scoped | ScopedRead;
const ormOf = (h: Handle): NodePgDatabase => ("tx" in h ? h.tx.orm : h.orm);

export const ROWS_CAP = 5_000;
export const ROWS_BYTE_BUDGET = 4 * 1024 * 1024;

const RowCursor = z.object({
  p: z.string().min(1),
  i: RowId,
  s: z.number().int().min(0),
});
type RowCursor = z.infer<typeof RowCursor>;

function encodeCursor(cursor: RowCursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

function decodeCursor(raw: string): RowCursor {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    const result = RowCursor.safeParse(parsed);
    if (!result.success) throw new AppError("VALIDATION_FAILED", "Invalid cursor");
    return result.data;
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError("VALIDATION_FAILED", "Invalid cursor");
  }
}

const rawRowColumns = {
  id: pages.id,
  collectionId: pages.collectionId,
  title: pages.title,
  cover: pages.cover,
  icon: pages.icon,
  properties: pages.properties,
  position: pages.position,
  version: pages.version,
  createdAt: pages.createdAt,
  createdBy: pages.createdBy,
  updatedAt: pages.updatedAt,
  updatedBy: pages.updatedBy,
};

const storedRowColumns = {
  ...rawRowColumns,
  teamId: pages.teamId,
  trashedAt: pages.trashedAt,
  propVersions: pages.propVersions,
};

export type StoredRowRecord = RawRowPage & {
  teamId: string;
  trashedAt: Date | null;
  propVersions: unknown;
};

/** Rows with their derived fields: the newest body edit and the card preview. */
function selectDerivedRows(h: Handle) {
  const orm = ormOf(h);
  const page = { workspaceId: pages.workspaceId, pageId: pages.id };
  const editor = latestEditorSql(orm, page);
  const preview = previewOf(orm, page);
  return orm
    .select({ ...storedRowColumns, editedAt: editor.editedAt, editedBy: editor.editedBy, preview: preview.preview })
    .from(pages)
    .leftJoinLateral(editor, sql`true`)
    .leftJoinLateral(preview, sql`true`);
}

type DerivedRecord = Awaited<ReturnType<typeof selectDerivedRows>>[number];

/** Last edited is the newer of the last property write and the last body edit; a tie goes to the property write. */
function withLastEdited({ editedAt, editedBy, ...row }: DerivedRecord): StoredRowRecord {
  const bodyIsNewer = editedAt !== null && editedBy !== null && editedAt > row.updatedAt;
  return {
    ...row,
    lastEditedAt: bodyIsNewer ? editedAt : row.updatedAt,
    lastEditedBy: bodyIsNewer ? editedBy : row.updatedBy,
  };
}

/** Who created and who last edited each of these rows; a system job's stamp reads as the creator. */
export async function rowAuthors(s: Scoped, ids: readonly RowId[]): Promise<Array<{ rowId: RowId; created_by: string; last_edited_by: string }>> {
  const rows = await selectDerivedRows(s).where(and(eq(pages.workspaceId, s.workspaceId), inArray(pages.id, [...ids]))).orderBy(asc(pages.id));
  return rows.map(withLastEdited).map((row) => {
    const editor = row.lastEditedBy ?? row.updatedBy;
    return { rowId: RowId.parse(row.id), created_by: row.createdBy, last_edited_by: editor === "system" ? row.createdBy : editor };
  });
}

/** The wire columns only: `StoredRowRecord`'s lock fields must not count against the byte budget. */
function toRawRow(record: StoredRowRecord): RawRowPage {
  const { id, collectionId, title, properties, position, version, createdAt, createdBy, updatedAt, updatedBy } = record;
  const { lastEditedAt, lastEditedBy, preview, cover, icon } = record;
  const stored = { id, collectionId, title, properties, position, version, createdAt, createdBy, updatedAt, updatedBy };
  // `cover` only when set: a null would count against the byte budget of every row.
  return { ...stored, lastEditedAt, lastEditedBy, preview, ...(cover === null ? {} : { cover }), ...(icon === null ? {} : { icon }) };
}

export type ListRowsOpts = {
  cursor?: string;
  limit: number;
  ids?: readonly RowId[];
  /** Honoured only together with `ids`: a trashed row page reads its own values. */
  includeTrashed?: boolean;
  byteBudget?: number;
};

export type ListRowsRepoResult = {
  rows: RawRowPage[];
  nextCursor: string | null;
  truncated: boolean;
};

function sliceByByteBudget(
  fetched: RawRowPage[],
  effectiveLimit: number,
  byteBudget: number,
): { rows: RawRowPage[]; hasMore: boolean } {
  const candidates = fetched.slice(0, effectiveLimit);
  const rows: RawRowPage[] = [];
  let bytes = 0;
  for (const row of candidates) {
    const rowBytes = Buffer.byteLength(JSON.stringify(row), "utf8");
    if (rows.length > 0 && bytes + rowBytes > byteBudget) {
      return { rows, hasMore: true };
    }
    rows.push(row);
    bytes += rowBytes;
  }
  return { rows, hasMore: fetched.length > effectiveLimit };
}

type ConditionArgs = { opts: ListRowsOpts; cursor: RowCursor | null };

function rowConditions(h: Handle, collectionId: CollectionId, args: ConditionArgs): SQL[] {
  const { opts, cursor } = args;
  const conditions: SQL[] = [
    eq(pages.workspaceId, h.workspaceId),
    eq(pages.collectionId, collectionId),
    // Templates are listed only when asked for by id (their own page reads its values), never as rows.
    opts.ids === undefined ? eq(pages.parentType, "collection") : rowOrTemplate,
  ];
  if (opts.includeTrashed !== true || opts.ids === undefined) conditions.push(isNull(pages.trashedAt));
  if (opts.ids !== undefined) conditions.push(inArray(pages.id, [...opts.ids]));
  if (cursor !== null) {
    const after = or(gt(pages.position, cursor.p), and(eq(pages.position, cursor.p), gt(pages.id, cursor.i)));
    if (after !== undefined) conditions.push(after);
  }
  return conditions;
}

function pageEnd(rows: RawRowPage[], seen: number, hasMore: boolean): Pick<ListRowsRepoResult, "nextCursor" | "truncated"> {
  const nextSeen = seen + rows.length;
  const truncated = hasMore && nextSeen >= ROWS_CAP;
  const last = rows[rows.length - 1];
  const nextCursor =
    hasMore && !truncated && last !== undefined ? encodeCursor({ p: last.position, i: RowId.parse(last.id), s: nextSeen }) : null;
  return { nextCursor, truncated };
}

/** Lists live rows of `collectionId` in `(position, id)` order with keyset cursor, 4 MiB budget, and 5,000 cap. */
export async function listRows(
  h: Handle,
  collectionId: CollectionId,
  opts: ListRowsOpts,
): Promise<ListRowsRepoResult> {
  if (opts.ids !== undefined && opts.ids.length === 0) {
    return { rows: [], nextCursor: null, truncated: false };
  }
  const cursor = opts.cursor === undefined ? null : decodeCursor(opts.cursor);
  const seen = cursor?.s ?? 0;
  const remaining = ROWS_CAP - seen;
  if (remaining <= 0) return { rows: [], nextCursor: null, truncated: true };

  const effectiveLimit = Math.min(opts.limit, remaining);
  const records = await selectDerivedRows(h)
    .where(and(...rowConditions(h, collectionId, { opts, cursor })))
    .orderBy(asc(pages.position), asc(pages.id))
    .limit(effectiveLimit + 1);

  const fetched = records.map((record) => toRawRow(withLastEdited(record)));
  const budget = opts.byteBudget ?? ROWS_BYTE_BUDGET;
  const { rows, hasMore } = sliceByByteBudget(fetched, effectiveLimit, budget);
  return { rows, ...pageEnd(rows, seen, hasMore) };
}

/** Lists `(id, position)` of live rows in `collectionId` for sibling anchor placement. */
export async function listRowPositions(
  s: Scoped,
  collectionId: CollectionId,
): Promise<Array<{ id: RowId; position: string }>> {
  const rows = await s.tx.orm
    .select({ id: pages.id, position: pages.position })
    .from(pages)
    .where(
      and(
        eq(pages.workspaceId, s.workspaceId),
        eq(pages.collectionId, collectionId),
        eq(pages.parentType, "collection"),
        isNull(pages.trashedAt),
      ),
    )
    .orderBy(asc(pages.position), asc(pages.id));
  return rows.map((r) => ({ id: RowId.parse(r.id), position: r.position }));
}

export type InsertRowInput = {
  id: RowId;
  collectionId: CollectionId;
  title: string;
  properties: Record<PropertyId, PropertyValue>;
  propVersions: PropVersions;
  position: string;
  createdBy: UserId;
  /** Copied from a database template; its body is cloned by the caller instead of being seeded here. */
  template?: { icon: string | null; fullWidth: boolean; smallText: boolean; cover: unknown };
  /** Both default to `at`; an import keeps the source's instants. */
  createdAt?: Date;
  updatedAt?: Date;
  at: Date;
};

/** Re-reads a just-written row: `RETURNING` cannot join the derived fields. */
async function readWritten(s: Scoped, rowId: RowId): Promise<RawRowPage> {
  const row = await getRow(s, rowId);
  if (row === null) throw new AppError("NOT_FOUND");
  return toRawRow(row);
}

/** Inserts a row page (`parent_type='collection'`) and its seeded `page_docs` row under DB-page `FOR SHARE`. */
export async function insertRow(s: Scoped, input: InsertRowInput): Promise<RawRowPage> {
  await lockDbPage(s, input.collectionId, "share");
  const teamId = await readDbTeamForShare(s, input.collectionId);
  if (teamId === null) throw new AppError("NOT_FOUND");

  await s.tx.orm
    .insert(pages)
    .values({
      id: input.id,
      workspaceId: s.workspaceId,
      teamId,
      parentType: "collection",
      parentPageId: null,
      collectionId: input.collectionId,
      title: input.title,
      properties: input.properties,
      propVersions: input.propVersions,
      position: input.position,
      createdBy: input.createdBy,
      updatedBy: input.createdBy,
      createdAt: input.createdAt ?? input.at,
      updatedAt: input.updatedAt ?? input.at,
      ...input.template,
    });

  if (input.template !== undefined) return readWritten(s, input.id);
  await s.tx.orm.insert(pageDocs).values({
    pageId: PageId.parse(input.id),
    workspaceId: s.workspaceId,
    ydoc: seedDocState(),
    schemaVersion: DOC_SCHEMA_VERSION,
    updatedAt: input.at,
  });
  return readWritten(s, input.id);
}

/** A row, or a database template: both carry property values and are read and patched by id. */
const rowOrTemplate = inArray(pages.parentType, ["collection", "template"]);

/** True for a database template (`parent_type` never changes after insert). */
export async function isTemplatePage(h: Handle, rowId: RowId): Promise<boolean> {
  const [row] = await ormOf(h)
    .select({ parentType: pages.parentType })
    .from(pages)
    .where(and(eq(pages.workspaceId, h.workspaceId), eq(pages.id, rowId)))
    .limit(1);
  return row?.parentType === "template";
}

export async function getRow(h: Handle, rowId: RowId): Promise<StoredRowRecord | null> {
  const rows = await selectDerivedRows(h)
    .where(
      and(
        eq(pages.workspaceId, h.workspaceId),
        eq(pages.id, rowId),
        rowOrTemplate,
        isNotNull(pages.collectionId),
      ),
    )
    .limit(1);
  return rows[0] === undefined ? null : withLastEdited(rows[0]);
}

export async function lockRow(s: Scoped, rowId: RowId): Promise<StoredRowRecord | null> {
  const rows = await s.tx.orm
    .select(storedRowColumns)
    .from(pages)
    .where(
      and(
        eq(pages.workspaceId, s.workspaceId),
        eq(pages.id, rowId),
        rowOrTemplate,
        isNotNull(pages.collectionId),
      ),
    )
    .limit(1)
    .for("update");
  return rows[0] ?? null;
}

export type UpdateRowPatch = {
  title?: string;
  /** Omitted together with `propVersions` by a pure move. */
  properties?: Record<PropertyId, PropertyValue>;
  propVersions?: PropVersions;
  position?: string;
  /** False bumps `version` only: a pure move is not an edit, so `updated_at`/`updated_by` stay. */
  touch: boolean;
  updatedBy: UserId;
  at: Date;
};

export async function updateRow(s: Scoped, rowId: RowId, patch: UpdateRowPatch): Promise<RawRowPage> {
  const [updated] = await s.tx.orm
    .update(pages)
    .set({
      ...(patch.title === undefined ? {} : { title: patch.title }),
      ...(patch.properties === undefined ? {} : { properties: patch.properties }),
      ...(patch.propVersions === undefined ? {} : { propVersions: patch.propVersions }),
      ...(patch.position === undefined ? {} : { position: patch.position }),
      version: sql`${pages.version} + 1`,
      ...(patch.touch ? { updatedBy: patch.updatedBy, updatedAt: patch.at } : {}),
    })
    .where(and(eq(pages.workspaceId, s.workspaceId), eq(pages.id, rowId)))
    .returning({ id: pages.id });
  if (updated === undefined) throw new AppError("NOT_FOUND");
  return readWritten(s, rowId);
}

/** Serializes the moves of one database until commit, so two drops into one gap get distinct keys. */
export async function lockRowOrder(s: Scoped, collectionId: CollectionId): Promise<void> {
  await s.tx.client.query("SELECT pg_advisory_xact_lock(hashtextextended('row-order:' || $1, 0))", [collectionId]);
}

const liveRowsOf = (s: Scoped, collectionId: CollectionId): SQL[] => [
  eq(pages.workspaceId, s.workspaceId),
  eq(pages.collectionId, collectionId),
  eq(pages.parentType, "collection"),
  isNull(pages.trashedAt),
];

/** Position of a live row of this collection, or null. */
export async function livePosition(s: Scoped, collectionId: CollectionId, rowId: RowId): Promise<string | null> {
  const [row] = await s.tx.orm
    .select({ position: pages.position })
    .from(pages)
    .where(and(...liveRowsOf(s, collectionId), eq(pages.id, rowId)));
  return row?.position ?? null;
}

type NeighbourArgs = { position: string; side: "after" | "before"; movingId: RowId };

/** The nearest live position strictly after (or before) `position`, ignoring the moving row. */
export async function neighbourPosition(
  s: Scoped,
  collectionId: CollectionId,
  { position, side, movingId }: NeighbourArgs,
): Promise<string | null> {
  const [row] = await s.tx.orm
    .select({ position: pages.position })
    .from(pages)
    .where(
      and(
        ...liveRowsOf(s, collectionId),
        ne(pages.id, movingId),
        side === "after" ? gt(pages.position, position) : lt(pages.position, position),
      ),
    )
    .orderBy(side === "after" ? asc(pages.position) : desc(pages.position))
    .limit(1);
  return row?.position ?? null;
}

/** The live pages among `ids` that are rows of `collectionId`, with their derived fields (rollups read them). */
export async function loadLiveRows(h: Handle, collectionId: CollectionId, ids: readonly RowId[]): Promise<RawRowPage[]> {
  if (ids.length === 0) return [];
  const rows = await selectDerivedRows(h).where(
    and(
      eq(pages.workspaceId, h.workspaceId),
      eq(pages.collectionId, collectionId),
      eq(pages.parentType, "collection"),
      isNull(pages.trashedAt),
      inArray(pages.id, [...ids]),
    ),
  );
  return rows.map(withLastEdited);
}

export async function loadRowsForSearch(h: Handle, rowIds: readonly RowId[]): Promise<RawRowPage[]> {
  if (rowIds.length === 0) return [];
  return ormOf(h)
    .select(rawRowColumns)
    .from(pages)
    .where(
      and(
        eq(pages.workspaceId, h.workspaceId),
        inArray(pages.id, [...rowIds]),
        eq(pages.parentType, "collection"),
        isNotNull(pages.collectionId),
        isNull(pages.trashedAt),
      ),
    );
}

export async function writeSearchText(s: Scoped, rowId: RowId, searchPropsText: string): Promise<void> {
  await s.tx.orm
    .update(pages)
    .set({ searchPropsText })
    .where(and(eq(pages.workspaceId, s.workspaceId), eq(pages.id, rowId)));
}
