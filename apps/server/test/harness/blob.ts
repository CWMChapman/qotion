import { Readable } from "node:stream";
import type { BlobGetResult, BlobPutOptions, BlobStore } from "../../src/infra/blob/port.ts";

type StoredBlob = {
  data: Buffer;
  contentType: string;
};

export type MemoryBlobStore = BlobStore & {
  has(key: string): boolean;
  clear(): void;
};

async function toBuffer(body: Readable | Buffer): Promise<Buffer> {
  if (Buffer.isBuffer(body)) return Buffer.from(body);
  const chunks: Buffer[] = [];
  for await (const chunk of body) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

/** In-memory `BlobStore` fake for tests (signed URLs return null, matching local disk storage). */
export function createMemoryBlobStore(): MemoryBlobStore {
  const entries = new Map<string, StoredBlob>();

  return {
    async put(key: string, body: Readable | Buffer, opts: BlobPutOptions): Promise<void> {
      const data = await toBuffer(body);
      entries.set(key, { data, contentType: opts.contentType });
    },

    async get(key: string): Promise<BlobGetResult | null> {
      const entry = entries.get(key);
      if (!entry) return null;
      return { stream: Readable.from(entry.data), size: entry.data.length };
    },

    async head(key: string, bytes: number): Promise<Buffer | null> {
      const entry = entries.get(key);
      if (!entry) return null;
      return Buffer.from(entry.data.subarray(0, Math.max(0, bytes)));
    },

    async copy(from: string, to: string): Promise<void> {
      const entry = entries.get(from);
      if (!entry) throw new Error(`Blob not found: ${from}`);
      entries.set(to, { data: Buffer.from(entry.data), contentType: entry.contentType });
    },

    async delete(key: string): Promise<void> {
      entries.delete(key);
    },

    async signedGetUrl(): Promise<string | null> {
      return null;
    },

    async signedPutUrl(): Promise<string | null> {
      return null;
    },

    has(key: string): boolean {
      return entries.has(key);
    },

    clear(): void {
      entries.clear();
    },
  };
}
