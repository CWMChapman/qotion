import { FileId, type WorkspaceId } from "@tn/core/contracts";
import { eq } from "drizzle-orm";
import type { Db } from "../../db/client.ts";
import type { BlobStore } from "../../infra/blob/port.ts";
import { deleteAll } from "./blob-io.ts";
import { allKeysFor } from "./keys.ts";
import { files } from "./tables.ts";

export type PurgeWorkspaceFilesDeps = {
  db: Pick<Db, "orm">;
  blob: BlobStore;
};

/** Purge step (workspace delete, 30 days on): every blob key of every file row, then the rows (`file_refs` cascade). */
export async function purgeWorkspaceFiles(
  deps: PurgeWorkspaceFilesDeps,
  workspaceId: WorkspaceId,
): Promise<void> {
  const rows = await deps.db.orm
    .select({ id: files.id })
    .from(files)
    .where(eq(files.workspaceId, workspaceId));
  for (const row of rows) {
    // A key that is not there (unfinished upload, missing thumbnail) is fine.
    await deleteAll(deps.blob, allKeysFor(workspaceId, FileId.parse(row.id)));
  }
  await deps.db.orm.delete(files).where(eq(files.workspaceId, workspaceId));
}
