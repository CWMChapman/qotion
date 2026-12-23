import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeTestDb, getTestDb } from "../../../test/harness/db.ts";
import { buildTestApp } from "../../../test/harness/app.ts";
import { createInProcessBus } from "../../infra/bus/inprocess.ts";
import { pagesPortForTests, seedPage } from "../../../test/harness/content.ts";
import { createFakeAuth } from "../../../test/harness/fake-auth.ts";
import { runQueuedJobs } from "../../../test/harness/jobs.ts";
import type { WriteDeps } from "../../db/withWrite.ts";
import { ctxPlugin } from "../../http/ctx.ts";
import { newId } from "../../ids.ts";
import { seedUser } from "../identity/test-helpers.ts";
import { isOp } from "../workspaces/index.ts";
import { seedMember, seedTeam, seedWorkspace, userCtx } from "../workspaces/test-helpers.ts";
import { createFileIngest, type FileIngest } from "./ingest.ts";
import { finalKeyFor } from "./keys.ts";
import { getFile } from "./repo.ts";
import { filesRoutes } from "./routes.ts";
import { fileRefs, files } from "./tables.ts";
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

async function buildFilesReadApp(auth: ReturnType<typeof createFakeAuth>) {
  return buildTestApp({
    plugins: [
      {
        plugin: async (app) => {
          await app.register(ctxPlugin, { auth, newId, clock: { now: () => t.clock.now } });
          await app.register(filesRoutes, { files: t.service, access: t.access, filesMaxBytes: MAX_BYTES });
        },
      },
    ],
  });
}

function makeIngest(over: { write?: Partial<WriteDeps>; filesMaxBytes?: number; blobDeleteSpy?: (key: string) => Promise<void> } = {}): FileIngest {
  const write: WriteDeps = {
    pool: db.pool,
    jobs: t.jobs,
    bus: createInProcessBus(),
    newId,
    afterActivity: [],
    ...over.write,
  };
  const blob = over.blobDeleteSpy === undefined ? t.blob : { ...t.blob, delete: over.blobDeleteSpy };
  return createFileIngest({
    db,
    write,
    blob,
    pages: pagesPortForTests(db),
    env: { filesMaxBytes: over.filesMaxBytes ?? MAX_BYTES },
    now: () => t.clock.now,
    newId,
  });
}

