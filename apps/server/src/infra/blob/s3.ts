import { Readable } from "node:stream";
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
  type S3ClientConfig,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type {
  BlobGetResult,
  BlobPutOptions,
  BlobSignedGetOptions,
  BlobSignedPutOptions,
  BlobStore,
} from "./port.ts";

export type S3BlobStoreConfig = {
  bucket: string;
  region: string;
  endpoint: string | null;
  accessKeyId: string;
  secretAccessKey: string;
};

function isS3ErrorCode(err: unknown, names: readonly string[], status: number): boolean {
  if (!(err instanceof Error)) return false;
  if (names.includes(err.name)) return true;
  if ("$metadata" in err && typeof err.$metadata === "object" && err.$metadata !== null) {
    const meta = err.$metadata;
    if ("httpStatusCode" in meta && meta.httpStatusCode === status) return true;
  }
  return false;
}

function isNotFoundError(err: unknown): boolean {
  return isS3ErrorCode(err, ["NoSuchKey", "NotFound"], 404);
}

function isInvalidRangeError(err: unknown): boolean {
  return isS3ErrorCode(err, ["InvalidRange"], 416);
}

function encodeCopySource(bucket: string, key: string): string {
  const encodedKey = key.split("/").map(encodeURIComponent).join("/");
  return `${bucket}/${encodedKey}`;
}

function buildS3Client(config: S3BlobStoreConfig): S3Client {
  const clientConfig: S3ClientConfig = {
    region: config.region,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
  };
  if (config.endpoint !== null) {
    clientConfig.endpoint = config.endpoint;
    clientConfig.forcePathStyle = true;
  }
  return new S3Client(clientConfig);
}

async function getS3Object(client: S3Client, bucket: string, key: string): Promise<BlobGetResult | null> {
  try {
    const res = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    if (!(res.Body instanceof Readable)) {
      throw new Error("S3 GetObject response body is not a Readable stream");
    }
    return { stream: res.Body, size: res.ContentLength ?? 0 };
  } catch (err) {
    if (isNotFoundError(err)) return null;
    throw err;
  }
}

async function headS3Object(opts: {
  client: S3Client;
  bucket: string;
  key: string;
  bytes: number;
}): Promise<Buffer | null> {
  const len = Math.max(0, opts.bytes);
  const range = len > 0 ? `bytes=0-${len - 1}` : "bytes=0-0";
  try {
    const res = await opts.client.send(
      new GetObjectCommand({ Bucket: opts.bucket, Key: opts.key, Range: range }),
    );
    if (len === 0) {
      if (res.Body instanceof Readable) res.Body.destroy();
      return Buffer.alloc(0);
    }
    if (!res.Body) return Buffer.alloc(0);
    const bytesArray = await res.Body.transformToByteArray();
    return Buffer.from(bytesArray.subarray(0, len));
  } catch (err) {
    if (isNotFoundError(err)) return null;
    if (isInvalidRangeError(err)) return Buffer.alloc(0);
    throw err;
  }
}

/** S3-compatible `BlobStore` using `@aws-sdk/client-s3` and presigned URLs. */
export function createS3BlobStore(config: S3BlobStoreConfig, clientOverride?: S3Client): BlobStore {
  const client = clientOverride ?? buildS3Client(config);
  const { bucket } = config;

  return {
    async put(key: string, body: Readable | Buffer, opts: BlobPutOptions): Promise<void> {
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: body,
          ContentType: opts.contentType,
          ContentLength: opts.contentLength,
        }),
      );
    },

    get: (key: string) => getS3Object(client, bucket, key),
    head: (key: string, bytes: number) => headS3Object({ client, bucket, key, bytes }),

    async copy(from: string, to: string): Promise<void> {
      await client.send(
        new CopyObjectCommand({
          Bucket: bucket,
          CopySource: encodeCopySource(bucket, from),
          Key: to,
        }),
      );
    },

    async delete(key: string): Promise<void> {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    },

    async signedGetUrl(key: string, opts: BlobSignedGetOptions): Promise<string | null> {
      const command = new GetObjectCommand({
        Bucket: bucket,
        Key: key,
        ResponseContentDisposition: opts.disposition,
        ResponseContentType: opts.contentType,
      });
      return getSignedUrl(client, command, { expiresIn: opts.expiresIn });
    },

    async signedPutUrl(key: string, opts: BlobSignedPutOptions): Promise<string | null> {
      const command = new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        ContentType: opts.contentType,
        ContentLength: opts.contentLength,
      });
      return getSignedUrl(client, command, {
        expiresIn: opts.expiresIn,
        signableHeaders: new Set(["content-type", "content-length"]),
      });
    },
  };
}
