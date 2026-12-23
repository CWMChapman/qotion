import { eq } from "drizzle-orm";
import * as Y from "yjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DeriveBlocksPayload, PageId } from "@tn/core/contracts";
import { FIXED_NOW } from "../../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../../test/harness/db.ts";
import { runQueuedJobs } from "../../../../../test/harness/jobs.ts";
import { loadEnv } from "../../../../env.ts";
import { createPgBossJobs } from "../../../../infra/jobs/pgboss.ts";
import type { Jobs } from "../../../../infra/jobs/port.ts";
import { seedWorld } from "../collab/test-helpers.ts";
import { createPagesPort } from "../../pages/access.ts";
import { pageDocs } from "../tables.ts";
import { createStore, type StoreDeps } from "./store.ts";

const SAVED_AT = new Date(FIXED_NOW.getTime() + 60_000);
let jobs: Jobs;
const derived: string[] = [];

beforeAll(async () => {
  const db = getTestDb();
  jobs = createPgBossJobs({ pool: db.pool, connectionString: loadEnv().databaseUrl, schema: "pgboss", workers: false });
  await jobs.register({
    name: "derive-blocks",
    schema: DeriveBlocksPayload,
    handler: async (payload) => {
      derived.push(payload.pageId);
    },
  });
  await jobs.start();
});

afterAll(async () => {
  await jobs.stop();
  await closeTestDb();
});

function newStore(extra: Partial<StoreDeps> = {}) {
  const db = getTestDb();
  return createStore({ db, pagesPort: createPagesPort(db), jobs, now: () => SAVED_AT, ...extra });
}

function docWith(key: string, value: string): Y.Doc {
  const doc = new Y.Doc();
  doc.getMap("m").set(key, value);
  return doc;
}

async function row(pageId: PageId) {
  const [found] = await getTestDb().orm.select().from(pageDocs).where(eq(pageDocs.pageId, pageId));
  if (found === undefined) throw new Error("page_docs row missing");
  return found;
}

describe("doc store", () => {
  it("merges two stores' divergent saves instead of overwriting, and bumps updated_at", async () => {
    const w = await seedWorld();
    const first = docWith("fromFirst", "1");
    const second = docWith("fromSecond", "2");

    await newStore().store(w.pageId, first);
    await newStore().store(w.pageId, second);

    const saved = await row(w.pageId);
    const merged = new Y.Doc();
    Y.applyUpdate(merged, saved.ydoc);
    expect(merged.getMap("m").toJSON()).toEqual({ fromFirst: "1", fromSecond: "2" });
    expect(saved.updatedAt).toEqual(SAVED_AT);
    expect(saved.updatedAt.getTime()).toBeGreaterThan(FIXED_NOW.getTime());
  });

  it("queues a derive-blocks job on every save, keyed by the page so a short-policy queue keeps one", async () => {
    const w = await seedWorld();
    const store = newStore();
    await store.store(w.pageId, docWith("a", "1"));
    await store.store(w.pageId, docWith("b", "2"));

    const queued = await getTestDb().pool.query<{ singleton_key: string | null; data: unknown }>(
      "SELECT singleton_key, data FROM pgboss.job WHERE name = 'derive-blocks' AND data->>'pageId' = $1",
      [w.pageId],
    );
    expect(queued.rows).toHaveLength(2);
    for (const job of queued.rows) {
      expect(job.singleton_key).toBe(w.pageId);
      expect(DeriveBlocksPayload.parse(job.data)).toEqual({ v: 1, workspaceId: w.workspaceId, pageId: w.pageId });
    }

    derived.length = 0;
    await runQueuedJobs(jobs, ["derive-blocks"]);
    expect(derived).toContain(w.pageId);
  });

  it("load refuses an unknown page and a page without a stored doc", async () => {
    const store = newStore();
    await expect(store.load("not-a-page-id")).rejects.toMatchObject({ reason: "permission-denied" });
    await expect(store.load(PageId.parse("01950000-0000-7000-8000-00000000ffff"))).rejects.toMatchObject({
      reason: "permission-denied",
    });
  });

  it("load returns the stored state", async () => {
    const w = await seedWorld();
    await newStore().store(w.pageId, docWith("k", "v"));
    const loaded = new Y.Doc();
    Y.applyUpdate(loaded, await newStore().load(w.pageId));
    expect(loaded.getMap("m").get("k")).toBe("v");
  });

  it("load runs pending doc migrations and stores the result", async () => {
    const w = await seedWorld();
    await newStore().store(w.pageId, docWith("k", "v"));
    const migrations = {
      target: 2,
      steps: [{ from: 1, to: 2, up: (doc: Y.Doc) => doc.getMap("m").set("migrated", true) }],
    };
    const loaded = new Y.Doc();
    Y.applyUpdate(loaded, await newStore({ migrations }).load(w.pageId));
    expect(loaded.getMap("m").toJSON()).toEqual({ k: "v", migrated: true });
    expect((await row(w.pageId)).schemaVersion).toBe(2);
  });

  it("reports a save that leaves the stored doc over 8 MiB, and still saves it", async () => {
    const w = await seedWorld();
    const big = new Y.Doc();
    big.getText("t").insert(0, "x".repeat(8 * 1024 * 1024 + 1));
    const tooLarge: string[] = [];
    await newStore({ onTooLarge: (pageId) => tooLarge.push(pageId) }).store(w.pageId, big);
    expect(tooLarge).toEqual([w.pageId]);
    expect((await row(w.pageId)).ydoc.byteLength).toBeGreaterThan(8 * 1024 * 1024);
  });
});
