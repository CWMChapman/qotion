import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  CommentId,
  DEFAULT_NOTIFICATION_PREFS,
  MentionId,
  PageId,
  ThreadId,
  type NotificationPayload,
} from "@tn/core/contracts";
import { keyBetween } from "@tn/core/domain";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp } from "../../test/harness/app.ts";
import { FIXED_NOW } from "../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../test/harness/db.ts";
import { TEST_SECRET_ENV } from "../../test/harness/test-env.ts";
import { loadEnv } from "../env.ts";
import { newId } from "../ids.ts";
import { createBlobStore } from "../infra/blob/index.ts";
import type { JobPayload, Jobs, JobSpec } from "../infra/jobs/port.ts";
import { createMemoryMailer } from "../infra/mail/memory.ts";
import { createMemoryPush } from "../infra/push/memory.ts";
import { createPagesPort } from "../modules/content/index.ts";
import { getUsersByIds } from "../modules/identity/index.ts";
import {
  createRecipientAccess,
  registerDeliveryJobs,
  type DeliveryDeps,
} from "../modules/notifications/index.ts";
import {
  createManageService,
  createWorkspaceAccess,
  getWorkspaceRow,
  listMemberIds,
} from "../modules/workspaces/index.ts";
import { createTestWorkspaces, seedWorkspace, userCtx } from "../modules/workspaces/test-helpers.ts";
import { composeDeletion } from "./compose-deletion.ts";

const db = getTestDb();
const w = createTestWorkspaces(db);
const manage = createManageService({ orm: db.orm, write: w.write, newId, access: w.access, hooks: w.hooks });

const blobDir = fs.mkdtempSync(path.join(os.tmpdir(), "tn-purge-"));
const env = loadEnv({
  NODE_ENV: "test",
  DATABASE_URL: loadEnv().databaseUrl,
  STORAGE: `local:${blobDir}`,
  ...TEST_SECRET_ENV,
});
const blob = createBlobStore(env);
const mailer = createMemoryMailer({ now: () => FIXED_NOW });

function createTestJobs() {
  const specs = new Map<string, JobSpec<JobPayload>>();
  const jobs: Jobs = {
    async enqueue() {},
    async register<P extends JobPayload>(spec: JobSpec<P>) {
      specs.set(spec.name, spec as unknown as JobSpec<JobPayload>);
    },
    async schedule() {},
    async start() {},
    async stop() {},
  };
  async function run(name: string, raw: unknown): Promise<void> {
    const spec = specs.get(name);
    if (spec === undefined) throw new Error(`Job ${name} not registered`);
    await spec.handler(spec.schema.parse(raw), { jobId: newId() });
  }
  return { jobs, run };
}

function deliveryDeps(): DeliveryDeps {
  return {
    db,
    appUrl: "http://localhost:4473/",
    push: createMemoryPush({ now: () => FIXED_NOW }),
    mailer,
    auth: { isSessionValid: async () => true },
    now: () => FIXED_NOW,
    recipientAccess: createRecipientAccess({ pages: createPagesPort(db), workspaces: createWorkspaceAccess({ orm: db.orm }) }),
    getWorkspaceRow: (d, wsId) => getWorkspaceRow(d, wsId),
    listMemberIds: (d, wsId) => listMemberIds(d, wsId),
    getUsersByIds: (d, ids) => getUsersByIds({ orm: d.orm }, [...ids]),
    async getPagesMeta(_d, { pageIds }) {
      return new Map(pageIds.map((id) => [id, { title: "Page", collectionId: null }]));
    },
    async getCommentForNotification() {
      return { excerpt: "Hello" };
    },
    getBlockExcerpts: async () => new Map(),
    async getPropertySchemas() {
      return [];
    },
    async getTeamForNotification() {
      return null;
    },
  };
}

const keysFor = (workspaceId: string, fileId: string): string[] =>
  ["upload", "final", "clean", "thumb"].map((kind) => `${workspaceId}/${fileId}/${kind}`);

async function query(sql: string, params: unknown[]): Promise<void> {
  await db.pool.query(sql, params);
}