describe("files ingest", () => {
  it("exposes ingest as a guarded op", () => {
    const ingest = makeIngest();
    expect(isOp(ingest.ingest)).toBe(true);
  });

  it("PNG ingest → file row, ref, job enqueued; GET /api/v1/files/<id> via buildTestApp streams inline", async () => {
    const bytes = await pngBytes(24, 24);
    const { ingest } = makeIngest();
    const ctx = userCtx({ userId: s.ownerId, workspaceId: s.workspaceId, clientMutationId: newId() });
    const res = await ingest(ctx, {
      originPageId: s.pageId,
      name: "diagram.png",
      contentType: "image/png",
      bytes,
    });

    expect(res.url).toBe(`/api/v1/files/${res.fileId}`);
    const row = await getFile(db.orm, res.fileId);
    expect(row).not.toBeNull();
    expect(row?.workspaceId).toBe(s.workspaceId);
    expect(row?.pageId).toBe(s.pageId);
    expect(row?.status).toBe("ready");
    expect(row?.sniffedMime).toBe("image/png");
    expect(row?.storageKey).toBe(finalKeyFor(s.workspaceId, res.fileId));

    const refs = await db.orm.select().from(fileRefs).where(eq(fileRefs.fileId, res.fileId));
    expect(refs).toEqual([{ workspaceId: s.workspaceId, fileId: res.fileId, pageId: s.pageId }]);

    expect(await runQueuedJobs(t.jobs, ["file-thumbnail"])).toBe(1);

    const auth = createFakeAuth();
    const owner = await seedUser(db, { email: `ingest-owner-${newId().slice(-12)}@example.test`, name: "Owner" });
    await seedMember(db, { workspaceId: s.workspaceId, userId: owner.id, role: "member" });
    auth.addDevice("ingest-dev", [owner]);

    const app = await buildFilesReadApp(auth);
    try {
      const reply = await app.inject({
        method: "GET",
        url: res.url,
        headers: { cookie: "tn-fake=ingest-dev" },
      });
      expect(reply.statusCode).toBe(200);
      expect(reply.headers["content-type"]).toBe("image/png");
      expect(reply.headers["content-disposition"]).toMatch(/^inline;/);
      expect(reply.rawPayload.equals(bytes)).toBe(true);
    } finally {
      await app.close();
    }
  });

  it("SVG ingest → ready with attachment disposition and no thumbnail job; mismatch → FILE_TYPE_MISMATCH", async () => {
    const { ingest } = makeIngest();
    const ctx = userCtx({ userId: s.ownerId, workspaceId: s.workspaceId, clientMutationId: newId() });
    const svg = await ingest(ctx, {
      originPageId: s.pageId,
      name: "vector.svg",
      contentType: "image/svg+xml",
      bytes: SVG_BYTES,
    });
    const row = await getFile(db.orm, svg.fileId);
    expect(row?.status).toBe("ready");
    expect(row?.sniffedMime).toBeNull();
    expect(await runQueuedJobs(t.jobs, ["file-thumbnail"])).toBe(0);

    const auth = createFakeAuth();
    const user = await seedUser(db, { email: `ingest-svg-${newId().slice(-12)}@example.test`, name: "SvgUser" });
    await seedMember(db, { workspaceId: s.workspaceId, userId: user.id, role: "member" });
    auth.addDevice("ingest-svg-dev", [user]);

    const app = await buildFilesReadApp(auth);
    try {
      const reply = await app.inject({ method: "GET", url: svg.url, headers: { cookie: "tn-fake=ingest-svg-dev" } });
      expect(reply.statusCode).toBe(200);
      expect(reply.headers["content-type"]).toBe("application/octet-stream");
      expect(reply.headers["content-disposition"]).toMatch(/^attachment;/);
      expect(reply.rawPayload.equals(SVG_BYTES)).toBe(true);
    } finally {
      await app.close();
    }

    await expect(
      ingest(s.ownerCtx, {
        originPageId: s.pageId,
        name: "fake.png",
        contentType: "image/png",
        bytes: Buffer.from("<html>not-a-png</html>"),
      }),
    ).rejects.toMatchObject({ code: "FILE_TYPE_MISMATCH" });
  });

  describe("ingest", () => {
    it("origin page in another workspace → NOT_FOUND; trashed page → NOT_FOUND", async () => {
      const otherWs = await seedWorkspace(db);
      const otherPage = await seedPage(db.orm, { workspaceId: otherWs.workspaceId, teamId: otherWs.teamId, createdBy: otherWs.userId });
      const trashedPage = await seedPage(db.orm, {
        workspaceId: s.workspaceId,
        teamId: s.teamId,
        createdBy: s.ownerId,
        trashedAt: new Date("2026-12-01T00:00:00Z"),
      });
      const bytes = await pngBytes(8, 8);
      const { ingest } = makeIngest();

      await expect(
        ingest(s.ownerCtx, { originPageId: otherPage, name: "x.png", contentType: "image/png", bytes }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(
        ingest(s.ownerCtx, { originPageId: trashedPage, name: "y.png", contentType: "image/png", bytes }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
    });

    it("over size → FILE_TOO_LARGE", async () => {
      const bytes = await pngBytes(32, 32);
      const { ingest } = makeIngest({ filesMaxBytes: bytes.length - 1 });
      await expect(
        ingest(s.ownerCtx, { originPageId: s.pageId, name: "big.png", contentType: "image/png", bytes }),
      ).rejects.toMatchObject({ code: "FILE_TOO_LARGE" });
    });

    it("unauthorized member (private team) and read-only agent → FORBIDDEN", async () => {
      const privateTeam = await seedTeam(db, { workspaceId: s.workspaceId, name: "PrivateTeam", visibility: "private" });
      const teamPage = await seedPage(db.orm, { workspaceId: s.workspaceId, teamId: privateTeam, createdBy: s.ownerId });
      const memberCtx = userCtx({ userId: s.memberId, workspaceId: s.workspaceId, clientMutationId: newId() });
      const readAgentCtx = {
        ...userCtx({ userId: s.ownerId, workspaceId: s.workspaceId, clientMutationId: newId() }),
        actor: { kind: "agent" as const, userId: s.ownerId, clientId: "test-agent", scope: "read" as const },
      };
      const bytes = await pngBytes(8, 8);
      const { ingest } = makeIngest();

      await expect(
        ingest(memberCtx, { originPageId: teamPage, name: "r.png", contentType: "image/png", bytes }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        ingest(readAgentCtx, { originPageId: s.pageId, name: "r2.png", contentType: "image/png", bytes }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    });

    it("tx failure → blob.delete called", async () => {
      const deleteSpy = vi.fn((key: string) => t.blob.delete(key));
      const { ingest } = makeIngest({
        blobDeleteSpy: deleteSpy,
        write: {
          afterActivity: [
            async () => {
              throw new Error("simulated tx failure");
            },
          ],
        },
      });
      const ctx = userCtx({ userId: s.ownerId, workspaceId: s.workspaceId, clientMutationId: newId() });
      const bytes = await pngBytes(8, 8);

      await expect(
        ingest(ctx, { originPageId: s.pageId, name: "fail.png", contentType: "image/png", bytes }),
      ).rejects.toThrow("simulated tx failure");
      expect(deleteSpy).toHaveBeenCalledTimes(1);
      const deletedKey = deleteSpy.mock.calls[0]?.[0];
      expect(deletedKey).toBeDefined();
      if (deletedKey !== undefined) expect(t.blob.has(deletedKey)).toBe(false);
    });

    it("same clientMutationId twice → one file row", async () => {
      const cmid = `ingest-replay-${newId()}`;
      const ctx = userCtx({ userId: s.ownerId, workspaceId: s.workspaceId, clientMutationId: cmid });
      const bytes = await pngBytes(10, 10);
      const { ingest } = makeIngest();

      const first = await ingest(ctx, { originPageId: s.pageId, name: "dup.png", contentType: "image/png", bytes });
      const second = await ingest(ctx, { originPageId: s.pageId, name: "dup.png", contentType: "image/png", bytes });

      expect(second).toEqual(first);
      const rows = await db.orm.select().from(files).where(eq(files.id, first.fileId));
      expect(rows).toHaveLength(1);
    });
  });
});
