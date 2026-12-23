import { afterAll, beforeAll, describe, expect, it } from "vitest";
import sharp from "sharp";
import { FileId } from "@tn/core/contracts";
import { closeTestDb, getTestDb } from "../../../test/harness/db.ts";
import { runQueuedJobs } from "../../../test/harness/jobs.ts";
import { uploadKeyFor } from "./keys.ts";
import { getFile, patchFile } from "./repo.ts";
import {
  SVG_BYTES,
  createTestFiles,
  jpegWithGpsBytes,
  pngBytes,
  seedFilesScenario,
  type FilesScenario,
  type TestFiles,
} from "./test-helpers.ts";

const db = getTestDb();
let t: TestFiles;
let s: FilesScenario;

beforeAll(async () => {
  t = await createTestFiles(db);
  s = await seedFilesScenario(db);
});

afterAll(async () => {
  await t.close();
  await closeTestDb();
});

/** Declares, "uploads" and completes a file; returns its id. */
async function completed(bytes: Buffer, mime: string, name = "image"): Promise<FileId> {
  const { file } = await t.service.create(s.ownerCtx, { pageId: s.pageId, name, mime, size: bytes.length });
  const id = FileId.parse(file.id);
  await t.blob.put(uploadKeyFor(s.workspaceId, id), bytes, { contentType: "application/octet-stream", contentLength: bytes.length });
  await t.service.complete(s.ownerCtx, { fileId: id });
  return id;
}

const rowOf = async (id: FileId) => {
  const row = await getFile(db.orm, id);
  if (row === null) throw new Error("file row missing");
  return row;
};

async function bytesAt(key: string | null): Promise<Buffer> {
  if (key === null) throw new Error("no key");
  const found = await t.blob.get(key);
  if (found === null) throw new Error(`blob missing: ${key}`);
  const chunks: Buffer[] = [];
  for await (const chunk of found.stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks);
}

describe("file-thumbnail job", () => {
  it("serves a JPEG without its EXIF/GPS and makes a webp thumbnail", async () => {
    const original = await jpegWithGpsBytes();
    expect((await sharp(original).metadata()).exif).toBeDefined();
    const id = await completed(original, "image/jpeg", "photo.jpg");
    await runQueuedJobs(t.jobs, ["file-thumbnail"]);

    const row = await rowOf(id);
    expect(row.status).toBe("ready");
    expect(row.thumbKey).toBe(`${s.workspaceId}/${id}/thumb`);
    expect(row.storageKey).toBe(`${s.workspaceId}/${id}/clean`);
    const served = await bytesAt(row.storageKey);
    const meta = await sharp(served).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.exif).toBeUndefined();
    expect(served.includes(Buffer.from("secret-owner"))).toBe(false);
    expect((await sharp(await bytesAt(row.thumbKey)).metadata()).format).toBe("webp");
    expect(t.blob.has(`${s.workspaceId}/${id}/final`)).toBe(false);
  });

  it("thumbnails never exceed 400 px and are not enlarged", async () => {
    const big = await pngBytes(1200, 600);
    const id = await completed(big, "image/png");
    await runQueuedJobs(t.jobs, ["file-thumbnail"]);
    const thumb = await sharp(await bytesAt((await rowOf(id)).thumbKey)).metadata();
    expect(thumb.width).toBe(400);
    expect(thumb.height).toBe(200);
    const small = await completed(await pngBytes(32, 16), "image/png");
    await runQueuedJobs(t.jobs, ["file-thumbnail"]);
    expect((await sharp(await bytesAt((await rowOf(small)).thumbKey)).metadata()).width).toBe(32);
  });

  it("an image over the pixel limit ends failed and leaves no blob", async () => {
    const huge = await sharp({ create: { width: 7000, height: 6000, channels: 3, background: "#000" } }).png().toBuffer();
    const id = await completed(huge, "image/png");
    await runQueuedJobs(t.jobs, ["file-thumbnail"]);
    const row = await rowOf(id);
    expect(row.status).toBe("failed");
    expect(row.storageKey).toBeNull();
    for (const key of ["upload", "final", "clean", "thumb"]) expect(t.blob.has(`${s.workspaceId}/${id}/${key}`)).toBe(false);
    expect((await t.service.getMeta(s.ownerCtx, { fileId: id })).file.status).toBe("failed");
  });

  it("a corrupt image ends failed", async () => {
    const corrupt = Buffer.concat([(await pngBytes()).subarray(0, 60), Buffer.from("not an image tail")]);
    const id = await completed(corrupt, "image/png");
    await runQueuedJobs(t.jobs, ["file-thumbnail"]);
    expect((await rowOf(id)).status).toBe("failed");
  });

  it("SVG never reaches sharp: no job is queued and the handler leaves a non-raster row alone", async () => {
    await runQueuedJobs(t.jobs, ["file-thumbnail"]);
    const id = await completed(SVG_BYTES, "image/svg+xml", "logo.svg");
    expect(await runQueuedJobs(t.jobs, ["file-thumbnail"])).toBe(0);
    await patchFile(db.orm, id, { status: "processing" });
    await t.thumbnailHandler({ v: 1, workspaceId: s.workspaceId, fileId: id });
    const row = await rowOf(id);
    expect(row.status).toBe("processing");
    expect(row.thumbKey).toBeNull();
    expect((await bytesAt(row.storageKey)).equals(SVG_BYTES)).toBe(true);
  });

  it("running the job twice is a no-op the second time", async () => {
    const id = await completed(await pngBytes(), "image/png");
    await runQueuedJobs(t.jobs, ["file-thumbnail"]);
    const before = await rowOf(id);
    await t.thumbnailHandler({ v: 1, workspaceId: s.workspaceId, fileId: id });
    expect(await rowOf(id)).toEqual(before);
  });
});
