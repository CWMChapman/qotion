import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadEnv } from "../../../../env.ts";
import { FIXED_NOW } from "../../../../../test/harness/clock.ts";
import { seedPage } from "../../../../../test/harness/content.ts";
import { closeTestDb, getTestDb } from "../../../../../test/harness/db.ts";
import { createFakeAuth } from "../../../../../test/harness/fake-auth.ts";
import { createDb, type Db } from "../../../../db/client.ts";
import type { ServiceCtx } from "../../../../db/ctx.ts";
import type { WriteDeps } from "../../../../db/withWrite.ts";
import { newId } from "../../../../ids.ts";
import { createWorkspaceAccess } from "../../../workspaces/index.ts";
import { createPagesPort } from "../../pages/access.ts";
import { createCollab, type Collab } from "../collab/hocuspocus.ts";
import { seedWorld, startHarness, type Harness, type World } from "../collab/test-helpers.ts";
import { createBlockMoveService } from "../move/move-blocks.ts";
import { createDocWriter } from "./writer.ts";

// Body writes hold a transaction's connection while the document is loaded and saved on a second one.
let h: Harness;
let world: World;
let small: Db;
let listener: pg.PoolClient;
let collab: Collab;

const ctx = (): ServiceCtx => ({
  actor: { kind: "user", userId: world.owner.id },
  accountIndex: 0,
  sessionId: "sess-1",
  requestId: newId(),
  clientMutationId: newId(),
  now: FIXED_NOW,
  workspaceId: world.workspaceId,
});

beforeAll(async () => {
  h = await startHarness();
  world = await seedWorld();
  small = createDb({ databaseUrl: loadEnv().databaseUrl, dbPoolSize: 3 });
  // Stands in for the pg-notify bus, which keeps one connection checked out for LISTEN.
  listener = await small.pool.connect();
  collab = createCollab({
    db: small,
    auth: createFakeAuth(),
    access: createWorkspaceAccess({ orm: small.orm }),
    pagesPort: createPagesPort(small),
    jobs: h.jobs,
    env: { realtimeMaxSocketsPerUser: 20 },
    now: () => FIXED_NOW,
  });
});

afterAll(async () => {
  await collab.stop();
  listener.release();
  await small.close();
  await h.close();
  await closeTestDb();
});

describe("body writes on the smallest pool, one connection held by LISTEN", () => {
  it("finishes concurrent writes and a block move instead of deadlocking", async () => {
    const write: WriteDeps = {
      pool: small.pool,
      // The queues are not under test (and a lone run has not registered them all).
      jobs: { ...h.jobs, enqueue: async () => undefined },
      bus: { publish: () => undefined, subscribe: () => () => undefined, close: async () => undefined },
      newId,
      afterActivity: [],
    };
    const deps = {
      write,
      db: small,
      hocuspocus: collab.hocuspocus,
      access: createWorkspaceAccess({ orm: small.orm }),
      pagesPort: createPagesPort(small),
      now: () => FIXED_NOW,
    };
    const writer = createDocWriter(deps);
    const mover = createBlockMoveService(deps);
    const newPage = () =>
      seedPage(getTestDb().orm, { workspaceId: world.workspaceId, teamId: world.teamId, createdBy: world.owner.id });
    const pages = await Promise.all(Array.from({ length: 6 }, newPage));
    const [source, target] = [await newPage(), await newPage()];
    const blockId = newId();
    await writer.createFromBlocks(ctx(), {
      pageId: source,
      blocks: [{ id: blockId, type: "paragraph", content: [{ type: "text", text: "move me", styles: {} }] }],
    });

    await Promise.all([
      ...pages.map((pageId) => writer.applyMarkdown(ctx(), { pageId, markdown: "hello", mode: "replace" })),
      mover.moveBlocks(ctx(), { pageId: source, targetPageId: target, blockIds: [blockId], afterBlockId: null }),
    ]);

    expect(small.pool.waitingCount).toBe(0);
  }, 20_000);
});