/** One page tree, a file, comments, notifications and prefs in the workspace (raw SQL: integration seeding). */
async function seedContent(ws: Awaited<ReturnType<typeof seedWorkspace>>): Promise<{ fileId: string; notificationId: string }> {
  const at = FIXED_NOW;
  const rootId = PageId.parse(newId());
  const dbPageId = newId();
  const rowId = newId();
  const templateId = newId();
  const fileId = newId();
  const viewId = newId();
  const threadId = ThreadId.parse(newId());
  const commentId = CommentId.parse(newId());
  const mentionId = MentionId.parse(newId());
  const notificationId = newId();
  const position = keyBetween(null, null);
  const pageColumns = `(id, workspace_id, team_id, parent_type, parent_page_id, collection_id, title, position,
    created_by, updated_by, created_at, updated_at)`;

  await query(
    `INSERT INTO pages ${pageColumns} VALUES
      ($1,$3,$4,'team',NULL,NULL,'Root',$5,$6,$6,$7,$7),
      ($2,$3,$4,'team',NULL,NULL,'Database',$5,$6,$6,$7,$7)`,
    [rootId, dbPageId, ws.workspaceId, ws.teamId, position, ws.userId, at],
  );
  await query(`INSERT INTO collections (workspace_id, id, created_by, created_at, updated_at) VALUES ($1,$2,$3,$4,$4)`, [
    ws.workspaceId,
    dbPageId,
    ws.userId,
    at,
  ]);
  await query(
    `INSERT INTO pages ${pageColumns} VALUES
      ($1,$4,$5,'collection',NULL,$2,'Row',$6,$7,$7,$8,$8),
      ($3,$4,$5,'template',NULL,$2,'Template',$6,$7,$7,$8,$8)`,
    [rowId, dbPageId, templateId, ws.workspaceId, ws.teamId, position, ws.userId, at],
  );
  await query(
    `INSERT INTO collection_properties (workspace_id, id, collection_id, def, position) VALUES ($1,$2,$3,$4,$5)`,
    [ws.workspaceId, newId(), dbPageId, JSON.stringify({ v: 1, id: newId(), name: "Name", type: "text", config: {} }), position],
  );
  await query(
    `INSERT INTO views (workspace_id, id, collection_id, config, position, created_by, created_at, updated_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$7)`,
    [ws.workspaceId, viewId, dbPageId, JSON.stringify({ v: 1, type: "table" }), position, ws.userId, at],
  );
  await query(`INSERT INTO page_embeds (workspace_id, page_id, collection_id, view_id, kind) VALUES ($1,$2,$3,$4,'owned')`, [
    ws.workspaceId,
    rootId,
    dbPageId,
    viewId,
  ]);
  await query(`INSERT INTO favorites (workspace_id, user_id, page_id, position) VALUES ($1,$2,$3,$4)`, [
    ws.workspaceId,
    ws.userId,
    rootId,
    position,
  ]);
  await query(
    `INSERT INTO external_refs (workspace_id, source, target_type, external_id, target_id) VALUES ($1,'notion','collection','ext-1',$2)`,
    [ws.workspaceId, dbPageId],
  );

  await query(
    `INSERT INTO comment_threads (id, workspace_id, page_id, team_id, block_id, anchor_kind, anchor, last_activity_at, created_by, created_at)
      VALUES ($1,$2,$3,$4,NULL,'page',$5,$6,$7,$6)`,
    [threadId, ws.workspaceId, rootId, ws.teamId, JSON.stringify({ v: 1, kind: "page" }), at, ws.userId],
  );
  await query(
    `INSERT INTO comments (id, workspace_id, thread_id, author_id, actor_kind, body, created_at, deleted_at)
      VALUES ($1,$2,$3,$4,'user',NULL,$5,$5)`,
    [commentId, ws.workspaceId, threadId, ws.userId, at],
  );
  await query(
    `INSERT INTO mentions (id, workspace_id, page_id, user_id, created_by, source_key, comment_id, created_at)
      VALUES ($1,$2,$3,$4,$4,$5,$6,$7)`,
    [mentionId, ws.workspaceId, rootId, ws.userId, `comment:${commentId}`, commentId, at],
  );

  await query(
    `INSERT INTO files (id, workspace_id, page_id, name, mime, size, upload_key, storage_key, status, uploaded_by, created_at, completed_at)
      VALUES ($1,$2,$3,'note.txt','text/plain',1,$4,$5,'ready',$6,$7,$7)`,
    [fileId, ws.workspaceId, rootId, keysFor(ws.workspaceId, fileId)[0], keysFor(ws.workspaceId, fileId)[1], ws.userId, at],
  );
  await query(`INSERT INTO file_refs (workspace_id, file_id, page_id) VALUES ($1,$2,$3)`, [ws.workspaceId, fileId, rootId]);

  const payload: NotificationPayload = {
    v: 1,
    type: "mention",
    pageId: rootId,
    blockId: null,
    commentId,
    threadId,
    mentionId,
    actorId: ws.userId,
  };
  await query(
    `INSERT INTO notifications (id, workspace_id, user_id, page_id, type, payload, dedupe_key, created_at)
      VALUES ($1,$2,$3,$4,'mention',$5,$6,$7)`,
    [notificationId, ws.workspaceId, ws.userId, rootId, JSON.stringify(payload), `mention:${mentionId}`, at],
  );
  await query(`INSERT INTO notification_prefs (workspace_id, user_id, config) VALUES ($1,$2,$3)`, [
    ws.workspaceId,
    ws.userId,
    JSON.stringify(DEFAULT_NOTIFICATION_PREFS),
  ]);
  await query(`INSERT INTO page_watches (workspace_id, user_id, page_id, state) VALUES ($1,$2,$3,'watch')`, [
    ws.workspaceId,
    ws.userId,
    rootId,
  ]);
  await query(`INSERT INTO digest_runs (workspace_id, user_id, day, sent_at) VALUES ($1,$2,'2026-12-09',$3)`, [
    ws.workspaceId,
    ws.userId,
    at,
  ]);

  for (const key of keysFor(ws.workspaceId, fileId)) {
    await blob.put(key, Buffer.from("x"), { contentType: "text/plain", contentLength: 1 });
  }
  return { fileId, notificationId };
}

