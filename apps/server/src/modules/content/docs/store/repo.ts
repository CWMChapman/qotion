import { and, eq, sql, type SQLWrapper } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { PageId } from "@tn/core/contracts";
import type { Scoped, ScopedRead } from "../../../../db/scoped.ts";
import { pageDocs } from "../tables.ts";

export type DocMeta = { schemaVersion: number; bytes: number };
export type DocRow = { ydoc: Uint8Array; schemaVersion: number };

const inPage = (workspaceId: string, pageId: PageId) =>
  and(eq(pageDocs.workspaceId, workspaceId), eq(pageDocs.pageId, pageId));

/** Size and schema version without pulling the bytes; null when the page has no `page_docs` row. */
export async function readDocMeta(s: ScopedRead, pageId: PageId): Promise<DocMeta | null> {
  const [row] = await s.orm
    .select({ schemaVersion: pageDocs.schemaVersion, bytes: sql<number>`octet_length(${pageDocs.ydoc})` })
    .from(pageDocs)
    .where(inPage(s.workspaceId, pageId));
  return row === undefined ? null : { schemaVersion: row.schemaVersion, bytes: Number(row.bytes) };
}

export async function readDoc(s: ScopedRead, pageId: PageId): Promise<DocRow | null> {
  const [row] = await s.orm
    .select({ ydoc: pageDocs.ydoc, schemaVersion: pageDocs.schemaVersion })
    .from(pageDocs)
    .where(inPage(s.workspaceId, pageId));
  return row ?? null;
}

/** `SELECT … FOR UPDATE`: the row stays locked until the transaction ends. */
export async function lockDoc(s: Scoped, pageId: PageId): Promise<DocRow | null> {
  const [row] = await s.tx.orm
    .select({ ydoc: pageDocs.ydoc, schemaVersion: pageDocs.schemaVersion })
    .from(pageDocs)
    .where(inPage(s.workspaceId, pageId))
    .for("update");
  return row ?? null;
}

/**
 * Writes the doc. With `expectedVersion` the update only applies while the row still has that schema version
 * (compare-and-set); returns whether a row changed.
 */
export async function writeDoc(
  s: Scoped,
  pageId: PageId,
  input: { ydoc: Uint8Array; at: Date; schemaVersion?: number; expectedVersion?: number },
): Promise<boolean> {
  const set = {
    ydoc: Buffer.from(input.ydoc),
    updatedAt: input.at,
    ...(input.schemaVersion === undefined ? {} : { schemaVersion: input.schemaVersion }),
  };
  const where =
    input.expectedVersion === undefined
      ? inPage(s.workspaceId, pageId)
      : and(inPage(s.workspaceId, pageId), eq(pageDocs.schemaVersion, input.expectedVersion));
  const rows = await s.tx.orm.update(pageDocs).set(set).where(where).returning({ id: pageDocs.pageId });
  return rows.length > 0;
}

/** The stored card preview of the outer query's page, for `LEFT JOIN LATERAL`. */
export function previewOf(orm: NodePgDatabase, page: { workspaceId: SQLWrapper; pageId: SQLWrapper }) {
  return orm
    .select({ preview: pageDocs.preview })
    .from(pageDocs)
    .where(and(eq(pageDocs.workspaceId, page.workspaceId), eq(pageDocs.pageId, page.pageId)))
    .limit(1)
    .as("row_preview");
}
