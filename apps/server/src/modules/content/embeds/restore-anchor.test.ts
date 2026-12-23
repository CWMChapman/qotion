import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PageId, ViewId } from "@tn/core/contracts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { seedCollection } from "../../../../test/harness/seed-database.ts";
import { scoped, scopedRead } from "../../../db/scoped.ts";
import { runInTx } from "../../../db/tx.ts";
import { newId } from "../../../ids.ts";
import { blocks } from "../docs/tables.ts";
import { seedPagesWorld } from "../pages/test-helpers.ts";
import { views } from "../schema/tables.ts";
import { restoredBlockFacts, saveHostAnchors } from "./repo.ts";
import { createEmbedsTestEnv } from "./test-helpers.ts";

const db = getTestDb();
const env = createEmbedsTestEnv(db, { usePgBoss: false });
let world: Awaited<ReturnType<typeof seedPagesWorld>>;

beforeAll(async () => {
  world = await seedPagesWorld(db);
});

afterAll(async () => {
  await closeTestDb();
});

describe("inline database anchor", () => {
  it("restores the view the block showed, and leaves an unchanged anchor unwritten", async () => {
    const hostId = await env.seedHostPage(db.orm, {
      workspaceId: world.workspaceId,
      teamId: world.teamId,
      createdBy: world.ownerId,
      title: "Host",
    });
    const seeded = await seedCollection(scopedRead(db.orm, world.workspaceId), {
      teamId: world.teamId,
      parentPageId: hostId,
      inline: true,
      createdBy: world.ownerId,
    });
    const databaseId = PageId.parse(seeded.collection);
    const [first] = await db.orm.select().from(views).where(and(eq(views.workspaceId, world.workspaceId), eq(views.id, seeded.viewId)));
    if (!first) throw new Error("no view");
    const shown = ViewId.parse(newId());
    await db.orm.insert(views).values({ ...first, id: shown, position: `${first.position}V` });

    await db.orm.insert(blocks).values({
      workspaceId: world.workspaceId, pageId: hostId, id: randomUUID(), parentBlockId: null, type: "databaseView",
      props: { databaseId, viewId: shown }, content: [], ord: 0,
    });
    const save = () => runInTx(db.pool, (tx) => saveHostAnchors(scoped(tx, world.workspaceId), hostId));
    const rowVersion = async () =>
      (await db.orm.execute(sql`SELECT xmin::text AS v FROM collections WHERE id = ${databaseId}`)).rows[0];

    await save();
    const written = await rowVersion();
    await save();
    expect(await rowVersion()).toEqual(written);

    const facts = () => runInTx(db.pool, (tx) => restoredBlockFacts(scoped(tx, world.workspaceId), databaseId));
    expect(await facts()).toMatchObject({ hostPageId: hostId, viewId: shown, afterBlockId: null });

    // The view it showed is gone: the first one.
    await db.orm.delete(views).where(and(eq(views.workspaceId, world.workspaceId), eq(views.id, shown)));
    expect(await facts()).toMatchObject({ viewId: seeded.viewId });
  });
});
