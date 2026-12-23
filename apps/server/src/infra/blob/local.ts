import { randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { copyFile, mkdir, open, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Transform, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { AppError } from "../../errors.ts";
import type { BlobGetResult, BlobPutOptions, BlobStore } from "./port.ts";

const BLOB_KEY_RE = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\/(upload|final|clean|thumb)$/;

function isEnoent(err: unknown): boolean {
  return err instanceof Error && "code" in err && err.code === "ENOENT";
}

function resolveSafePath(rootPath: string, key: string): string {
  if (!BLOB_KEY_RE.test(key)) {
    throw new AppError("VALIDATION_FAILED", "Invalid blob key");
  }
  const resolved = path.resolve(rootPath, key);
  if (!resolved.startsWith(rootPath + path.sep)) {
    throw new AppError("VALIDATION_FAILED", "Blob key escapes storage root");
  }
  return resolved;
}

function createByteLimitTransform(maxBytes: number): Transform {
  let written = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      written += chunk.length;
      if (written > maxBytes) {
        callback(new AppError("PAYLOAD_TOO_LARGE", "Blob exceeds declared contentLength"));
        return;
      }
      callback(null, chunk);
    },
  });
}

async function writeAtomicStream(
  targetPath: string,
  body: Readable | Buffer,
  contentLength: number,
): Promise<void> {
  if (!Number.isFinite(contentLength) || contentLength < 0) {
    throw new AppError("VALIDATION_FAILED", "Invalid contentLength");
  }
  await mkdir(path.dirname(targetPath), { recursive: true });
  const tempPath = `${targetPath}.tmp-${randomUUID()}`;
  try {
    if (Buffer.isBuffer(body)) {
      if (body.length > contentLength) {
        throw new AppError("PAYLOAD_TOO_LARGE", "Blob exceeds declared contentLength");
      }
      const out = createWriteStream(tempPath);
      out.end(body);
      await new Promise<void>((resolve, reject) => {
        out.on("finish", resolve);
        out.on("error", reject);
      });
    } else {
      await pipeline(body, createByteLimitTransform(contentLength), createWriteStream(tempPath));
    }
    await rename(tempPath, targetPath);
  } catch (err) {
    await rm(tempPath, { force: true }).catch(() => undefined);
    throw err;
  }
}

async function readHeadBytes(targetPath: string, bytes: number): Promise<Buffer | null> {
  let handle;
  try {
    handle = await open(targetPath, "r");
  } catch (err) {
    if (isEnoent(err)) return null;
    throw err;
  }
  try {
    const len = Math.max(0, bytes);
    if (len === 0) return Buffer.alloc(0);
    const buf = Buffer.alloc(len);
    const { bytesRead } = await handle.read(buf, 0, len, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/** Local filesystem `BlobStore` with key validation, path-traversal guard, and atomic writes. */
export function createLocalBlobStore(root: string): BlobStore {
  const rootPath = path.resolve(root);

  return {
    async put(key: string, body: Readable | Buffer, opts: BlobPutOptions): Promise<void> {
      const targetPath = resolveSafePath(rootPath, key);
      await writeAtomicStream(targetPath, body, opts.contentLength);
    },

    async get(key: string): Promise<BlobGetResult | null> {
      const targetPath = resolveSafePath(rootPath, key);
      try {
        const info = await stat(targetPath);
        if (!info.isFile()) return null;
        return { stream: createReadStream(targetPath), size: info.size };
      } catch (err) {
        if (isEnoent(err)) return null;
        throw err;
      }
    },

    async head(key: string, bytes: number): Promise<Buffer | null> {
      const targetPath = resolveSafePath(rootPath, key);
      return readHeadBytes(targetPath, bytes);
    },

    async copy(from: string, to: string): Promise<void> {
      const fromPath = resolveSafePath(rootPath, from);
      const toPath = resolveSafePath(rootPath, to);
      await mkdir(path.dirname(toPath), { recursive: true });
      const tempPath = `${toPath}.tmp-${randomUUID()}`;
      try {
        await copyFile(fromPath, tempPath);
        await rename(tempPath, toPath);
      } catch (err) {
        await rm(tempPath, { force: true }).catch(() => undefined);
        throw err;
      }
    },

    async delete(key: string): Promise<void> {
      const targetPath = resolveSafePath(rootPath, key);
      await rm(targetPath, { force: true });
    },

    async signedGetUrl(): Promise<string | null> {
      return null;
    },

    async signedPutUrl(): Promise<string | null> {
      return null;
    },
  };
}
