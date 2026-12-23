import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import sharp from "sharp";
import { FileGcPayload, FileId, FileThumbnailPayload, type PageId, type TeamId, type UserId, type WorkspaceId } from "@tn/core/contracts";
import { createMemoryBlobStore, type MemoryBlobStore } from "../../../test/harness/blob.ts";
import { FIXED_NOW } from "../../../test/harness/clock.ts";
import { pagesPortForTests, seedPage } from "../../../test/harness/content.ts";
import type { BlobStore } from "../../infra/blob/port.ts";
import { loadEnv } from "../../env.ts";
import type { Db } from "../../db/client.ts";
import type { ServiceCtx } from "../../db/ctx.ts";
import { newId } from "../../ids.ts";
import { createPgBossJobs } from "../../infra/jobs/pgboss.ts";
import type { Jobs } from "../../infra/jobs/port.ts";
import { createWorkspaceAccess } from "../workspaces/index.ts";
import { seedMember, seedWorkspace, userCtx } from "../workspaces/test-helpers.ts";
import { createFileGcHandler } from "./gc-job.ts";
import { createFilesService, type FilesService } from "./service.ts";
import { createFileThumbnailHandler } from "./thumbnail-job.ts";

export const TEST_SECRET = "files-test-secret";
export const MAX_BYTES = 1_000_000;

/** A mutable test clock: the service reads it for every `now()`. */
export type TestClock = { now: Date };

export type TestFiles = {
  service: FilesService;
  access: ReturnType<typeof createWorkspaceAccess>;
  blob: MemoryBlobStore;
  jobs: Jobs;
  clock: TestClock;
  thumbnailHandler: ReturnType<typeof createFileThumbnailHandler>;
  gcHandler: ReturnType<typeof createFileGcHandler>;
  /** Stops pg-boss and drops this instance's schema. */
  close(): Promise<void>;
};

/**
 * Test-only: the files module over a real database, an in-memory blob store, and pg-boss in a schema of its
 * own (so parallel test files never drain each other's jobs). Handlers are registered but not auto-run.
 */
export async function createTestFiles(db: Db, opts: { filesMaxBytes?: number; gcWorkspaceIds?: WorkspaceId[]; blobOverrides?: Partial<BlobStore> } = {}): Promise<TestFiles> {
  const schema = `files_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  const clock: TestClock = { now: FIXED_NOW };
  const blob = createMemoryBlobStore();
  const jobs = createPgBossJobs({ pool: db.pool, connectionString: loadEnv().databaseUrl, schema, workers: false });
  const access = createWorkspaceAccess({ orm: db.orm });
  const pages = pagesPortForTests(db);
  const now = (): Date => clock.now;
  const thumbnailHandler = createFileThumbnailHandler({ db, blob, now });
  const gcHandler = createFileGcHandler({ db, blob, pages, now, ...(opts.gcWorkspaceIds === undefined ? {} : { workspaceIds: opts.gcWorkspaceIds }) });
  await jobs.register({ name: "file-thumbnail", schema: FileThumbnailPayload, handler: thumbnailHandler });
  await jobs.register({ name: "file-gc", schema: FileGcPayload, handler: gcHandler });
  await jobs.start();
  const service = createFilesService({
    db,
    blob: { ...blob, ...opts.blobOverrides },
    jobs,
    pages,
    access,
    env: { filesMaxBytes: opts.filesMaxBytes ?? MAX_BYTES, betterAuthSecret: TEST_SECRET },
    now,
    newId,
  });
  return {
    service,
    access,
    blob,
    jobs,
    clock,
    thumbnailHandler,
    gcHandler,
    async close() {
      await jobs.stop();
      await db.pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    },
  };
}

export type FilesScenario = {
  workspaceId: WorkspaceId;
  teamId: TeamId;
  ownerId: UserId;
  memberId: UserId;
  pageId: PageId;
  ownerCtx: ServiceCtx;
  memberCtx: ServiceCtx;
};

/** Test-only: a workspace with an owner, a plain member and one page in the default (open) team. */
export async function seedFilesScenario(db: Db): Promise<FilesScenario> {
  const ws = await seedWorkspace(db);
  const { userId: memberId } = await seedMember(db, { workspaceId: ws.workspaceId });
  const pageId = await seedPage(db.orm, { workspaceId: ws.workspaceId, teamId: ws.teamId, createdBy: ws.userId });
  return {
    workspaceId: ws.workspaceId,
    teamId: ws.teamId,
    ownerId: ws.userId,
    memberId,
    pageId,
    ownerCtx: userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }),
    memberCtx: userCtx({ userId: memberId, workspaceId: ws.workspaceId }),
  };
}

export const bodyOf = (bytes: Buffer): Readable => Readable.from([bytes]);

/** A solid-colour PNG. */
export const pngBytes = (width = 32, height = 16): Promise<Buffer> =>
  sharp({ create: { width, height, channels: 3, background: "#3366cc" } }).png().toBuffer();

/** A JPEG that carries a GPS position and a copyright in its EXIF block. */
export const jpegWithGpsBytes = (): Promise<Buffer> =>
  sharp({ create: { width: 40, height: 30, channels: 3, background: "#cc3366" } })
    .withExif({ IFD0: { Copyright: "secret-owner" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "10/1 20/1 30/1" } })
    .jpeg()
    .toBuffer();

export const SVG_BYTES = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4"/></svg>');

export const fileIdOf = (raw: string): FileId => FileId.parse(raw);

export async function collect(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks);
}

/** The `token` query value of an upload URL. */
export const tokenOf = (url: string): string => new URL(url, "http://localhost").searchParams.get("token") ?? "";
