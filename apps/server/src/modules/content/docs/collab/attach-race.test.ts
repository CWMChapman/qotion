import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FIXED_NOW } from "../../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../../test/harness/db.ts";
import { pages } from "../../pages/tables.ts";
import { connectClient, seedWorld, startHarness, type Harness, type World } from "./test-helpers.ts";

let h: Harness;
let duringLoad: ((pageId: string) => Promise<void>) | undefined;

beforeAll(async () => {
  h = await startHarness();
  // Runs after onAuthenticate and before `connected`: the window in which a recheck finds no connection yet.
  h.collab.hocuspocus.configuration.extensions.push({
    onLoadDocument: async ({ documentName }) => {
      await duringLoad?.(documentName);
    },
  });
});

afterAll(async () => {
  await h.close();
  await closeTestDb();
});

const db = () => getTestDb();

async function setTrashed(w: World, trashed: boolean): Promise<void> {
  await db()
    .orm.update(pages)
    .set(
      trashed
        ? { trashedAt: FIXED_NOW, trashedBy: w.owner.id, trashedRootId: w.pageId }
        : { trashedAt: null, trashedBy: null, trashedRootId: null },
    )
    .where(eq(pages.id, w.pageId));
}

describe("a recheck between authenticate and connected", () => {
  it("keeps the connection read-only when the page was trashed while the document loaded", async () => {
    const w = await seedWorld();
    duringLoad = async () => {
      duringLoad = undefined;
      await setTrashed(w, true);
      await h.collab.recheckPageConnections([w.pageId]);
    };
    const c = connectClient(h, { cookie: h.signIn(w.owner), user: w.owner, pageId: w.pageId });
    await c.synced;
    expect(await c.nextStateless()).toEqual({ type: "read-only", reason: "trashed" });
    c.doc.getMap("m").set("k", 1);
    await h.barrier(c);
    expect(h.collab.hocuspocus.documents.get(w.pageId)?.getMap("m").has("k")).toBe(false);
    c.destroy();
  });

  it("makes the connection writable when the page was restored while the document loaded", async () => {
    const w = await seedWorld();
    await setTrashed(w, true);
    duringLoad = async () => {
      duringLoad = undefined;
      await setTrashed(w, false);
      await h.collab.recheckPageConnections([w.pageId]);
    };
    const c = connectClient(h, { cookie: h.signIn(w.owner), user: w.owner, pageId: w.pageId });
    await c.synced;
    c.doc.getMap("m").set("k", 2);
    await h.barrier(c);
    expect(h.collab.hocuspocus.documents.get(w.pageId)?.getMap("m").get("k")).toBe(2);
    c.destroy();
  });
});
