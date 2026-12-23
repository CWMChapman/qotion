import { BlockAnchor, CommentId, PageId, ThreadId, type ThreadAnchor } from "@tn/core/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { scoped, scopedRead, type Scoped } from "../../../db/scoped.ts";
import { runInTx } from "../../../db/tx.ts";
import { newId } from "../../../ids.ts";
import { seedWorkspace } from "../../workspaces/test-helpers.ts";
import {
  createThreadWithComment,
  insertReply,
  listThreadsByPage,
  lockAndCountInlineThreads,
  updateThreadAnchor,
} from "./repo.ts";

const POS = { fmt: "y13", b64: "AAAA" } as const;
const RANGE = {
  v: 1,
  kind: "range",
  start: POS,
  end: POS,
  blockId: BlockAnchor.parse("blk-1"),
  quote: "ship it",
} as const;
const body = { v: 1, spans: [{ type: "text", text: "hi" }] } as const;
const later = new Date(FIXED_NOW.getTime() + 60_000);

describe("thread anchors in the repo", () => {
  let ws: Awaited<ReturnType<typeof seedWorkspace>>;
  const pageId = PageId.parse(newId());
  const ids = { page: ThreadId.parse(newId()), block: ThreadId.parse(newId()), range: ThreadId.parse(newId()) };
  const inTx = <R>(fn: (s: Scoped) => Promise<R>): Promise<R> =>
    runInTx(getTestDb().pool, (tx) => fn(scoped(tx, ws.workspaceId)));
  const who = () => ({
    teamId: ws.teamId,
    authorId: ws.userId,
    actorKind: "user" as const,
    actorClientId: null,
    body: { v: body.v, spans: [...body.spans] },
  });
  const create = (threadId: ThreadId, blockId: BlockAnchor | null, anchor?: ThreadAnchor) =>
    inTx((s) =>
      createThreadWithComment(s, {
        ...who(),
        threadId,
        commentId: CommentId.parse(newId()),
        pageId,
        blockId,
        ...(anchor === undefined ? {} : { anchor }),
        at: FIXED_NOW,
      }),
    );

  beforeAll(async () => {
    ws = await seedWorkspace(getTestDb());
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it("derives page, block and range anchors", async () => {
    expect((await create(ids.page, null)).anchor).toEqual({ v: 1, kind: "page" });
    expect((await create(ids.block, BlockAnchor.parse("blk-2"))).anchor).toEqual({ v: 1, kind: "block", blockId: "blk-2" });
    const range = await create(ids.range, null, RANGE);
    expect(range).toMatchObject({ anchor: RANGE, blockId: "blk-1", lastActivityAt: FIXED_NOW.toISOString() });
  });

  it("lists by last activity; a reply moves its thread first", async () => {
    await inTx((s) => insertReply(s, { ...who(), threadId: ids.block, commentId: CommentId.parse(newId()), at: later }));
    const list = await listThreadsByPage(scopedRead(getTestDb().orm, ws.workspaceId), { pageId, includeResolved: false });
    expect(list.map((t) => t.id)).toEqual([ids.block, ids.page, ids.range]);
    expect(list[0]?.lastActivityAt).toBe(later.toISOString());
  });

  it("moves a range anchor and block_id together, only at the same version and only for ranges", async () => {
    const next = { ...RANGE, blockId: BlockAnchor.parse("blk-9") };
    const input = { teamId: ws.teamId, version: 1, anchor: next };
    const moved = await inTx((s) => updateThreadAnchor(s, { ...input, threadId: ids.range }));
    expect(moved).toMatchObject({ blockId: "blk-9", anchor: next, version: 2 });
    expect(await inTx((s) => updateThreadAnchor(s, { ...input, threadId: ids.range }))).toBeNull();
    expect(await inTx((s) => updateThreadAnchor(s, { ...input, threadId: ids.block }))).toBeNull();
  });

  it("counts open inline threads only", async () => {
    expect(await inTx((s) => lockAndCountInlineThreads(s, pageId))).toBe(2);
  });
});
