import { FileId, PageId, type FileResponse } from "@tn/core/contracts";
import { AppError } from "../../errors.ts";
import type { Op } from "../workspaces/index.ts";
import { readAll } from "./blob-io.ts";
import { opAnySession, type AnySessionOp } from "./any-session-op.ts";
import type { FilesServiceDeps } from "./deps.ts";
import { servingHeaders, thumbHeaders } from "./disposition.ts";
import type { FileFacts } from "./facts.ts";
import { toMeta, type FileDownload } from "./meta.ts";
import { getFile, type FileRow } from "./repo.ts";
import { userOp } from "./user-op.ts";

const SIGNED_GET_SECONDS = 60;

/** Metadata of one file, for polling `processing` → `ready`. A session op: the caller pins an account. */
export function getMetaOp(deps: FilesServiceDeps, facts: FileFacts): Op<{ fileId: FileId }, FileResponse> {
  return userOp(
    "page.read",
    (ctx, input) => facts.ofFile(ctx, input.fileId),
    async (ctx, input) => {
      const row = await getFile(deps.db.orm, input.fileId);
      if (row === null || row.workspaceId !== ctx.workspaceId || row.status === "deleted") throw new AppError("NOT_FOUND");
      return { file: toMeta(row) };
    },
  );
}

/** The stored bytes of a `ready` file (for an image, the stripped copy), read whole by code that packs it. */
export function readBytesOp(deps: FilesServiceDeps, facts: FileFacts): Op<{ fileId: FileId }, Buffer> {
  return userOp(
    "page.read",
    (ctx, input) => facts.ofFile(ctx, input.fileId),
    async (ctx, input) => {
      const row = await getFile(deps.db.orm, input.fileId);
      if (row === null || row.workspaceId !== ctx.workspaceId || row.status !== "ready" || row.storageKey === null) throw new AppError("NOT_FOUND");
      return readAll(deps.blob, row.storageKey);
    },
  );
}

/** A served file is `ready`, its origin page still exists in the file's workspace, and the key it serves from is set. */
async function loadServable(deps: FilesServiceDeps, fileId: FileId, which: "content" | "thumb") {
  const file = await getFile(deps.db.orm, fileId);
  if (file === null || file.status !== "ready") return null;
  const key = which === "thumb" ? file.thumbKey : file.storageKey;
  if (key === null) return null;
  const page = await deps.pages.getFacts(PageId.parse(file.pageId));
  if (page === null || page.workspaceId !== file.workspaceId) return null;
  return { workspaceId: page.workspaceId, teamId: page.teamId, data: { file, key } };
}

async function download(
  deps: FilesServiceDeps,
  found: { file: FileRow; key: string },
  headers: Record<string, string>,
): Promise<FileDownload> {
  const contentType = headers["Content-Type"] ?? "application/octet-stream";
  const url = await deps.blob.signedGetUrl(found.key, {
    expiresIn: SIGNED_GET_SECONDS,
    disposition: headers["Content-Disposition"] ?? "attachment",
    contentType,
  });
  // A plain-http store would be blocked by the CSP `img-src https:`, so it is streamed through us instead.
  if (url !== null && url.startsWith("https://")) return { kind: "redirect", url };
  const blob = await deps.blob.get(found.key);
  if (blob === null) throw new AppError("NOT_FOUND");
  return { kind: "stream", stream: blob.stream, size: blob.size, headers: { ...headers, "Content-Length": String(blob.size) } };
}

function readOp(deps: FilesServiceDeps, which: "content" | "thumb"): AnySessionOp<{ fileId: FileId }, FileDownload> {
  return opAnySession(
    "page.read",
    { access: deps.access, load: (_ctx, input) => loadServable(deps, input.fileId, which) },
    async (_ctx, _input, { target }) => {
      const { file, key } = target.data;
      return download(deps, { file, key }, which === "thumb" ? thumbHeaders(file) : servingHeaders(file));
    },
  );
}

/**
 * Header-less download: any device session whose user may read the origin page gets the bytes; every
 * other case (unknown, not ready, page gone, no access) is the same 404. Images are always the stripped copy.
 */
export const readContentOp = (deps: FilesServiceDeps): AnySessionOp<{ fileId: FileId }, FileDownload> => readOp(deps, "content");
export const readThumbOp = (deps: FilesServiceDeps): AnySessionOp<{ fileId: FileId }, FileDownload> => readOp(deps, "thumb");
