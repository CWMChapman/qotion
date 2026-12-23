import { FileId, PageId, WorkspaceId, type FileGcPayload } from "@tn/core/contracts";
import type { Db } from "../../db/client.ts";
import type { BlobStore } from "../../infra/blob/port.ts";
import { deleteAll } from "./blob-io.ts";
import { allKeysFor, uploadKeyFor } from "./keys.ts";
import type { FilesPagesPort } from "./ports.ts";
import {
  GC_BATCH,
  clearReferencedClock,
  deleteRefsOfPages,
  listRefPages,
  listStaleUnfinished,
  listUnreferencedBefore,
  listWithPossibleLateUpload,
  markDeletedIfUnreferenced,
  patchFileFrom,
  startUnreferencedClock,
  syncUnreferenced,
  type FileRow,
  type GcScope,
} from "./repo.ts";

export type FileGcDeps = {
  db: Pick<Db, "orm">;
  blob: BlobStore;
  pages: FilesPagesPort;
  now: () => Date;
  /** Restricts the run to these workspaces (a targeted sweep, and tests that share a database). Default: all. */
  workspaceIds?: readonly WorkspaceId[];
};

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
export const UNFINISHED_AFTER_MS = 24 * HOUR_MS;
export const UNREFERENCED_AFTER_MS = 30 * DAY_MS;
/** An `upload` PUT needs a token (15 min) and takes at most 5 min, so only recent files can still receive a late one. */
export const LATE_UPLOAD_WINDOW_MS = 2 * DAY_MS;
/** A `complete` copies the `upload` object right after closing the file; the sweep waits this long first. */
export const COMPLETE_SETTLE_MS = 10 * 60_000;

const scopeOf = (deps: FileGcDeps): GcScope => ({ workspaceIds: deps.workspaceIds });

const keysOf = (row: FileRow): string[] => allKeysFor(WorkspaceId.parse(row.workspaceId), FileId.parse(row.id));

/** `pending` / `processing` for more than 24 h: the upload was abandoned or processing never finished. */
async function dropUnfinished(deps: FileGcDeps): Promise<void> {
  for (;;) {
    const rows = await listStaleUnfinished(deps.db.orm, scopeOf(deps), new Date(deps.now().getTime() - UNFINISHED_AFTER_MS));
    let progressed = false;
    for (const row of rows) {
      const gone = await patchFileFrom(deps.db.orm, { fileId: FileId.parse(row.id), from: row.status === "pending" ? "pending" : "processing" }, {
        status: "deleted",
        deletedAt: deps.now(),
        storageKey: null,
        thumbKey: null,
      });
      if (gone === null) continue;
      progressed = true;
      await deleteAll(deps.blob, keysOf(row));
    }
    if (rows.length < GC_BATCH || !progressed) return;
  }
}

/** The `upload` object of a file that is no longer `pending` can only be a late PUT's: never served, so removed. */
async function dropLateUploads(deps: FileGcDeps): Promise<void> {
  const since = new Date(deps.now().getTime() - LATE_UPLOAD_WINDOW_MS);
  const settledBefore = new Date(deps.now().getTime() - COMPLETE_SETTLE_MS);
  let afterId = "";
  for (;;) {
    const rows = await listWithPossibleLateUpload(deps.db.orm, { scope: scopeOf(deps), since, settledBefore, afterId });
    for (const row of rows) await deps.blob.delete(uploadKeyFor(WorkspaceId.parse(row.workspaceId), FileId.parse(row.id)));
    const last = rows.at(-1);
    if (rows.length < GC_BATCH || last === undefined) return;
    afterId = last.id;
  }
}

/** References held by pages that no longer exist are dropped (page purge, delete forever). */
async function dropDanglingRefs(deps: FileGcDeps): Promise<void> {
  const byWorkspace = new Map<WorkspaceId, PageId[]>();
  for (const { workspaceId, pageId } of await listRefPages(deps.db.orm, scopeOf(deps))) {
    byWorkspace.set(workspaceId, [...(byWorkspace.get(workspaceId) ?? []), pageId]);
  }
  for (const [workspaceId, pageIds] of byWorkspace) {
    for (let i = 0; i < pageIds.length; i += GC_BATCH) {
      const chunk = pageIds.slice(i, i + GC_BATCH);
      const alive = await deps.pages.existing(workspaceId, chunk);
      const orphaned = await deleteRefsOfPages(deps.db.orm, { workspaceId, pageIds: chunk.filter((id) => !alive.has(id)) });
      await syncUnreferenced(deps.db.orm, { fileIds: orphaned, at: deps.now() });
    }
  }
}

/** Files nothing references wait 30 days (an editor may re-add them), then go. */
async function dropUnreferenced(deps: FileGcDeps): Promise<void> {
  await clearReferencedClock(deps.db.orm, scopeOf(deps));
  await startUnreferencedClock(deps.db.orm, scopeOf(deps), deps.now());
  for (;;) {
    const rows = await listUnreferencedBefore(deps.db.orm, scopeOf(deps), new Date(deps.now().getTime() - UNREFERENCED_AFTER_MS));
    let progressed = false;
    for (const row of rows) {
      const gone = await markDeletedIfUnreferenced(deps.db.orm, FileId.parse(row.id), deps.now());
      if (gone === null) continue;
      progressed = true;
      await deleteAll(deps.blob, keysOf(row));
    }
    if (rows.length < GC_BATCH || !progressed) return;
  }
}

/** Job `file-gc` (daily): idempotent; every step re-reads the database, so a re-run after a crash is safe. */
export function createFileGcHandler(deps: FileGcDeps): (payload: FileGcPayload) => Promise<void> {
  return async () => {
    await dropUnfinished(deps);
    await dropLateUploads(deps);
    await dropDanglingRefs(deps);
    await dropUnreferenced(deps);
  };
}
