import sharp from "sharp";
import { FileId, WorkspaceId, type FileThumbnailPayload } from "@tn/core/contracts";
import type { Db } from "../../db/client.ts";
import type { BlobStore } from "../../infra/blob/port.ts";
import { deleteAll, readAll } from "./blob-io.ts";
import { cleanKeyFor, finalKeyFor, thumbKeyFor } from "./keys.ts";
import { getFile, patchFileFrom, type FileRow } from "./repo.ts";
import { isRaster } from "./sniff.ts";

export type FileThumbnailDeps = {
  db: Pick<Db, "orm">;
  blob: BlobStore;
  now: () => Date;
  /** Told why a file ended `failed` (for the app's logger); never rethrown, a corrupt image will not heal on retry. */
  onFailure?: (err: unknown, fileId: string) => void;
};

export const THUMB_PIXELS = 400;
export const LIMIT_INPUT_PIXELS = 40_000_000;
export const THUMBNAIL_TIMEOUT_MS = 30_000;

const FORMAT_OF: Readonly<Record<string, "jpeg" | "png" | "webp" | "avif" | "gif">> = {
  "image/jpeg": "jpeg",
  "image/png": "png",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/gif": "gif",
};

type Rendered = { clean: Buffer; thumb: Buffer };

/**
 * Decodes with a pixel cap, re-encodes without metadata (sharp drops EXIF/GPS/ICC unless asked to keep them;
 * `.rotate()` applies the orientation first) and makes a 400 px webp thumbnail of the first frame.
 * A GIF keeps its animation in the clean copy.
 */
async function render(input: Buffer, mime: string): Promise<Rendered> {
  const format = FORMAT_OF[mime];
  if (format === undefined) throw new Error(`not a raster type: ${mime}`);
  const base = { limitInputPixels: LIMIT_INPUT_PIXELS, failOn: "error" } as const;
  const clean = await sharp(input, { ...base, pages: format === "gif" ? -1 : 1 }).rotate().toFormat(format).toBuffer();
  const thumb = await sharp(input, { ...base, pages: 1 })
    .rotate()
    .resize({ width: THUMB_PIXELS, height: THUMB_PIXELS, fit: "inside", withoutEnlargement: true })
    .webp()
    .toBuffer();
  return { clean, thumb };
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("thumbnail timed out")), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

async function fail(deps: FileThumbnailDeps, file: FileRow): Promise<void> {
  const id = FileId.parse(file.id);
  const workspaceId = WorkspaceId.parse(file.workspaceId);
  const patched = await patchFileFrom(deps.db.orm, { fileId: id, from: "processing" }, {
    status: "failed",
    processedAt: deps.now(),
    storageKey: null,
    thumbKey: null,
  });
  if (patched !== null) {
    await deleteAll(deps.blob, [finalKeyFor(workspaceId, id), cleanKeyFor(workspaceId, id), thumbKeyFor(workspaceId, id)]);
  }
}

async function publish(deps: FileThumbnailDeps, file: FileRow, out: Rendered): Promise<void> {
  const id = FileId.parse(file.id);
  const workspaceId = WorkspaceId.parse(file.workspaceId);
  const keys = { final: finalKeyFor(workspaceId, id), clean: cleanKeyFor(workspaceId, id), thumb: thumbKeyFor(workspaceId, id) };
  const mime = file.sniffedMime ?? "application/octet-stream";
  await deps.blob.put(keys.clean, out.clean, { contentType: mime, contentLength: out.clean.length });
  await deps.blob.put(keys.thumb, out.thumb, { contentType: "image/webp", contentLength: out.thumb.length });
  const ready = await patchFileFrom(deps.db.orm, { fileId: id, from: "processing" }, {
    storageKey: keys.clean,
    thumbKey: keys.thumb,
    status: "ready",
    processedAt: deps.now(),
  });
  // The file was deleted while we worked: leave nothing behind. Otherwise the unstripped original goes.
  await deleteAll(deps.blob, ready === null ? [keys.clean, keys.thumb] : [keys.final]);
}

/**
 * Job `file-thumbnail`: strips metadata from a raster image, makes its thumbnail and flips it to `ready`.
 * Only a `processing` file with a sniffed raster type is touched, so SVG and other types never reach sharp and
 * a repeated job is a no-op. Any failure (corrupt image, too many pixels, 30 s timeout) ends in `failed`.
 */
export function createFileThumbnailHandler(deps: FileThumbnailDeps): (payload: FileThumbnailPayload) => Promise<void> {
  return async (payload) => {
    const file = await getFile(deps.db.orm, payload.fileId);
    if (file === null || file.workspaceId !== payload.workspaceId || file.status !== "processing") return;
    if (!isRaster(file.sniffedMime) || file.sniffedMime === null || file.storageKey === null) return;
    try {
      const original = await readAll(deps.blob, file.storageKey);
      await publish(deps, file, await withTimeout(render(original, file.sniffedMime), THUMBNAIL_TIMEOUT_MS));
    } catch (err) {
      deps.onFailure?.(err, file.id);
      await fail(deps, file);
    }
  };
}
