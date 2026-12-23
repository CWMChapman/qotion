import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FileId, PageId } from "@tn/core/contracts";
import { FIXED_NOW } from "../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../test/harness/db.ts";
import { newId } from "../../ids.ts";
import { uploadKeyFor } from "./keys.ts";
import { getFile, patchFile } from "./repo.ts";
import { fileRefs } from "./tables.ts";
import { createTestFiles, seedFilesScenario, type FilesScenario, type TestFiles } from "./test-helpers.ts";

const db = getTestDb();
let t: TestFiles;
let s: FilesScenario;

const BASE = FIXED_NOW;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const at = (ms: number): Date => new Date(BASE.getTime() + ms);

beforeAll(async () => {
  s = await seedFilesScenario(db);
  // The GC reads the whole table; scoping it keeps it off rows that test files running in parallel are using.
  t = await createTestFiles(db, { gcWorkspaceIds: [s.workspaceId] });
});

afterAll(async () => {
  await t.close();
  await closeTestDb();
});

async function declared(over: { mime?: string; complete?: boolean } = {}): Promise<FileId> {
  const bytes = Buffer.from("some file bytes");
  const { file } = await t.service.create(s.ownerCtx, { pageId: s.pageId, name: "f.txt", mime: over.mime ?? "text/plain", size: bytes.length });
  const id = FileId.parse(file.id);
  await t.blob.put(uploadKeyFor(s.workspaceId, id), bytes, { contentType: "application/octet-stream", contentLength: bytes.length });
  if (over.complete === true) await t.service.complete(s.ownerCtx, { fileId: id });
  return id;
}

const rowOf = async (id: FileId) => {
  const row = await getFile(db.orm, id);
  if (row === null) throw new Error("file row missing");
  return row;
};

const addRef = (fileId: FileId, pageId: PageId) =>
  db.orm.insert(fileRefs).values({ workspaceId: s.workspaceId, fileId, pageId });

const runGc = async (now: Date): Promise<void> => {
  t.clock.now = now;
  await t.gcHandler({ v: 1 });
};

const hasAnyBlob = (id: FileId): boolean =>
  ["upload", "final", "clean", "thumb"].some((k) => t.blob.has(`${s.workspaceId}/${id}/${k}`));

describe("file-gc job", () => {
  it("removes pending files older than 24 h with their blobs, keeps younger ones", async () => {
    t.clock.now = BASE;
    const old = await declared();
    t.clock.now = at(20 * HOUR);
    const young = await declared();
    await runGc(at(25 * HOUR));
    expect((await rowOf(old)).status).toBe("deleted");
    expect(hasAnyBlob(old)).toBe(false);
    expect((await rowOf(young)).status).toBe("pending");
    expect(hasAnyBlob(young)).toBe(true);
  });

  it("removes processing files stuck for more than 24 h", async () => {
    t.clock.now = BASE;
    const stuck = await declared({ complete: true });
    await patchFile(db.orm, stuck, { status: "processing" });
    await runGc(at(25 * HOUR));
    expect((await rowOf(stuck)).status).toBe("deleted");
    expect(hasAnyBlob(stuck)).toBe(false);
  });

  it("removes the upload object of a file that is no longer pending (a late PUT)", async () => {
    t.clock.now = BASE;
    const id = await declared({ complete: true });
    const key = uploadKeyFor(s.workspaceId, id);
    await t.blob.put(key, Buffer.from("late bytes"), { contentType: "application/octet-stream", contentLength: 10 });
    await runGc(at(HOUR));
    expect(t.blob.has(key)).toBe(false);
    const row = await rowOf(id);
    expect(row.status).toBe("ready");
    expect(t.blob.has(`${s.workspaceId}/${id}/final`)).toBe(true);
  });

  it("leaves the upload object of a file completed moments ago (its copy may still be running)", async () => {
    t.clock.now = BASE;
    const id = await declared({ complete: true });
    const key = uploadKeyFor(s.workspaceId, id);
    await t.blob.put(key, Buffer.from("x"), { contentType: "application/octet-stream", contentLength: 1 });
    await runGc(at(60_000));
    expect(t.blob.has(key)).toBe(true);
  });

  it("drops references of pages that no longer exist and starts the unreferenced clock", async () => {
    t.clock.now = BASE;
    const id = await declared({ complete: true });
    await addRef(id, PageId.parse(newId()));
    await addRef(id, s.pageId);
    await runGc(at(HOUR));
    const refs = await db.orm.select().from(fileRefs).where(eq(fileRefs.fileId, id));
    expect(refs.map((r) => r.pageId)).toEqual([s.pageId]);
    expect((await rowOf(id)).unreferencedSince).toBeNull();

    await db.orm.delete(fileRefs).where(eq(fileRefs.fileId, id));
    await addRef(id, PageId.parse(newId()));
    await runGc(at(2 * HOUR));
    expect((await rowOf(id)).unreferencedSince).toEqual(at(2 * HOUR));
  });

  it("deletes files unreferenced for more than 30 days; keeps the rest; clears the clock of referenced ones", async () => {
    t.clock.now = BASE;
    const gone = await declared({ complete: true });
    const recent = await declared({ complete: true });
    const referenced = await declared({ complete: true });
    await addRef(referenced, s.pageId);
    await patchFile(db.orm, gone, { unreferencedSince: at(-31 * DAY) });
    await patchFile(db.orm, recent, { unreferencedSince: at(-10 * DAY) });
    await patchFile(db.orm, referenced, { unreferencedSince: at(-40 * DAY) });

    await runGc(BASE);

    expect((await rowOf(gone)).status).toBe("deleted");
    expect(hasAnyBlob(gone)).toBe(false);
    expect((await rowOf(recent)).status).toBe("ready");
    expect(hasAnyBlob(recent)).toBe(true);
    const keep = await rowOf(referenced);
    expect(keep.status).toBe("ready");
    expect(keep.unreferencedSince).toBeNull();
  });

  it("a ready file with no reference gets its clock started, not deleted", async () => {
    t.clock.now = BASE;
    const id = await declared({ complete: true });
    await runGc(BASE);
    const row = await rowOf(id);
    expect(row.status).toBe("ready");
    expect(row.unreferencedSince).toEqual(BASE);
  });

  it("a second run changes nothing", async () => {
    t.clock.now = BASE;
    const id = await declared({ complete: true });
    await runGc(at(HOUR));
    const first = await rowOf(id);
    await runGc(at(HOUR));
    expect(await rowOf(id)).toEqual(first);
  });
});
