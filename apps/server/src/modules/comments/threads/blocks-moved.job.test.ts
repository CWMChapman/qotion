import type { PageId } from "@tn/core/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import type { ServiceCtx } from "../../../db/ctx.ts";
import { newId } from "../../../ids.ts";
import { paragraphs } from "../anchors/test-doc.ts";
import { resolveRange, readDocText } from "../anchors/doc-text.ts";
import { rangeInput, seedBody } from "./anchor-test-helpers.ts";
import { commentsBlocksMovedJob } from "./blocks-moved.job.ts";
import { createTestComments, seedCommentsWorld } from "./test-helpers.ts";

const db = getTestDb();
let world: Awaited<ReturnType<typeof seedCommentsWorld>>;
let t: ReturnType<typeof createTestComments>;

const ctx = (): ServiceCtx => ({
  actor: { kind: "user", userId: world.ownerId },
  accountIndex: 0,
  sessionId: "sess-1",
  requestId: newId(),
  clientMutationId: newId(),
  now: FIXED_NOW,
  workspaceId: world.workspaceId,
});
const body = { v: 1 as const, spans: [{ type: "text" as const, text: "note" }] };

beforeAll(async () => {
  world = await seedCommentsWorld(db);
  t = createTestComments(db);
});
afterAll(closeTestDb);

describe("comments-blocks-moved", () => {
  it("moves block and range threads, re-anchoring by quote; a missing quote stays orphaned", async () => {
    const source = paragraphs(["a", "ship it on Friday"], ["b", "call the vendor"], ["k", "stays here"]);
    const from = await seedBody(db, world, source);
    const create = async (anchor: Parameters<typeof t.service.createThread>[1]["anchor"], pageId: PageId = from) =>
      (await t.service.createThread(ctx(), { pageId, anchor, body })).thread;
    const block = await create({ v: 1, kind: "block", blockId: "b" });
    const range = await create(rangeInput(source, "a", "on Friday"));
    const gone = await create(rangeInput(source, "b", "vendor"));
    const kept = await create({ v: 1, kind: "block", blockId: "k" });

    const target = paragraphs(["a", "ship it on Friday"], ["b", "call the supplier"]);
    const page = await seedBody(db, world, target);

    const job = commentsBlocksMovedJob({ pool: db.pool, pages: t.pages, docs: t.docs, now: () => FIXED_NOW, newId });
    const payload = { v: 1 as const, workspaceId: world.workspaceId, fromPageId: from, toPageId: page, blockIds: ["a", "b"] };
    await job.handler(payload, { jobId: "1" });
    await job.handler(payload, { jobId: "1" });

    const { rows } = await db.pool.query<{ id: string; page_id: string; version: number; anchor: Parameters<typeof resolveRange>[1] }>(
      "SELECT id, page_id, version, anchor FROM comment_threads WHERE id = ANY($1)",
      [[block.id, range.id, gone.id, kept.id]],
    );
    const byId = new Map(rows.map((row) => [row.id, row]));
    for (const thread of [block, range, gone]) expect(byId.get(thread.id)).toMatchObject({ page_id: page, version: thread.version + 1 });
    expect(byId.get(kept.id)).toMatchObject({ page_id: from, version: kept.version });
    const stateOf = (id: string) => {
      const anchor = byId.get(id)?.anchor;
      if (anchor === undefined) throw new Error("no thread");
      return resolveRange(readDocText(target), anchor);
    };
    expect(stateOf(range.id)).toMatchObject({ state: "ok", text: "on Friday" });
    expect(stateOf(gone.id).state).not.toBe("ok");
  });

  it("follows a block whose id was re-minted in the target", async () => {
    const source = paragraphs(["a", "ship it on Friday"]);
    const from = await seedBody(db, world, source);
    const create = async (anchor: Parameters<typeof t.service.createThread>[1]["anchor"]) =>
      (await t.service.createThread(ctx(), { pageId: from, anchor, body })).thread;
    const block = await create({ v: 1, kind: "block", blockId: "a" });
    const range = await create(rangeInput(source, "a", "on Friday"));
    const target = paragraphs(["a", "an older copy, on Friday"], ["a2", "ship it on Friday"]);
    const page = await seedBody(db, world, target);

    const job = commentsBlocksMovedJob({ pool: db.pool, pages: t.pages, docs: t.docs, now: () => FIXED_NOW, newId });
    const ids = { blockIds: ["a"], renamed: { a: "a2" } };
    await job.handler({ v: 1, workspaceId: world.workspaceId, fromPageId: from, toPageId: page, ...ids }, { jobId: "2" });

    const { rows } = await db.pool.query<{ id: string; page_id: string; block_id: string; anchor: Parameters<typeof resolveRange>[1] }>(
      "SELECT id, page_id, block_id, anchor FROM comment_threads WHERE id = ANY($1)",
      [[block.id, range.id]],
    );
    for (const row of rows) expect(row).toMatchObject({ page_id: page, block_id: "a2", anchor: { blockId: "a2" } });
    const moved = rows.find((row) => row.id === range.id);
    if (moved === undefined) throw new Error("no thread");
    expect(resolveRange(readDocText(target), moved.anchor)).toMatchObject({ state: "ok", text: "on Friday" });
  });
});
