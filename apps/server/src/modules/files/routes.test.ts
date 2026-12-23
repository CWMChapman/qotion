import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ApiError,
  CreateFileResponse,
  FileResponse,
  type FileId,
  type PageId,
  type TeamId,
  type UserId,
} from "@tn/core/contracts";
import { seedPage } from "../../../test/harness/content.ts";
import { closeTestDb, getTestDb } from "../../../test/harness/db.ts";
import { runQueuedJobs } from "../../../test/harness/jobs.ts";
import { expectRoutesDocumented } from "../../../test/harness/openapi.ts";
import { seedTeam, seedTeamMember } from "../workspaces/test-helpers.ts";
import { APP_ORIGIN, buildFilesApp, type FilesApp } from "./route-test-helpers.ts";
import {
  MAX_BYTES,
  SVG_BYTES,
  createTestFiles,
  pngBytes,
  seedFilesScenario,
  tokenOf,
  type FilesScenario,
  type TestFiles,
} from "./test-helpers.ts";

const db = getTestDb();
let t: TestFiles;
let s: FilesScenario;
let web: FilesApp;
let app: FastifyInstance;
let owner: { headers: Record<string, string> };
let member: { headers: Record<string, string> };
let outsider: { headers: Record<string, string> };

beforeAll(async () => {
  t = await createTestFiles(db);
  s = await seedFilesScenario(db);
  web = await buildFilesApp(t);
  app = web.app;
  const device = (userId: UserId, name: string) => {
    const d = web.deviceFor(userId, name);
    web.auth.addDevice(d.cookie, [{ id: userId, email: `${name}@example.test`, name, image: null }]);
    return d;
  };
  owner = device(s.ownerId, "owner");
  member = device(s.memberId, "member");
  outsider = await web.signedIn(db, "outsider");
});

afterAll(async () => {
  await app.close();
  await t.close();
  await closeTestDb();
});

const OCTET = "application/octet-stream";
const ws = (path = ""): string => `/api/v1/workspaces/${s.workspaceId}/files${path}`;

type Who = { headers: Record<string, string> };
const asDevice = (who: Who) => ({ cookie: who.headers["cookie"] ?? "", origin: APP_ORIGIN });

async function createFile(who: Who, body: { name?: string; mime?: string; size: number; pageId?: PageId }) {
  const res = await app.inject({
    method: "POST",
    url: ws(),
    headers: who.headers,
    payload: { pageId: s.pageId, name: "diagram.png", mime: "image/png", ...body },
  });
  return res;
}

async function put(who: Who, url: string, body: { bytes: Buffer; headers?: Record<string, string> }) {
  return app.inject({
    method: "PUT",
    url,
    headers: { ...asDevice(who), "content-type": OCTET, ...body.headers },
    payload: body.bytes,
  });
}

const complete = (who: Who, id: string) =>
  app.inject({ method: "POST", url: ws(`/${id}/complete`), headers: who.headers, payload: {} });

/** create → PUT → complete over HTTP; returns the file id and the complete response. */
async function uploaded(bytes: Buffer, over: { name?: string; mime?: string; pageId?: PageId } = {}, who: Who = owner) {
  const created = await createFile(who, { size: bytes.length, ...over });
  expect(created.statusCode).toBe(201);
  const { file, upload } = CreateFileResponse.parse(created.json());
  const sent = await put(who, upload.url, { bytes });
  expect(sent.statusCode).toBe(204);
  return { id: file.id, upload, done: await complete(who, file.id) };
}

const errorCode = (res: LightMyRequestResponse): string => ApiError.parse(res.json()).error.code;
const get = (who: Who, url: string) => app.inject({ method: "GET", url, headers: asDevice(who) });