async function workspaceTablesWithRows(workspaceId: string): Promise<string[]> {
  const columns = await db.pool.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name = 'workspace_id'
      ORDER BY table_name`,
  );
  const dirty: string[] = [];
  for (const { table_name } of columns.rows) {
    const res = await db.pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM "${table_name}" WHERE workspace_id = $1`,
      [workspaceId],
    );
    if ((res.rows[0]?.n ?? 0) > 0) dirty.push(`${table_name}=${res.rows[0]?.n}`);
  }
  return dirty;
}

let app: Awaited<ReturnType<typeof buildTestApp>>;

beforeAll(async () => {
  app = await buildTestApp();
});

afterAll(async () => {
  await app.close();
  fs.rmSync(blobDir, { recursive: true, force: true });
  await closeTestDb();
});

describe("purge-workspaces", () => {
  it("a deleted workspace is unreachable, silent, and fully purged after 30 days; a second workspace survives", async () => {
    const ws = await seedWorkspace(db, { name: "Purge me" });
    const other = await seedWorkspace(db, { name: "Other" });
    const seeded = await seedContent(ws);
    await seedContent(other);

    await manage.remove(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), { confirmName: "Purge me" });

    // Nothing renders or sends for a workspace whose row is now hidden from reads.
    const delivery = createTestJobs();
    await registerDeliveryJobs(delivery.jobs, deliveryDeps());
    await delivery.run("notify-email", { v: 1, notificationId: seeded.notificationId });
    await delivery.run("daily-digest", { v: 1, workspaceId: ws.workspaceId, userId: ws.userId, day: "2026-12-09" });
    expect(mailer.sent()).toHaveLength(0);

    const backdated = new Date(FIXED_NOW.getTime() - 31 * 24 * 60 * 60 * 1000);
    await db.pool.query(`UPDATE workspaces SET deleted_at = $1 WHERE id = $2`, [backdated, ws.workspaceId]);

    const deletion = createTestJobs();
    await composeDeletion({ app, env, db, jobs: deletion.jobs, now: () => FIXED_NOW }).registerJobs();
    await deletion.run("purge-workspaces", { v: 1 });
    await deletion.run("purge-workspaces", { v: 1 });

    expect(await workspaceTablesWithRows(ws.workspaceId)).toEqual([]);
    const gone = await db.pool.query(`SELECT 1 FROM workspaces WHERE id = $1`, [ws.workspaceId]);
    expect(gone.rows).toEqual([]);
    for (const key of keysFor(ws.workspaceId, seeded.fileId)) expect(await blob.get(key)).toBeNull();

    // The second workspace is untouched.
    const kept = await db.pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM pages WHERE workspace_id = $1`, [other.workspaceId]);
    expect(kept.rows[0]?.n).toBe(4);
    const keptWs = await db.pool.query(`SELECT 1 FROM workspaces WHERE id = $1`, [other.workspaceId]);
    expect(keptWs.rows).toHaveLength(1);
  });
});
