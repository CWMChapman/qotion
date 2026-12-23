import { FileId, WorkspaceId, type FileResponse } from "@tn/core/contracts";
import { actorId, type ServiceCtx } from "../../db/ctx.ts";
import { runInTx } from "../../db/tx.ts";
import { AppError } from "../../errors.ts";
import type { Op } from "../workspaces/index.ts";
import { blobSize, deleteAll, sha256Of } from "./blob-io.ts";
import type { FilesServiceDeps } from "./deps.ts";
import type { FileFacts } from "./facts.ts";
import { allKeysFor, finalKeyFor } from "./keys.ts";
import { toMeta } from "./meta.ts";
import { lockFile, patchFile, patchFileFrom, type FileRow } from "./repo.ts";
import { SNIFF_BYTES, isRaster, isTypeMismatch, sniffMime } from "./sniff.ts";
import { userOp } from "./user-op.ts";

/** Step 1, one short transaction: only the uploader of a `pending` file whose bytes are all there flips it to `processing`. */
async function claimPending(deps: FilesServiceDeps, ctx: ServiceCtx, fileId: FileId): Promise<FileRow> {
  return runInTx(deps.db.pool, async (tx) => {
    const row = await lockFile(tx.orm, fileId);
    if (row === null || row.workspaceId !== ctx.workspaceId || row.uploadedBy !== actorId(ctx.actor) || row.status !== "pending") {
      throw new AppError("NOT_FOUND");
    }
    // Rolled back on the throw, so the file stays `pending` and the client can PUT again.
    if ((await blobSize(deps.blob, row.uploadKey)) !== row.size) throw new AppError("VALIDATION_FAILED", "upload missing or incomplete");
    const claimed = await patchFileFrom(tx.orm, { fileId, from: "pending" }, { status: "processing", completedAt: deps.now() });
    if (claimed === null) throw new AppError("NOT_FOUND");
    return claimed;
  });
}

async function rejectMismatch(deps: FilesServiceDeps, row: FileRow): Promise<never> {
  await patchFile(deps.db.orm, FileId.parse(row.id), { status: "deleted", deletedAt: deps.now(), storageKey: null });
  await deleteAll(deps.blob, allKeysFor(WorkspaceId.parse(row.workspaceId), FileId.parse(row.id)));
  throw new AppError("FILE_TYPE_MISMATCH");
}

/**
 * Step 3, one short transaction: record what the bytes turned out to be. Raster images stay `processing`
 * and a `file-thumbnail` job (enqueued in the same transaction) strips and thumbnails them; the rest is `ready`.
 */
async function finish(deps: FilesServiceDeps, row: FileRow, found: { sniffed: string | null; sha256: string; key: string }): Promise<FileRow> {
  const fileId = FileId.parse(row.id);
  const raster = isRaster(found.sniffed);
  return runInTx(deps.db.pool, async (tx) => {
    const updated = await patchFileFrom(tx.orm, { fileId, from: "processing" }, {
      sniffedMime: found.sniffed,
      sha256: found.sha256,
      storageKey: found.key,
      ...(raster ? {} : { status: "ready", processedAt: deps.now() }),
    });
    if (updated === null) throw new AppError("NOT_FOUND");
    if (raster) {
      const payload = { v: 1, workspaceId: row.workspaceId, fileId: row.id };
      await deps.jobs.enqueue(tx, "file-thumbnail", payload, { singletonKey: row.id });
    }
    return updated;
  });
}

/**
 * Closes an upload. The copy to the `final` key and the sniff/hash run outside any transaction, so bytes a
 * late PUT writes to the `upload` key afterwards are never served. A crash between steps leaves the file
 * `processing` (404 on reads); the GC removes it after 24 h.
 */
export function completeFileOp(deps: FilesServiceDeps, facts: FileFacts): Op<{ fileId: FileId }, FileResponse> {
  return userOp(
    "page.update",
    (ctx, input) => facts.ofFile(ctx, input.fileId, { uploaderOnly: true }),
    async (ctx, input) => {
      const claimed = await claimPending(deps, ctx, input.fileId);
      const key = finalKeyFor(ctx.workspaceId, input.fileId);
      await deps.blob.copy(claimed.uploadKey, key);
      await deps.blob.delete(claimed.uploadKey);
      const sniffed = await sniffMime((await deps.blob.head(key, SNIFF_BYTES)) ?? Buffer.alloc(0));
      if (isTypeMismatch(claimed.mime, sniffed)) return rejectMismatch(deps, claimed);
      const done = await finish(deps, claimed, { sniffed, sha256: await sha256Of(deps.blob, key), key });
      return { file: toMeta(done) };
    },
  );
}
