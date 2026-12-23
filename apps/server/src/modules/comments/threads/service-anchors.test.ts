import type { CommentBody, PageId } from "@tn/core/contracts";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { newId } from "../../../ids.ts";
import { userCtx } from "../../workspaces/test-helpers.ts";
import { paragraphs, xmlText } from "../anchors/test-doc.ts";
import { rangeInput, saveDoc, seedBody } from "./anchor-test-helpers.ts";
import { createTestComments, seedCommentsWorld } from "./test-helpers.ts";

const db = getTestDb();
const t = createTestComments(db);
const { service } = t;
let world: Awaited<ReturnType<typeof seedCommentsWorld>>;

beforeAll(async () => {
  world = await seedCommentsWorld(db);
});
afterAll(async () => {
  await closeTestDb();
});

const body: CommentBody = { v: 1, spans: [{ type: "text", text: "note" }] };
const ctx = (clientMutationId?: string) =>
  userCtx({ userId: world.ownerId, workspaceId: world.workspaceId, ...(clientMutationId === undefined ? {} : { clientMutationId }) });
const QUOTE = "quick brown fox";
const doc = () => paragraphs(["a", `the ${QUOTE} jumps`], ["b", "second"]);

async function count(sql: string, params: unknown[]): Promise<number> {
  return Number((await db.pool.query<{ n: string }>(sql, params)).rows[0]?.n);
}
const threadCount = (pageId: PageId) => count("SELECT count(*) AS n FROM comment_threads WHERE page_id = $1", [pageId]);

