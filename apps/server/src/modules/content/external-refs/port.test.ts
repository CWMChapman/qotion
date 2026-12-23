import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { WorkspaceId } from "@tn/core/contracts";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { seedWorkspace } from "../../workspaces/test-helpers.ts";
import { createExternalRefsPort } from "./port.ts";

const db = getTestDb();
const refs = createExternalRefsPort(db);

let ws1: WorkspaceId;
let ws2: WorkspaceId;

beforeAll(async () => {
  ws1 = (await seedWorkspace(db, { name: "Refs WS1" })).workspaceId;
  ws2 = (await seedWorkspace(db, { name: "Refs WS2" })).workspaceId;
});

afterAll(async () => {
  await closeTestDb();
});

describe("external-refs port", () => {
  it("upsert twice with the same key -> one row, second target_id wins", async () => {
    const externalId = "notion-row-1";
    await refs.upsert(ws1, {
      source: "notion",
      targetType: "row",
      externalId,
      targetId: "row-first",
      meta: { v: 1, generation: 0 },
    }, FIXED_NOW);

    await refs.upsert(ws1, {
      source: "notion",
      targetType: "row",
      externalId,
      targetId: "row-second",
      meta: { v: 1, generation: 1, bodyWritten: true },
    }, FIXED_NOW);

    const found = await refs.find(ws1, "row", externalId);
    expect(found).toEqual({
      workspaceId: ws1,
      source: "notion",
      targetType: "row",
      externalId,
      targetId: "row-second",
      meta: { v: 1, generation: 1, bodyWritten: true },
    });

    const countRes = await db.pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM external_refs
       WHERE workspace_id = $1 AND source = 'notion' AND target_type = 'row' AND external_id = $2`,
      [ws1, externalId],
    );
    expect(countRes.rows[0]?.count).toBe("1");

    const all = await refs.findAll(ws1, "row");
    expect(all.get(externalId)?.targetId).toBe("row-second");
  });

  it("another workspace's ref is invisible to find and findAll", async () => {
    const externalId = "notion-col-shared-key";
    await refs.upsert(ws1, {
      source: "notion",
      targetType: "collection",
      externalId,
      targetId: "col-in-ws1",
      meta: null,
    }, FIXED_NOW);

    expect(await refs.find(ws2, "collection", externalId)).toBeNull();
    const ws2All = await refs.findAll(ws2, "collection");
    expect(ws2All.has(externalId)).toBe(false);

    const ws1Found = await refs.find(ws1, "collection", externalId);
    expect(ws1Found?.targetId).toBe("col-in-ws1");
    expect(ws1Found?.meta).toBeNull();
  });

  it("invalid meta in DB throws on read (find and findAll)", async () => {
    const externalId = "notion-file-bad-meta";
    await db.pool.query(
      `INSERT INTO external_refs (workspace_id, source, target_type, external_id, target_id, meta)
       VALUES ($1, 'notion', 'file', $2, 'file-1', $3::jsonb)`,
      [ws1, externalId, JSON.stringify({ v: 99, bogus: true })],
    );

    await expect(refs.find(ws1, "file", externalId)).rejects.toThrow();
    await expect(refs.findAll(ws1, "file")).rejects.toThrow();
  });
});
