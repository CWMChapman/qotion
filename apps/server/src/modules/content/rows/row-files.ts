import { and, eq } from "drizzle-orm";
import { FileId, PageId, type PropertyId, type PropertyValue, type RowId } from "@tn/core/contracts";
import { filesOf } from "@tn/core/domain";
import type { Scoped } from "../../../db/scoped.ts";
import { AppError } from "../../../errors.ts";
import { findUploadedFile } from "../../files/index.ts";
import { pages } from "../pages/tables.ts";
import type { CollectionSchema } from "../schema/read.ts";

/** Ids of the uploaded files a row's stored properties name, whatever the schema says (a deleted property keeps its values). */
export function propertyFileIds(properties: unknown): FileId[] {
  if (typeof properties !== "object" || properties === null) return [];
  const ids = Object.values(properties).flatMap((value: unknown) => filesOf(value).flatMap((item) => (item.kind === "file" ? [item.fileId] : [])));
  return [...new Set(ids)];
}

export function touchesFiles(schema: CollectionSchema, keys: readonly PropertyId[]): boolean {
  return keys.some((key) => schema.properties.some((p) => p.id === key && p.type === "files"));
}

/** A duplicated or templated row names its source's files: the source, in the same team, still holds them. */
async function sourceHolds(s: Scoped, o: { originPageId: PageId; teamId: string; fileId: FileId }): Promise<boolean> {
  const [origin] = await s.tx.orm
    .select({ teamId: pages.teamId, properties: pages.properties })
    .from(pages)
    .where(and(eq(pages.workspaceId, s.workspaceId), eq(pages.id, o.originPageId)));
  return origin?.teamId === o.teamId && propertyFileIds(origin.properties).includes(o.fileId);
}

/**
 * As for covers: a file is read through its origin page, so a newly named one must have been uploaded to this row's
 * page, or still be named by the same-team page it was uploaded to (undo on a copy). A file the row already names stays.
 */
export async function assertRowFiles(
  s: Scoped,
  o: { schema: CollectionSchema; rowId: RowId; values: Record<PropertyId, PropertyValue | null>; stored: unknown },
): Promise<void> {
  const held = new Set<FileId>(propertyFileIds(o.stored));
  const keys = new Set(o.schema.properties.filter((p) => p.type === "files").map((p) => p.id));
  const named = Object.entries(o.values).flatMap(([key, value]) => ([...keys].some((k) => k === key) ? propertyFileIds({ value }) : []));
  for (const fileId of new Set(named)) {
    if (held.has(fileId)) continue;
    const file = await findUploadedFile(s.tx.orm, s.workspaceId, fileId);
    const usable =
      file !== null &&
      (file.originPageId === PageId.parse(o.rowId) || (await sourceHolds(s, { originPageId: file.originPageId, teamId: o.schema.teamId, fileId })));
    if (!usable) {
      throw new AppError("VALIDATION_FAILED", "A file must be uploaded to this page", { reason: "INVALID_VALUE" });
    }
  }
}
