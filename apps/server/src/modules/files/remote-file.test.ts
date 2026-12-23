import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { pagesPortForTests } from "../../../test/harness/content.ts";
import { closeTestDb, getTestDb } from "../../../test/harness/db.ts";
import type { WriteDeps } from "../../db/withWrite.ts";
import { newId } from "../../ids.ts";
import { createInProcessBus } from "../../infra/bus/inprocess.ts";
import { FetchError, type Fetch, type FetchResponse } from "../../infra/fetch/port.ts";
import { createSafeFetch } from "../../infra/fetch/safe.ts";
import { userCtx } from "../workspaces/test-helpers.ts";
import { createRemoteStores } from "./remote-image.ts";
import { NOT_DOWNLOADED_FILE } from "./remote-file.ts";
import { getFile } from "./repo.ts";
import { MAX_BYTES, createTestFiles, seedFilesScenario, type FilesScenario, type TestFiles } from "./test-helpers.ts";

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

const PDF = Buffer.from("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF");
const PDF_URL = "https://files.example.test/docs/report.pdf";

const ok = (body: Uint8Array, contentType = "application/pdf"): FetchResponse => ({ status: 200, headers: { "content-type": contentType }, body });

function makeStore(fetch: Fetch, log?: { warn(obj: unknown, msg: string): void }) {
  const write: WriteDeps = { pool: db.pool, jobs: t.jobs, bus: createInProcessBus(), newId, afterActivity: [] };
  const pages = pagesPortForTests(db);
  const deps = { db, write, blob: t.blob, pages, env: { filesMaxBytes: MAX_BYTES }, now: () => t.clock.now, newId, fetch };
  return createRemoteStores(log === undefined ? deps : { ...deps, log }).file;
}

const ownerCtx = () => userCtx({ userId: s.ownerId, workspaceId: s.workspaceId, clientMutationId: newId() });

async function fileRow(id: Parameters<typeof getFile>[1]) {
  const row = await getFile(db.orm, id);
  if (row === null) throw new Error("file row missing");
  return row;
}

describe("remote file store", () => {
  it("stores a downloaded PDF with the tag text as its name", async () => {
    const request = vi.fn(async () => ok(PDF));
    const { store } = makeStore({ request });
    const res = await store(ownerCtx(), { originPageId: s.pageId, url: PDF_URL, name: "report.pdf" });
    expect(res.url).toBe(`/api/v1/files/${res.fileId}`);
    const row = await fileRow(res.fileId);
    expect(row).toMatchObject({ name: "report.pdf", mime: "application/pdf", sniffedMime: "application/pdf", status: "ready", pageId: s.pageId });
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ method: "GET", url: PDF_URL, maxBytes: MAX_BYTES, maxRedirects: 3, timeoutMs: 60_000 }));
  });

  it("names the file after the URL when the tag has no text", async () => {
    const { store } = makeStore({ request: async () => ok(PDF) });
    const res = await store(ownerCtx(), { originPageId: s.pageId, url: PDF_URL });
    expect((await fileRow(res.fileId)).name).toBe("report.pdf");
  });

  it("rejects an HTML page, declared or sniffed", async () => {
    const declared = makeStore({ request: async () => ok(PDF, "text/html") });
    await expect(declared.store(ownerCtx(), { originPageId: s.pageId, url: PDF_URL })).rejects.toMatchObject({ code: "FILE_TYPE_MISMATCH" });

    const html = makeStore({ request: async () => ok(Buffer.from("<!doctype html><html></html>"), "text/html") });
    await expect(html.store(ownerCtx(), { originPageId: s.pageId, url: PDF_URL })).rejects.toMatchObject({ code: "FILE_TYPE_MISMATCH" });
  });

  it("maps a too-large download to FILE_TOO_LARGE", async () => {
    const { store } = makeStore({ request: async () => Promise.reject(new FetchError("FETCH_TOO_LARGE")) });
    await expect(store(ownerCtx(), { originPageId: s.pageId, url: PDF_URL })).rejects.toMatchObject({ code: "FILE_TOO_LARGE" });
  });

  it("refuses a private host before connecting, with the generic reason; the detail goes to the log", async () => {
    const transport = vi.fn();
    const fetch = createSafeFetch({ resolve: async () => ["10.0.0.7"], transport, userAgent: "test" });
    const warn = vi.fn();
    const { store } = makeStore(fetch, { warn });
    await expect(store(ownerCtx(), { originPageId: s.pageId, url: PDF_URL })).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
      message: NOT_DOWNLOADED_FILE,
    });
    expect(transport).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ code: "FETCH_BLOCKED" }), "remote file not downloaded");
  });

  it("stores the sniffed type, else application/octet-stream", async () => {
    const { store } = makeStore({ request: async () => ok(Buffer.from("just some bytes, not a known format")) });
    const res = await store(ownerCtx(), { originPageId: s.pageId, url: PDF_URL });
    const row = await fileRow(res.fileId);
    expect(row.sniffedMime).toBeNull();
    expect(row.mime).toBe("application/octet-stream");
  });
});
