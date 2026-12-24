import { PageId } from "@tn/core/contracts";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { pagesPortForTests, seedPage } from "../../../test/harness/content.ts";
import { closeTestDb, getTestDb } from "../../../test/harness/db.ts";
import type { WriteDeps } from "../../db/withWrite.ts";
import { newId } from "../../ids.ts";
import { createInProcessBus } from "../../infra/bus/inprocess.ts";
import { FetchError, type Fetch, type FetchResponse } from "../../infra/fetch/port.ts";
import { createSafeFetch } from "../../infra/fetch/safe.ts";
import { isOp } from "../workspaces/index.ts";
import { userCtx } from "../workspaces/test-helpers.ts";
import { createRemoteImageStore, NOT_DOWNLOADED, REMOTE_IMAGE_CONCURRENCY, remoteImageName } from "./remote-image.ts";
import { getFile, refsOfPage } from "./repo.ts";
import { MAX_BYTES, SVG_BYTES, createTestFiles, pngBytes, seedFilesScenario, type FilesScenario, type TestFiles } from "./test-helpers.ts";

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

const ok = (body: Uint8Array, contentType = "image/png"): FetchResponse => ({ status: 200, headers: { "content-type": contentType }, body });

function makeStore(fetch: Fetch, log?: { warn(obj: unknown, msg: string): void }) {
  const write: WriteDeps = { pool: db.pool, jobs: t.jobs, bus: createInProcessBus(), newId, afterActivity: [] };
  const pages = pagesPortForTests(db);
  const deps = { db, write, blob: t.blob, pages, env: { filesMaxBytes: MAX_BYTES }, now: () => t.clock.now, newId, fetch };
  return createRemoteImageStore(log === undefined ? deps : { ...deps, log });
}

const ownerCtx = () => userCtx({ userId: s.ownerId, workspaceId: s.workspaceId, clientMutationId: newId() });
const URL_A = "https://prod-files-secure.s3.us-west-2.amazonaws.com/x/y/chart%20one.png?X-Amz-Signature=abc";