describe("createFile", () => {
  it("201 with a pending file and a PUT instruction", async () => {
    const res = await createFile(owner, { size: 10 });
    expect(res.statusCode).toBe(201);
    const body = CreateFileResponse.parse(res.json());
    expect(body.file).toMatchObject({ status: "pending", pageId: s.pageId, size: 10 });
    expect(body.upload.headers["Content-Type"]).toBe(OCTET);
    expect(body.upload.url).toContain(`/api/v1/files/${body.file.id}/content?token=`);
  });

  it("413 FILE_TOO_LARGE, 409 PAGE_TRASHED, 404 for a stranger", async () => {
    expect(errorCode(await createFile(owner, { size: MAX_BYTES + 1 }))).toBe("FILE_TOO_LARGE");
    const trashed = await seedPage(db.orm, { workspaceId: s.workspaceId, teamId: s.teamId, createdBy: s.ownerId, trashedAt: new Date("2026-12-01T00:00:00Z") });
    expect(errorCode(await createFile(owner, { size: 1, pageId: trashed }))).toBe("PAGE_TRASHED");
    expect((await createFile(outsider, { size: 1 })).statusCode).toBe(404);
  });
});

describe("uploadFileContent", () => {
  it("204 stores the bytes; the token never reaches the log", async () => {
    const { upload, done } = await uploaded(Buffer.from("plain text"), { name: "a.txt", mime: "text/plain" });
    expect(done.statusCode).toBe(200);
    const token = tokenOf(upload.url);
    expect(web.logLines.join("")).not.toContain(token);
    expect(web.logLines.join("")).toContain("token=[redacted]");
  });

  it("accepts a body well over the 64 KiB API default (the route sets its own limit)", async () => {
    const big = Buffer.alloc(300_000, 7);
    const { id, done } = await uploaded(big, { name: "big.bin", mime: "application/octet-stream" });
    expect(done.statusCode).toBe(200);
    expect((await get(owner, `/api/v1/files/${id}`)).rawPayload.length).toBe(big.length);
  });

  it("an expired token → 403 UPLOAD_EXPIRED; a forged one → 403 FORBIDDEN", async () => {
    const created = CreateFileResponse.parse((await createFile(owner, { size: 3 })).json());
    t.clock.now = new Date(t.clock.now.getTime() + 16 * 60_000);
    try {
      const late = await put(owner, created.upload.url, { bytes: Buffer.from("abc") });
      expect(late.statusCode).toBe(403);
      expect(errorCode(late)).toBe("UPLOAD_EXPIRED");
    } finally {
      t.clock.now = new Date(t.clock.now.getTime() - 16 * 60_000);
    }
    const forged = await put(owner, created.upload.url.replace(/token=.*/, "token=AAAA.BBBB"), { bytes: Buffer.from("abc") });
    expect(errorCode(forged)).toBe("FORBIDDEN");
  });

  it("another user's session → 403; no session → 401", async () => {
    const created = CreateFileResponse.parse((await createFile(owner, { size: 3 })).json());
    const stranger = await put(member, created.upload.url, { bytes: Buffer.from("abc") });
    expect(stranger.statusCode).toBe(403);
    const anonymous = await app.inject({
      method: "PUT",
      url: created.upload.url,
      headers: { origin: APP_ORIGIN, "content-type": OCTET },
      payload: Buffer.from("abc"),
    });
    expect(anonymous.statusCode).toBe(401);
  });

  it("after complete → 409 UPLOAD_CLOSED and the late bytes are not kept", async () => {
    const { id, upload } = await uploaded(Buffer.from("plain text"), { mime: "text/plain" });
    const late = await put(owner, upload.url, { bytes: Buffer.from("plain text") });
    expect(late.statusCode).toBe(409);
    expect(errorCode(late)).toBe("UPLOAD_CLOSED");
    expect(t.blob.has(`${s.workspaceId}/${id}/upload`)).toBe(false);
  });

  it("a text/plain body → 415; a body whose length is not the declared size → 400", async () => {
    const created = CreateFileResponse.parse((await createFile(owner, { size: 5 })).json());
    const wrongType = await put(owner, created.upload.url, { bytes: Buffer.from("12345"), headers: { "content-type": "text/plain" } });
    expect(wrongType.statusCode).toBe(415);
    for (const body of ["1234", "123456"]) {
      const res = await put(owner, created.upload.url, { bytes: Buffer.from(body) });
      expect(res.statusCode).toBe(400);
      expect(errorCode(res)).toBe("VALIDATION_FAILED");
    }
  });

  it("a PUT from a foreign origin → 403 ORIGIN_REJECTED", async () => {
    const created = CreateFileResponse.parse((await createFile(owner, { size: 3 })).json());
    const res = await put(owner, created.upload.url, { bytes: Buffer.from("abc"), headers: { origin: "http://evil.test" } });
    expect(errorCode(res)).toBe("ORIGIN_REJECTED");
  });
});

