import type { Readable } from "node:stream";

export type BlobPutOptions = {
  contentType: string;
  contentLength: number;
};

export type BlobGetResult = {
  stream: Readable;
  size: number;
};

export type BlobSignedGetOptions = {
  expiresIn: number;
  disposition: string;
  contentType: string;
};

export type BlobSignedPutOptions = {
  expiresIn: number;
  contentType: string;
  contentLength: number;
};

/** Vendor-neutral object storage port; local disk and S3-compatible implementations live beside this file. */
export interface BlobStore {
  put(key: string, body: Readable | Buffer, opts: BlobPutOptions): Promise<void>;
  get(key: string): Promise<BlobGetResult | null>;
  head(key: string, bytes: number): Promise<Buffer | null>;
  copy(from: string, to: string): Promise<void>;
  delete(key: string): Promise<void>;
  signedGetUrl(key: string, opts: BlobSignedGetOptions): Promise<string | null>;
  signedPutUrl(key: string, opts: BlobSignedPutOptions): Promise<string | null>;
}
