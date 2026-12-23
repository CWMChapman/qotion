import { request as httpRequest, type ClientRequest } from "node:http";
import { PassThrough } from "node:stream";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ApiError, CreateFileResponse, FileResponse } from "@tn/core/contracts";
import { startTestServer, type TestServer } from "../../../test/harness/server.ts";
import { closeTestDb, getTestDb } from "../../../test/harness/db.ts";
import { createDb, type Db } from "../../db/client.ts";
import { loadEnv } from "../../env.ts";
import { APP_ORIGIN, buildFilesApp, type FilesApp } from "./route-test-helpers.ts";
import { createTestFiles, seedFilesScenario, type FilesScenario, type TestFiles } from "./test-helpers.ts";

// The service runs on a pool of two connections: if an upload held one while it streamed, three uploads
// (or an upload and a metadata request) could not be served at the same time.
let smallPool: Db;
let t: TestFiles;
let s: FilesScenario;
let web: FilesApp;
let server: TestServer;
let headers: Record<string, string>;
let puts: Array<() => void> = [];
let started: Promise<void>;

const OCTET = "application/octet-stream";
const wsUrl = (path = ""): string => `/api/v1/workspaces/${s.workspaceId}/files${path}`;
const uploadKey = (id: string): string => `${s.workspaceId}/${id}/upload`;

/** A fresh signal per test: resolves when the blob store has begun receiving the next PUT body. */
function expectPutStarts(count: number): Promise<void> {
  let seen = 0;
  return new Promise((resolve) => {
    puts = [
      () => {
        seen += 1;
        if (seen === count) resolve();
      },
    ];
  });
}

beforeAll(async () => {
  smallPool = createDb({ databaseUrl: loadEnv().databaseUrl, dbPoolSize: 2 });
  s = await seedFilesScenario(getTestDb());
  t = await createTestFiles(smallPool, {
    gcWorkspaceIds: [s.workspaceId],
    // Tells the test when a PUT body reaches the blob store (a hook on the store, not a sleep).
    blobOverrides: {
      put: async (key, body, opts) => {
        for (const notify of puts) notify();
        return t.blob.put(key, body, opts);
      },
    },
  });
  web = await buildFilesApp(t);
  const owner = web.deviceFor(s.ownerId, "owner");
  web.auth.addDevice(owner.cookie, [{ id: s.ownerId, email: "owner@example.test", name: "owner", image: null }]);
  headers = owner.headers;
  server = await startTestServer(web.app);
});

afterAll(async () => {
  await server.close();
  await t.close();
  await smallPool.close();
  await closeTestDb();
});

const create = async (size: number) =>
  CreateFileResponse.parse(
    (await web.app.inject({ method: "POST", url: wsUrl(), headers, payload: { pageId: s.pageId, name: "f.txt", mime: "text/plain", size } })).json(),
  );

type Held = { req: ClientRequest; done: Promise<{ status: number; body: string }>; finish(rest: Buffer): void };

/** A real HTTP PUT that sends `first` and then waits: the server is mid-stream until `finish` is called. */
function holdPut(url: string, total: number, first: Buffer): Held {
  const req = httpRequest(`${server.url}${url}`, {
    method: "PUT",
    headers: { cookie: headers["cookie"] ?? "", origin: APP_ORIGIN, "content-type": OCTET, "content-length": String(total) },
  });
  const done = new Promise<{ status: number; body: string }>((resolve, reject) => {
    req.on("response", (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString() }));
    });
    req.on("error", reject);
  });
  req.write(first);
  return { req, done, finish: (rest) => req.end(rest) };
}

const errorCode = (body: string): string => ApiError.parse(JSON.parse(body)).error.code;

