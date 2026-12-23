import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createLocalBlobStore } from "./local.ts";

const WS_ID = "aaaaaaaa-bbbb-4ccc-8ddd-000000000001";
const FILE_ID = "aaaaaaaa-bbbb-4ccc-8ddd-000000000002";
const VALID_UPLOAD = `${WS_ID}/${FILE_ID}/upload`;
const VALID_FINAL = `${WS_ID}/${FILE_ID}/final`;

async function readStream(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

describe("createLocalBlobStore", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "tn-blob-local-"));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const invalidKeys = [
    "../escape",
    `${WS_ID}/../${FILE_ID}/upload`,
    "/etc/passwd",
    `/${VALID_UPLOAD}`,
    `${WS_ID}/${FILE_ID}/other`,
    `${WS_ID}/${FILE_ID}/upload/extra`,
    "not-a-uuid/not-a-uuid/upload",
    `${WS_ID.toUpperCase()}/${FILE_ID}/upload`,
    `${WS_ID}\\${FILE_ID}\\upload`,
    "",
  ];

  it.each(invalidKeys)("rejects invalid or traversal key: %j", async (badKey) => {
    const store = createLocalBlobStore(root);
    await expect(
      store.put(badKey, Buffer.from("abc"), { contentType: "text/plain", contentLength: 3 }),
    ).rejects.toThrow();
    await expect(store.get(badKey)).rejects.toThrow();
    await expect(store.head(badKey, 4)).rejects.toThrow();
    await expect(store.delete(badKey)).rejects.toThrow();
    await expect(store.copy(badKey, VALID_FINAL)).rejects.toThrow();
    await expect(store.copy(VALID_UPLOAD, badKey)).rejects.toThrow();
  });

  it("supports put, get, head, copy, and delete round-trip with Readable and Buffer", async () => {
    const store = createLocalBlobStore(root);
    const payload = Buffer.from("hello world!");

    await store.put(VALID_UPLOAD, Readable.from([Buffer.from("hello "), Buffer.from("world!")]), {
      contentType: "application/octet-stream",
      contentLength: payload.length,
    });

    const headBuf = await store.head(VALID_UPLOAD, 5);
    expect(headBuf).toEqual(Buffer.from("hello"));

    const got = await store.get(VALID_UPLOAD);
    expect(got).not.toBeNull();
    expect(got!.size).toBe(payload.length);
    expect(await readStream(got!.stream)).toEqual(payload);

    await store.copy(VALID_UPLOAD, VALID_FINAL);
    const copied = await store.get(VALID_FINAL);
    expect(copied).not.toBeNull();
    expect(await readStream(copied!.stream)).toEqual(payload);

    await store.delete(VALID_UPLOAD);
    expect(await store.get(VALID_UPLOAD)).toBeNull();
    expect(await store.head(VALID_UPLOAD, 4)).toBeNull();

    // Deleting a missing key is a no-op
    await expect(store.delete(VALID_UPLOAD)).resolves.toBeUndefined();
  });

  it("aborts streamed writes over declared contentLength and leaves no file behind", async () => {
    const store = createLocalBlobStore(root);
    const oversized = Readable.from([Buffer.from("1234"), Buffer.from("5678")]);

    await expect(
      store.put(VALID_UPLOAD, oversized, {
        contentType: "application/octet-stream",
        contentLength: 5,
      }),
    ).rejects.toThrow(/contentLength/i);

    expect(await store.get(VALID_UPLOAD)).toBeNull();
    const dirEntries = await readdir(path.join(root, WS_ID, FILE_ID));
    expect(dirEntries).toEqual([]);
  });

  it("aborts Buffer writes over declared contentLength", async () => {
    const store = createLocalBlobStore(root);
    await expect(
      store.put(VALID_UPLOAD, Buffer.from("123456"), {
        contentType: "application/octet-stream",
        contentLength: 5,
      }),
    ).rejects.toThrow(/contentLength/i);

    expect(await store.get(VALID_UPLOAD)).toBeNull();
  });

  it("returns null for signed URLs", async () => {
    const store = createLocalBlobStore(root);
    expect(
      await store.signedPutUrl(VALID_UPLOAD, {
        expiresIn: 900,
        contentType: "application/octet-stream",
        contentLength: 10,
      }),
    ).toBeNull();
    expect(
      await store.signedGetUrl(VALID_FINAL, {
        expiresIn: 60,
        disposition: 'inline; filename="a.png"',
        contentType: "image/png",
      }),
    ).toBeNull();
  });
});
