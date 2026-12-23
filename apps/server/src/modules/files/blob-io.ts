import { createHash } from "node:crypto";
import type { BlobStore } from "../../infra/blob/port.ts";

/** Size of a stored object without reading it, or null when it does not exist. */
export async function blobSize(blob: BlobStore, key: string): Promise<number | null> {
  const found = await blob.get(key);
  if (found === null) return null;
  found.stream.destroy();
  return found.size;
}

export async function sha256Of(blob: BlobStore, key: string): Promise<string> {
  const found = await blob.get(key);
  if (found === null) throw new Error(`blob missing: ${key}`);
  const hash = createHash("sha256");
  for await (const chunk of found.stream) hash.update(chunk);
  return hash.digest("hex");
}

export async function readAll(blob: BlobStore, key: string): Promise<Buffer> {
  const found = await blob.get(key);
  if (found === null) throw new Error(`blob missing: ${key}`);
  const chunks: Buffer[] = [];
  for await (const chunk of found.stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks);
}

/** Deletes every key; one failing delete does not stop the others (the first error is rethrown at the end). */
export async function deleteAll(blob: BlobStore, keys: readonly string[]): Promise<void> {
  const failures: unknown[] = [];
  for (const key of keys) {
    try {
      await blob.delete(key);
    } catch (err) {
      failures.push(err);
    }
  }
  if (failures.length > 0) throw failures[0];
}