describe("completeFile", () => {
  it("200 processing for a raster image; ready for text", async () => {
    const png = await uploaded(await pngBytes(), { mime: "image/png" });
    expect(FileResponse.parse(png.done.json()).file.status).toBe("processing");
    const text = await uploaded(Buffer.from("hi"), { name: "a.txt", mime: "text/plain" });
    expect(FileResponse.parse(text.done.json()).file.status).toBe("ready");
  });

  it("400 FILE_TYPE_MISMATCH, 400 VALIDATION_FAILED without bytes, 404 for another user", async () => {
    const fake = await uploaded(Buffer.from("<html>"), { mime: "image/png" });
    expect(fake.done.statusCode).toBe(400);
    expect(errorCode(fake.done)).toBe("FILE_TYPE_MISMATCH");
    const empty = CreateFileResponse.parse((await createFile(owner, { size: 4 })).json());
    expect(errorCode(await complete(owner, empty.file.id))).toBe("VALIDATION_FAILED");
    expect((await complete(member, empty.file.id)).statusCode).toBe(404);
  });
});

describe("getFileMeta", () => {
  it("200 for a member of the page's team; 404 for a non-member of the workspace", async () => {
    const { id } = await uploaded(Buffer.from("hi"), { name: "a.txt", mime: "text/plain" });
    const ok = await app.inject({ method: "GET", url: ws(`/${id}`), headers: member.headers });
    expect(FileResponse.parse(ok.json()).file).toMatchObject({ id, status: "ready", name: "a.txt" });
    const no = await app.inject({ method: "GET", url: ws(`/${id}`), headers: outsider.headers });
    expect(no.statusCode).toBe(404);
  });
});

describe("getFileContent", () => {
  it("serves SVG as an attachment with a sandbox CSP, nosniff and CORP", async () => {
    const { id } = await uploaded(SVG_BYTES, { name: "logo.svg", mime: "image/svg+xml" });
    const res = await get(member, `/api/v1/files/${id}`);
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-disposition"]).toMatch(/^attachment;/);
    expect(res.headers["content-type"]).toBe(OCTET);
    expect(res.headers["content-security-policy"]).toBe("sandbox; default-src 'none'");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["cross-origin-resource-policy"]).toBe("same-origin");
    expect(res.rawPayload.equals(SVG_BYTES)).toBe(true);
  });

  it("serves a PNG inline once processed, and its thumbnail as webp", async () => {
    const { id } = await uploaded(await pngBytes(), { mime: "image/png", name: "pic.png" });
    await runQueuedJobs(t.jobs, ["file-thumbnail"]);
    const res = await get(member, `/api/v1/files/${id}`);
    expect(res.headers["content-type"]).toBe("image/png");
    expect(res.headers["content-disposition"]).toMatch(/^inline;/);
    const thumb = await get(member, `/api/v1/files/${id}/thumb`);
    expect(thumb.statusCode).toBe(200);
    expect(thumb.headers["content-type"]).toBe("image/webp");
  });

  it("encodes the file name per RFC 5987 with a safe ASCII fallback", async () => {
    const { id } = await uploaded(Buffer.from("hi"), { name: 'résumé "v2".txt', mime: "text/plain" });
    const header = (await get(owner, `/api/v1/files/${id}`)).headers["content-disposition"];
    expect(header).toContain("filename*=UTF-8''r%C3%A9sum%C3%A9%20%22v2%22.txt");
    expect(header).toContain('filename="r_sum_ _v2_.txt"');
  });

  it("404 for a device whose users cannot read the private team's page, on the file and its thumbnail", async () => {
    const team: TeamId = await seedTeam(db, { workspaceId: s.workspaceId, name: "Secret", visibility: "private" });
    await seedTeamMember(db, { workspaceId: s.workspaceId, teamId: team, userId: s.ownerId });
    const page = await seedPage(db.orm, { workspaceId: s.workspaceId, teamId: team, createdBy: s.ownerId });
    const { id } = await uploaded(await pngBytes(), { mime: "image/png", pageId: page });
    await runQueuedJobs(t.jobs, ["file-thumbnail"]);
    expect((await get(owner, `/api/v1/files/${id}`)).statusCode).toBe(200);
    for (const url of [`/api/v1/files/${id}`, `/api/v1/files/${id}/thumb`]) {
      expect((await get(member, url)).statusCode).toBe(404);
      expect((await get(outsider, url)).statusCode).toBe(404);
    }
  });

  it("404 once the origin page is gone", async () => {
    const page = await seedPage(db.orm, { workspaceId: s.workspaceId, teamId: s.teamId, createdBy: s.ownerId });
    const { id } = await uploaded(Buffer.from("hi"), { mime: "text/plain", name: "a.txt", pageId: page });
    expect((await get(owner, `/api/v1/files/${id}`)).statusCode).toBe(200);
    await db.pool.query("DELETE FROM page_docs WHERE page_id = $1", [page]);
    await db.pool.query("DELETE FROM pages WHERE id = $1", [page]);
    expect((await get(owner, `/api/v1/files/${id}`)).statusCode).toBe(404);
  });

  it("404 while processing, for an unknown id and for a pending file; 401 with no session; 400 for a bad id", async () => {
    const { id } = await uploaded(await pngBytes(), { mime: "image/png" });
    expect((await get(owner, `/api/v1/files/${id}`)).statusCode).toBe(404);
    const unknown = "01950000-0000-7000-8000-0000000000ff";
    expect((await get(owner, `/api/v1/files/${unknown}`)).statusCode).toBe(404);
    const pending = CreateFileResponse.parse((await createFile(owner, { size: 2 })).json());
    expect((await get(owner, `/api/v1/files/${pending.file.id}`)).statusCode).toBe(404);
    const anonymous = await app.inject({ method: "GET", url: `/api/v1/files/${id}` });
    expect(anonymous.statusCode).toBe(401);
    expect((await get(owner, "/api/v1/files/not-an-id")).statusCode).toBe(400);
  });
});