describe("createThread anchors", () => {
  it("stores page, block, legacy blockId and range anchors, deriving the range's blocks", async () => {
    const d = doc();
    const pageId = await seedBody(db, world, d);
    const page = await service.createThread(ctx(), { pageId, body });
    expect(page.thread.anchor).toEqual({ v: 1, kind: "page" });
    const legacy = await service.createThread(ctx(), { pageId, blockId: "b", body });
    expect(legacy.thread.anchor).toEqual({ v: 1, kind: "block", blockId: "b" });
    const block = await service.createThread(ctx(), { pageId, anchor: { v: 1, kind: "block", blockId: "a" }, body });
    expect(block.thread.blockId).toBe("a");
    const before = t.messages.length;
    const range = await service.createThread(ctx(), { pageId, anchor: { ...rangeInput(d, "a", QUOTE), blockId: "b" }, body });
    expect(range.thread.blockId).toBe("a");
    expect(range.thread.anchor).toMatchObject({ kind: "range", blockId: "a", quote: QUOTE });
    expect(t.messages).toHaveLength(before + 1);
    const [row] = (await db.pool.query("SELECT event FROM activity WHERE target_id = $1", [range.thread.comments[0]?.id])).rows;
    expect(row?.event).toMatchObject({ event: "comment.created", anchorKind: "range" });
  });

  it("refuses a wrong quote, a missing block, a mismatched blockId and deleted text", async () => {
    const d = doc();
    const pageId = await seedBody(db, world, d);
    const anchor = rangeInput(d, "a", QUOTE);
    const create = (input: Omit<Parameters<typeof service.createThread>[1], "pageId" | "body">) =>
      service.createThread(ctx(), { pageId, body, ...input });
    await expect(create({ anchor: { ...anchor, quote: "invented" } })).rejects.toMatchObject({ code: "ANCHOR_QUOTE_MISMATCH" });
    await expect(create({ anchor, blockId: "b" })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    await expect(create({ blockId: "nope" })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    await expect(create({ anchor: { v: 1, kind: "block", blockId: "nope" } })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    xmlText(d, "a").delete(0, xmlText(d, "a").length);
    await saveDoc(db, pageId, d);
    await expect(create({ anchor })).rejects.toMatchObject({ code: "ANCHOR_TEXT_GONE" });
    expect(await threadCount(pageId)).toBe(0);
  });

  it("replays a retried range create without reading the doc, after its text was deleted", async () => {
    const d = doc();
    const pageId = await seedBody(db, world, d);
    const mutation = `retry-${newId()}`;
    const input = { pageId, anchor: rangeInput(d, "a", QUOTE), body };
    const first = await service.createThread(ctx(mutation), input);
    xmlText(d, "a").delete(0, xmlText(d, "a").length);
    await saveDoc(db, pageId, d);
    const read = vi.spyOn(t.docs, "readYDocFlushed");
    const again = await service.createThread(ctx(mutation), input);
    expect(again.thread.id).toBe(first.thread.id);
    expect(read).not.toHaveBeenCalled();
    read.mockRestore();
    expect(await threadCount(pageId)).toBe(1);
    expect(await count("SELECT count(*) AS n FROM activity WHERE client_mutation_id = $1", [mutation])).toBe(1);
  });

  it("verifies before the transaction, so a slow flush holds no lock", async () => {
    const d = doc();
    const pageId = await seedBody(db, world, d);
    const real = t.docs.readYDocFlushed;
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const read = vi.spyOn(t.docs, "readYDocFlushed").mockImplementationOnce(async (c, p) => {
      await gate;
      return real(c, p);
    });
    const slow = service.createThread(ctx(), { pageId, anchor: rangeInput(d, "a", QUOTE), body });
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    // An inline create needs the same per-page lock as `slow`; a page create never takes it.
    await expect(service.createThread(ctx(), { pageId, blockId: "b", body })).resolves.toBeDefined();
    expect(await threadCount(pageId)).toBe(1);
    release();
    await slow;
    expect(await threadCount(pageId)).toBe(2);
    read.mockRestore();
  });

  it("caps open inline threads at 500, exactly under concurrency; page threads are not counted", async () => {
    const pageId = await seedBody(db, world, doc());
    await db.pool.query(
      `INSERT INTO comment_threads (id, workspace_id, page_id, team_id, block_id, anchor_kind, anchor, last_activity_at, created_by)
       SELECT gen_random_uuid()::text, $1, $2, $3, 'a', 'block', '{"v":1,"kind":"block","blockId":"a"}'::jsonb, now(), $4
       FROM generate_series(1, 499)`,
      [world.workspaceId, pageId, world.teamId, world.ownerId],
    );
    const inline = () => service.createThread(ctx(), { pageId, blockId: "a", body });
    const settled = await Promise.allSettled([inline(), inline()]);
    expect(settled.map((s) => s.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(settled.find((s) => s.status === "rejected")).toMatchObject({ reason: { code: "LIMIT_EXCEEDED" } });
    await expect(service.createThread(ctx(), { pageId, body })).resolves.toBeDefined();
  });

  it("reads a trashed page's threads but answers PAGE_TRASHED to every write", async () => {
    const d = doc();
    const pageId = await seedBody(db, world, d);
    const { thread } = await service.createThread(ctx(), { pageId, body });
    const commentId = thread.comments[0]?.id;
    if (commentId === undefined) throw new Error("no comment");
    await db.pool.query("UPDATE pages SET trashed_at = now(), trashed_by = $2, trashed_root_id = id WHERE id = $1", [pageId, world.ownerId]);
    expect((await service.listThreads(ctx(), { pageId })).threads).toHaveLength(1);
    const heal = { pageId, heals: [{ threadId: thread.id, version: 1, start: rangeInput(d, "a", QUOTE).start, end: rangeInput(d, "a", QUOTE).end }] };
    for (const write of [
      () => service.createThread(ctx(), { pageId, body }),
      () => service.reply(ctx(), { threadId: thread.id, body }),
      () => service.resolveThread(ctx(), { threadId: thread.id, resolved: true }),
      () => service.updateComment(ctx(), { commentId, body }),
      () => service.deleteComment(ctx(), { commentId }),
      () => service.healAnchors(ctx(), heal),
    ]) {
      await expect(write()).rejects.toMatchObject({ code: "PAGE_TRASHED" });
    }
  });

  it("marks silent creates and replies as imported on their activity rows", async () => {
    const pageId = await seedBody(db, world, doc());
    const { thread } = await service.createThread(ctx(), { pageId, body, silent: true });
    const { comment } = await service.reply(ctx(), { threadId: thread.id, body, silent: true });
    const { comment: normal } = await service.reply(ctx(), { threadId: thread.id, body });
    const diffs = async (id: string | undefined) =>
      (await db.pool.query("SELECT diff FROM activity WHERE target_id = $1", [id])).rows[0]?.diff;
    expect(await diffs(thread.comments[0]?.id)).toEqual({ v: 1, imported: true });
    expect(await diffs(comment.id)).toEqual({ v: 1, imported: true });
    expect(await diffs(normal.id)).toBeNull();
  });
});
