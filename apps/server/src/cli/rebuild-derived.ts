import { PageId, WorkspaceId } from "@tn/core/contracts";
import { createDb, type Db } from "../db/client.ts";
import { loadEnv } from "../env.ts";
import { newId, systemClock } from "../ids.ts";
import { createBlobStore } from "../infra/blob/index.ts";
import type { Jobs } from "../infra/jobs/port.ts";
import { createDeriveBlocksHandler, createPagesPort } from "../modules/content/index.ts";
import { createFilesService } from "../modules/files/index.ts";
import { createWorkspaceAccess } from "../modules/workspaces/index.ts";

const BATCH_SIZE = 100;

function parseWorkspaceFlag(argv: readonly string[]): WorkspaceId | null {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === undefined) continue;
    if (arg === "--workspace") {
      const value = argv[i + 1];
      if (value === undefined) throw new Error("--workspace requires a workspace id");
      return WorkspaceId.parse(value);
    }
    if (arg.startsWith("--workspace=")) {
      return WorkspaceId.parse(arg.slice("--workspace=".length));
    }
  }
  return null;
}

const unusedJobs: Jobs = {
  async enqueue() {
    throw new Error("rebuild-derived: jobs.enqueue is not available");
  },
  async register() {
    throw new Error("rebuild-derived: jobs.register is not available");
  },
  async schedule() {
    throw new Error("rebuild-derived: jobs.schedule is not available");
  },
  async start() {
    return undefined;
  },
  async stop() {
    return undefined;
  },
};

type PageDocCursor = { workspaceId: string; pageId: string } | null;

async function fetchBatch(
  db: Db,
  workspaceId: WorkspaceId | null,
  cursor: PageDocCursor,
): Promise<Array<{ workspaceId: WorkspaceId; pageId: PageId }>> {
  const result = await db.pool.query<{ workspace_id: string; page_id: string }>(
    `SELECT workspace_id, page_id
     FROM page_docs
     WHERE ($1::text IS NULL OR workspace_id = $1)
       AND ($2::text IS NULL OR (workspace_id, page_id) > ($2, $3))
     ORDER BY workspace_id, page_id
     LIMIT $4`,
    [workspaceId, cursor?.workspaceId ?? null, cursor?.pageId ?? null, BATCH_SIZE],
  );
  return result.rows.map((row) => ({
    workspaceId: WorkspaceId.parse(row.workspace_id),
    pageId: PageId.parse(row.page_id),
  }));
}

async function main(): Promise<void> {
  const workspaceFilter = parseWorkspaceFlag(process.argv.slice(2));
  const env = loadEnv();
  const db = createDb(env);
  try {
    const files = createFilesService({
      db,
      blob: createBlobStore(env),
      jobs: unusedJobs,
      pages: createPagesPort(db),
      access: createWorkspaceAccess({ orm: db.orm }),
      env,
      now: () => systemClock.now(),
      newId,
    });
    const derive = createDeriveBlocksHandler({ db, files, now: () => systemClock.now() });

    let cursor: PageDocCursor = null;
    let processed = 0;
    for (;;) {
      const batch = await fetchBatch(db, workspaceFilter, cursor);
      if (batch.length === 0) break;
      for (const item of batch) {
        await derive({ v: 1, workspaceId: item.workspaceId, pageId: item.pageId });
        processed += 1;
      }
      const last = batch[batch.length - 1];
      if (last === undefined || batch.length < BATCH_SIZE) break;
      cursor = { workspaceId: last.workspaceId, pageId: last.pageId };
    }

    console.info(JSON.stringify({ level: "info", msg: "rebuild-derived complete", processed, workspaceId: workspaceFilter }));
  } finally {
    await db.close();
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(JSON.stringify({ level: "fatal", msg: "rebuild-derived failed", err: message }));
  process.exit(1);
});
