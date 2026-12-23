import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { PropertyId } from "@tn/core/contracts";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { seedCollection } from "../../../../test/harness/seed-database.ts";
import { scoped } from "../../../db/scoped.ts";
import { runInTx } from "../../../db/tx.ts";
import { newId } from "../../../ids.ts";
import { seedWorkspace, userCtx } from "../../workspaces/test-helpers.ts";
import { pages } from "../pages/tables.ts";
import { deriveRowSearchHandler, lockRows } from "./search-text.ts";
import { createTestRows } from "./test-helpers.ts";

const db = getTestDb();

afterAll(async () => {
  await closeTestDb();
});

describe("rows/search-text job", () => {
  it("waits for the row lock before reading, so an edit committed meanwhile is what gets indexed", async () => {
    const { workspaceId, teamId, userId } = await seedWorkspace(db);
    const notesId = PropertyId.parse(randomUUID());
    const { collection } = await runInTx(db.pool, async (tx) =>
      seedCollection(scoped(tx, workspaceId), {
        teamId,
        createdBy: userId,
        properties: [{ id: notesId, name: "Notes", type: "text", config: {} }],
      }),
    );
    const ctx = () => ({ ...userCtx({ workspaceId, userId, clientMutationId: `cmid-${newId()}` }), now: FIXED_NOW });
    const { service } = createTestRows(db);
    const { row } = await service.create(ctx(), { collectionId: collection, props: { [notesId]: [{ text: "stale" }] } });

    const { job } = await runInTx(db.pool, async (tx) => {
      await lockRows(tx, [row.id]);
      const running = deriveRowSearchHandler({ db })({ v: 1, workspaceId, rowIds: [row.id, row.id] });
      await expect
        .poll(async () => {
          const res = await db.pool.query(
            `SELECT 1 FROM pg_locks
              WHERE locktype = 'advisory' AND NOT granted
                AND ((classid::bigint << 32) | objid::bigint) = hashtextextended('row-search:' || $1::text, 0)`,
            [row.id],
          );
          return res.rowCount;
        })
        .toBe(1);
      await service.patch(ctx(), { rowId: row.id, props: { [notesId]: [{ text: "fresh" }] } });
      return { job: running };
    });
    await job;

    const [page] = await db.orm.select({ text: pages.searchPropsText }).from(pages).where(eq(pages.id, row.id));
    expect(page?.text).toContain("fresh");
    expect(page?.text).not.toContain("stale");
  });
});