describe("getFileThumb", () => {
  it("404 for a file that has no thumbnail (SVG)", async () => {
    const { id } = await uploaded(SVG_BYTES, { name: "logo.svg", mime: "image/svg+xml" });
    expect((await get(owner, `/api/v1/files/${id}/thumb`)).statusCode).toBe(404);
  });
});

describe("every files route is documented", () => {
  // Two prefixes rather than "/api/v1": the base app's own GET /api/v1/openapi.json declares no error.
  it("has an operation, an example or a binary description, and a declared error", () => {
    expectRoutesDocumented(app, "/api/v1/workspaces");
    expectRoutesDocumented(app, "/api/v1/files");
  });
});

describe("getFileContent with a presigning store", () => {
  let signed: TestFiles;
  let signedApp: FilesApp;

  beforeAll(async () => {
    signed = await createTestFiles(db, { blobOverrides: { signedGetUrl: async (key) => `https://bucket.example/${key}?sig=abc` } });
    signedApp = await buildFilesApp(signed);
    signedApp.auth.addDevice("dev-owner", [{ id: s.ownerId, email: "o@example.test", name: "o", image: null }]);
  });

  afterAll(async () => {
    await signedApp.app.close();
    await signed.close();
  });

  it("answers 302 with the signed URL, and the log does not carry it", async () => {
    const bytes = Buffer.from("hi");
    const { file } = await signed.service.create(s.ownerCtx, { pageId: s.pageId, name: "a.txt", mime: "text/plain", size: 2 });
    const id = file.id as FileId;
    await signed.blob.put(`${s.workspaceId}/${id}/upload`, bytes, { contentType: OCTET, contentLength: 2 });
    await signed.service.complete(s.ownerCtx, { fileId: id });
    const res = await signedApp.app.inject({
      method: "GET",
      url: `/api/v1/files/${id}`,
      headers: { cookie: "tn-fake=dev-owner" },
    });
    expect(res.statusCode).toBe(302);
    expect(res.headers["location"]).toBe(`https://bucket.example/${s.workspaceId}/${id}/final?sig=abc`);
    expect(signedApp.logLines.join("")).not.toContain("sig=abc");
  });
});
