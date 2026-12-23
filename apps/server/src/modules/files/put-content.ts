import type { Readable } from "node:stream";
import { FileId, PageId } from "@tn/core/contracts";
import { AppError } from "../../errors.ts";
import { opAnySession, type AnySessionOp } from "./any-session-op.ts";
import { OCTET_STREAM, type FilesServiceDeps } from "./deps.ts";
import { getFile, type FileRow } from "./repo.ts";
import { limitedBody, type PutGate } from "./put-limits.ts";
import { verifyUploadToken } from "./signing.ts";

export type PutContentInput = {
  fileId: FileId;
  token: string;
  /** The request's `Content-Length`, parsed; undefined when absent or not a number. */
  contentLength: number | undefined;
  body: Readable;
};

/** Token first (so a forged one learns nothing), then the file's page for the team facts. */
async function loadForPut(deps: FilesServiceDeps, input: PutContentInput, now: Date) {
  const file = await getFile(deps.db.orm, input.fileId);
  if (file === null || file.status === "deleted") return null;
  const check = verifyUploadToken(deps.env.betterAuthSecret, { token: input.token, fileId: input.fileId, size: file.size, now });
  if (check === "expired") throw new AppError("UPLOAD_EXPIRED");
  if (check === "invalid") throw new AppError("FORBIDDEN");
  const page = await deps.pages.getFacts(PageId.parse(file.pageId));
  if (page === null || page.workspaceId !== file.workspaceId) return null;
  return { workspaceId: page.workspaceId, teamId: page.teamId, data: file };
}

/** Streams the bytes to the `upload` key. No transaction and no pool connection is held while the body streams. */
async function streamToUploadKey(deps: FilesServiceDeps, file: FileRow, input: PutContentInput): Promise<void> {
  if (input.contentLength !== file.size) throw new AppError("VALIDATION_FAILED", "Content-Length differs from the declared size");
  await deps.blob.put(file.uploadKey, limitedBody(input.body, file.size), { contentType: OCTET_STREAM, contentLength: file.size });
}

/**
 * The local-store upload: a device session of the uploader presents the signed token and streams the body.
 * A file closed (completed or deleted) while the bytes were streaming gets its `upload` object removed again.
 */
export function putContentOp(deps: FilesServiceDeps, gate: PutGate): AnySessionOp<PutContentInput, void> {
  return opAnySession(
    "page.update",
    {
      access: deps.access,
      load: (ctx, input) => loadForPut(deps, input, ctx.now),
      eligible: (user, target) => user.userId === target.data.uploadedBy,
      denied: "FORBIDDEN",
    },
    async (_ctx, input, { user, target }) => {
      if (target.data.status !== "pending") throw new AppError("UPLOAD_CLOSED");
      const release = gate.acquire(user.userId);
      if (release === null) throw new AppError("RATE_LIMITED");
      try {
        await streamToUploadKey(deps, target.data, input);
        const after = await getFile(deps.db.orm, input.fileId);
        if (after?.status !== "pending") {
          await deps.blob.delete(target.data.uploadKey);
          throw new AppError("UPLOAD_CLOSED");
        }
      } finally {
        release();
      }
    },
  );
}