describe("remote image store", () => {
  it("is a guarded op that stores a fetched PNG like an upload, asking for at most a few redirects and the upload limit", async () => {
    const request = vi.fn(async () => ok(await pngBytes(8, 8)));
    const { store } = makeStore({ request });
    expect(isOp(store)).toBe(true);
    const res = await store(ownerCtx(), { originPageId: s.pageId, url: URL_A });
    expect(res.url).toBe(`/api/v1/files/${res.fileId}`);
    const row = await getFile(db.orm, res.fileId);
    expect(row).toMatchObject({ name: "chart one.png", mime: "image/png", sniffedMime: "image/png", status: "ready", pageId: s.pageId });
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ method: "GET", url: URL_A, maxBytes: MAX_BYTES, maxRedirects: 3 }));
  });

  it.each([
    ["HTML served as an image", ok(Buffer.from("<html>hi</html>"))],
    ["a PNG declared as text/html", ok(Buffer.alloc(0), "text/html")],
    ["an SVG (no magic bytes, never rendered inline)", ok(SVG_BYTES, "image/svg+xml")],
  ])("refuses %s with FILE_TYPE_MISMATCH", async (_label, response) => {
    const body = response.headers["content-type"] === "text/html" ? await pngBytes(4, 4) : response.body;
    const { store } = makeStore({ request: async () => ({ ...response, body }) });
    await expect(store(ownerCtx(), { originPageId: s.pageId, url: URL_A })).rejects.toMatchObject({ code: "FILE_TYPE_MISMATCH" });
  });

  it("refuses a non-2xx answer", async () => {
    const { store } = makeStore({ request: async () => ({ status: 403, headers: {}, body: Buffer.from("denied") }) });
    await expect(store(ownerCtx(), { originPageId: s.pageId, url: URL_A })).rejects.toMatchObject({ code: "VALIDATION_FAILED", message: "the host answered 403" });
  });

  it.each([
    ["a host resolving to a private address", "https://images.example.com/a.png", ["10.0.0.7"]],
    ["a tailnet address", "https://100.101.102.103/a.png", []],
    ["loopback", "https://127.0.0.1/a.png", []],
    ["plain http", "http://images.example.com/a.png", ["8.8.8.8"]],
  ])("refuses %s before connecting (real safe fetch), with the generic reason; the detail goes to the log", async (_label, url, ips) => {
    const transport = vi.fn();
    const fetch = createSafeFetch({ resolve: async () => ips, transport, userAgent: "test" });
    const warn = vi.fn();
    const { store } = makeStore(fetch, { warn });
    await expect(store(ownerCtx(), { originPageId: s.pageId, url })).rejects.toMatchObject({ code: "VALIDATION_FAILED", message: NOT_DOWNLOADED });
    expect(transport).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ code: "FETCH_BLOCKED" }), "remote image not downloaded");
  });

  it("answers a blocked, unresolvable or unreachable host alike", async () => {
    for (const code of ["FETCH_BLOCKED", "FETCH_FAILED", "FETCH_TIMEOUT"] as const) {
      const { store } = makeStore({ request: async () => Promise.reject(new FetchError(code, "detail")) });
      await expect(store(ownerCtx(), { originPageId: s.pageId, url: URL_A })).rejects.toMatchObject({ message: NOT_DOWNLOADED });
    }
  });

  it("downloads at most REMOTE_IMAGE_CONCURRENCY images at once across all callers", async () => {
    const png = await pngBytes(4, 4);
    const releases: Array<() => void> = [];
    let inFlight = 0;
    let peak = 0;
    const request = async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise<void>((resolve) => releases.push(resolve));
      inFlight -= 1;
      return ok(png);
    };
    const { store } = makeStore({ request });
    let settled = 0;
    const total = REMOTE_IMAGE_CONCURRENCY + 3;
    const calls = Array.from({ length: total }, () => store(ownerCtx(), { originPageId: s.pageId, url: URL_A }).finally(() => (settled += 1)));
    await vi.waitFor(() => expect(releases.length).toBe(REMOTE_IMAGE_CONCURRENCY));
    while (settled < total) {
      releases.shift()?.();
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    await Promise.all(calls);
    expect(peak).toBe(REMOTE_IMAGE_CONCURRENCY);
  });

  it("keeps every reference when images are saved to one page at the same time", async () => {
    const png = await pngBytes(4, 4);
    const { store } = makeStore({ request: async () => ok(png) });
    for (let round = 0; round < 10; round += 1) {
      const pageId = await seedPage(db.orm, { workspaceId: s.workspaceId, teamId: s.teamId, createdBy: s.ownerId });
      const saved = await Promise.all(Array.from({ length: REMOTE_IMAGE_CONCURRENCY }, () => store(ownerCtx(), { originPageId: pageId, url: URL_A })));
      const refs = await refsOfPage(db.orm, s.workspaceId, pageId);
      expect([...refs].sort()).toEqual(saved.map((file) => file.fileId).sort());
    }
  });

  it("maps a too-large download to FILE_TOO_LARGE", async () => {
    const { store } = makeStore({
      request: async () => {
        throw new FetchError("FETCH_TOO_LARGE");
      },
    });
    await expect(store(ownerCtx(), { originPageId: s.pageId, url: URL_A })).rejects.toMatchObject({ code: "FILE_TOO_LARGE" });
  });

  it("checks page-update permission before fetching anything", async () => {
    const request = vi.fn(async () => ok(await pngBytes(4, 4)));
    const { store } = makeStore({ request });
    const readAgent = { ...ownerCtx(), actor: { kind: "agent" as const, userId: s.ownerId, clientId: "a", scope: "read" as const } };
    await expect(store(readAgent, { originPageId: s.pageId, url: URL_A })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(store(ownerCtx(), { originPageId: PageId.parse(newId()), url: URL_A })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(request).not.toHaveBeenCalled();
  });

  it("stores the downloaded bytes without copying them", async () => {
    const png = await pngBytes(8, 8);
    const put = vi.spyOn(t.blob, "put");
    try {
      const { store } = makeStore({ request: async () => ok(png) });
      await store(ownerCtx(), { originPageId: s.pageId, url: URL_A });
      const body = put.mock.calls.at(-1)?.[1];
      expect(Buffer.isBuffer(body) && body.buffer === png.buffer).toBe(true);
    } finally {
      put.mockRestore();
    }
  });

  it("names the file after the URL's last path segment", () => {
    expect(remoteImageName("https://h.example/a/b/photo.jpg?sig=1")).toBe("photo.jpg");
    expect(remoteImageName("https://h.example/")).toBe("image");
    expect(remoteImageName("https://h.example/%E0%A4%A")).toBe("image");
  });
});