describe("uploadFileContent concurrency", () => {
  it("two PUTs held mid-stream do not block other requests, and a third PUT by the same user → 429", async () => {
    started = expectPutStarts(2);
    const a = await create(10);
    const b = await create(10);
    const heldA = holdPut(a.upload.url, 10, Buffer.from("01234"));
    const heldB = holdPut(b.upload.url, 10, Buffer.from("01234"));
    await started;

    const t0 = Date.now();
    const meta = await web.app.inject({ method: "GET", url: wsUrl(`/${a.file.id}`), headers });
    const other = await smallPool.pool.query("select 1 as ok");
    expect(meta.statusCode).toBe(200);
    expect(other.rows).toEqual([{ ok: 1 }]);
    expect(Date.now() - t0).toBeLessThan(1000);

    const c = await create(3);
    const third = await web.app.inject({
      method: "PUT",
      url: c.upload.url,
      headers: { cookie: headers["cookie"] ?? "", origin: APP_ORIGIN, "content-type": OCTET },
      payload: Buffer.from("abc"),
    });
    expect(third.statusCode).toBe(429);
    expect(ApiError.parse(third.json()).error.code).toBe("RATE_LIMITED");

    heldA.finish(Buffer.from("56789"));
    heldB.finish(Buffer.from("56789"));
    expect((await heldA.done).status).toBe(204);
    expect((await heldB.done).status).toBe(204);
    // Slots are free again.
    const again = await web.app.inject({
      method: "PUT",
      url: c.upload.url,
      headers: { cookie: headers["cookie"] ?? "", origin: APP_ORIGIN, "content-type": OCTET },
      payload: Buffer.from("abc"),
    });
    expect(again.statusCode).toBe(204);
  });

  it("an idle PUT (no bytes for 15 s) is aborted and leaves no upload object", async () => {
    const c = await create(10);
    started = expectPutStarts(1);
    const body = new PassThrough();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const sent = web.app.inject({
        method: "PUT",
        url: c.upload.url,
        headers: { cookie: headers["cookie"] ?? "", origin: APP_ORIGIN, "content-type": OCTET, "content-length": "10" },
        payload: body,
      });
      body.write(Buffer.from("01234"));
      await started;
      vi.advanceTimersByTime(15_001);
      const res = await sent;
      expect(res.statusCode).toBe(400);
      expect(ApiError.parse(res.json()).error.code).toBe("VALIDATION_FAILED");
    } finally {
      vi.useRealTimers();
      body.destroy();
    }
    expect(t.blob.has(uploadKey(c.file.id))).toBe(false);
  });
});

describe("a PUT racing complete", () => {
  it("complete while the stream is open → 400 and the file stays pending; the finished PUT then lands", async () => {
    started = expectPutStarts(1);
    const c = await create(10);
    const held = holdPut(c.upload.url, 10, Buffer.from("01234"));
    await started;
    const early = await web.app.inject({ method: "POST", url: wsUrl(`/${c.file.id}/complete`), headers, payload: {} });
    expect(early.statusCode).toBe(400);
    expect(ApiError.parse(early.json()).error.code).toBe("VALIDATION_FAILED");
    held.finish(Buffer.from("56789"));
    expect((await held.done).status).toBe(204);
    const done = await web.app.inject({ method: "POST", url: wsUrl(`/${c.file.id}/complete`), headers, payload: {} });
    expect(FileResponse.parse(done.json()).file.status).toBe("ready");
  });

  it("bytes arriving after the flip → 409 UPLOAD_CLOSED, the key is deleted, the served bytes do not change; the GC sweeps stragglers", async () => {
    const c = await create(10);
    const first = Buffer.from("AAAAAAAAAA");
    const ok = await web.app.inject({
      method: "PUT",
      url: c.upload.url,
      headers: { cookie: headers["cookie"] ?? "", origin: APP_ORIGIN, "content-type": OCTET },
      payload: first,
    });
    expect(ok.statusCode).toBe(204);

    started = expectPutStarts(1);
    const late = holdPut(c.upload.url, 10, Buffer.from("BBBBB"));
    await started;
    const done = await web.app.inject({ method: "POST", url: wsUrl(`/${c.file.id}/complete`), headers, payload: {} });
    expect(FileResponse.parse(done.json()).file.status).toBe("ready");
    late.finish(Buffer.from("BBBBB"));
    const res = await late.done;
    expect(res.status).toBe(409);
    expect(errorCode(res.body)).toBe("UPLOAD_CLOSED");
    expect(t.blob.has(uploadKey(c.file.id))).toBe(false);

    const served = await web.app.inject({ method: "GET", url: `/api/v1/files/${c.file.id}`, headers: { cookie: headers["cookie"] ?? "" } });
    expect(served.rawPayload.equals(first)).toBe(true);

    // An orphan a racing PUT could not clean up itself is swept by the GC once the file is settled.
    await t.blob.put(uploadKey(c.file.id), Buffer.from("orphan"), { contentType: OCTET, contentLength: 6 });
    t.clock.now = new Date(t.clock.now.getTime() + 60 * 60_000);
    await t.gcHandler({ v: 1 });
    expect(t.blob.has(uploadKey(c.file.id))).toBe(false);
    const after = await web.app.inject({ method: "GET", url: `/api/v1/files/${c.file.id}`, headers: { cookie: headers["cookie"] ?? "" } });
    expect(after.rawPayload.equals(first)).toBe(true);
  });
});
