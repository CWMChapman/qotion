import { CopyObjectCommand, GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { describe, expect, it, vi } from "vitest";
import { createBlobStore } from "./index.ts";
import { createS3BlobStore, type S3BlobStoreConfig } from "./s3.ts";

const KEY_UPLOAD = "00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000002/upload";
const KEY_FINAL = "00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000002/final";

const S3_CONFIG: S3BlobStoreConfig = {
  bucket: "tn-test-bucket",
  region: "us-east-1",
  endpoint: null,
  accessKeyId: "test-access-key",
  secretAccessKey: "test-secret-key",
};

describe("createS3BlobStore", () => {
  it("presigns PUT URL binding content-length and content-type (no network)", async () => {
    const store = createS3BlobStore(S3_CONFIG);
    const signed = await store.signedPutUrl(KEY_UPLOAD, {
      expiresIn: 900,
      contentType: "application/octet-stream",
      contentLength: 1234,
    });

    expect(signed).not.toBeNull();
    const url = new URL(signed!);
    expect(url.searchParams.get("X-Amz-Algorithm")).toBe("AWS4-HMAC-SHA256");
    expect(url.searchParams.get("X-Amz-Expires")).toBe("900");
    const signedHeaders = (url.searchParams.get("X-Amz-SignedHeaders") ?? "").split(";");
    expect(signedHeaders).toContain("content-length");
    expect(signedHeaders).toContain("content-type");
  });

  it("presigns GET URL forcing ResponseContentDisposition and ResponseContentType (no network)", async () => {
    const store = createS3BlobStore({
      ...S3_CONFIG,
      endpoint: "https://s3.example.test",
    });
    const signed = await store.signedGetUrl(KEY_FINAL, {
      expiresIn: 60,
      disposition: "attachment; filename*=UTF-8''report.pdf",
      contentType: "application/pdf",
    });

    expect(signed).not.toBeNull();
    const url = new URL(signed!);
    expect(url.origin).toBe("https://s3.example.test");
    expect(url.pathname).toBe(`/tn-test-bucket/${KEY_FINAL}`);
    expect(url.searchParams.get("response-content-disposition")).toBe(
      "attachment; filename*=UTF-8''report.pdf",
    );
    expect(url.searchParams.get("response-content-type")).toBe("application/pdf");
    expect(url.searchParams.get("X-Amz-Expires")).toBe("60");
  });

  it("issues CopyObjectCommand on copy and returns null on NoSuchKey", async () => {
    const send = vi.fn(async (cmd: unknown) => {
      if (cmd instanceof GetObjectCommand) {
        const err = new Error("NoSuchKey");
        err.name = "NoSuchKey";
        throw err;
      }
      return {};
    });
    const fakeClient = { send } as unknown as S3Client;
    const store = createS3BlobStore(S3_CONFIG, fakeClient);

    await store.copy(KEY_UPLOAD, KEY_FINAL);
    expect(send).toHaveBeenCalledTimes(1);
    const copyCmd = send.mock.calls[0]?.[0];
    expect(copyCmd).toBeInstanceOf(CopyObjectCommand);
    expect((copyCmd as CopyObjectCommand).input).toEqual({
      Bucket: "tn-test-bucket",
      CopySource: `tn-test-bucket/${KEY_UPLOAD}`,
      Key: KEY_FINAL,
    });

    expect(await store.get(KEY_FINAL)).toBeNull();
  });
});

describe("createBlobStore", () => {
  it("selects local or s3 adapter from env.storage", async () => {
    const local = createBlobStore({ storage: { kind: "local", root: "/tmp/tn-unused" } });
    expect(
      await local.signedPutUrl(KEY_UPLOAD, {
        expiresIn: 60,
        contentType: "application/octet-stream",
        contentLength: 10,
      }),
    ).toBeNull();

    const s3 = createBlobStore({ storage: { kind: "s3", ...S3_CONFIG } });
    expect(
      await s3.signedPutUrl(KEY_UPLOAD, {
        expiresIn: 60,
        contentType: "application/octet-stream",
        contentLength: 10,
      }),
    ).toContain("X-Amz-Signature=");
  });
});
