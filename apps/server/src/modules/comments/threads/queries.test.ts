import { BlockAnchor, CommentId, PageId, ThreadId, type ThreadAnchor, type WorkspaceId } from "@tn/core/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { listActivityForTarget } from "../../../db/activity-read.ts";
import { scoped } from "../../../db/scoped.ts";
import { runInTx } from "../../../db/tx.ts";
import { newId } from "../../../ids.ts";
import { seedWorkspace } from "../../workspaces/test-helpers.ts";
import { paragraphs } from "../anchors/test-doc.ts";
import { listCommentQuotes, listPageCommentIds } from "./queries.ts";
import { createThreadWithComment } from "./repo.ts";

const db = getTestDb();
const POS = { fmt: "y13", b64: "AAAA" } as const;
const RANGE = { v: 1, kind: "range", start: POS, end: POS, blockId: BlockAnchor.parse("blk-r"), quote: "ship it" } as const;

describe("page comment queries", () => {
  let ws: Awaited<ReturnType<typeof seedWorkspace>>;
  const pageId = PageId.parse(newId());
  const otherPageId = PageId.parse(newId());
  const ids = {
    range: CommentId.parse(newId()),
    block: CommentId.parse(newId()),
    page: CommentId.parse(newId()),
    newer: CommentId.parse(newId()),
    elsewhere: CommentId.parse(newId()),
  };
  const newerThread = ThreadId.parse(newId());
  const readDoc = async () => paragraphs(["blk-b", "whole block text"]);

  const create = (
    commentId: CommentId,
    input: { onPage?: PageId; threadId?: ThreadId; blockId?: string; anchor?: ThreadAnchor } = {},
  ) =>
    runInTx(db.pool, (tx) =>
      createThreadWithComment(scoped(tx, ws.workspaceId), {
        teamId: ws.teamId,
        authorId: ws.userId,
        actorKind: "user",
        actorClientId: null,
        body: { v: 1, spans: [{ type: "text", text: "hi" }] },
        threadId: input.threadId ?? ThreadId.parse(newId()),
        commentId,
        pageId: input.onPage ?? pageId,
        blockId: input.blockId === undefined ? null : BlockAnchor.parse(input.blockId),
        ...(input.anchor === undefined ? {} : { anchor: input.anchor }),
        at: FIXED_NOW,
      }),
    );

  beforeAll(async () => {
    ws = await seedWorkspace(db);
    await create(ids.range, { anchor: RANGE });
    await create(ids.block, { blockId: "blk-b" });
    await create(ids.page);
    await create(ids.newer, { threadId: newerThread, anchor: RANGE });
    await create(ids.elsewhere, { onPage: otherPageId, anchor: RANGE });
    await db.pool.query(`UPDATE comment_threads SET anchor = jsonb_set(anchor, '{v}', '2') WHERE id = $1`, [newerThread]);
  });

  afterAll(async () => {
    await closeTestDb();
  });

  const quotes = async (workspaceId: WorkspaceId) =>
    Object.fromEntries(await listCommentQuotes(db, { workspaceId, commentIds: Object.values(ids), readDoc }));

  it("quotes range and block threads only; a newer anchor is skipped, not thrown", async () => {
    expect(await quotes(ws.workspaceId)).toEqual({
      [ids.range]: "ship it",
      [ids.block]: "whole block text",
      [ids.elsewhere]: "ship it",
    });
  });

  it("returns nothing for another workspace's comment ids", async () => {
    const foreign = await seedWorkspace(db);
    expect(await quotes(foreign.workspaceId)).toEqual({});
    expect(await listPageCommentIds(db, { workspaceId: foreign.workspaceId, pageId })).toEqual([]);
  });

  it("keeps another page's comment activity out of the page's feed", async () => {
    const targets = [ids.range, ids.elsewhere];
    for (const [index, commentId] of targets.entries()) {
      await db.pool.query(
        `INSERT INTO activity (id, seq, workspace_id, actor_id, actor_kind, client_mutation_id, verb, target_type, target_id, request_id)
         VALUES ($1, $2, $3, $4, 'user', $1, 'comment.created', 'comment', $5, 'r')`,
        [newId(), index + 1, ws.workspaceId, ws.userId, commentId],
      );
    }
    const commentIds = await listPageCommentIds(db, { workspaceId: ws.workspaceId, pageId });
    expect([...commentIds].sort()).toEqual([ids.range, ids.block, ids.page, ids.newer].sort());
    const rows = await listActivityForTarget(db, {
      workspaceId: ws.workspaceId,
      targetTypes: ["page", "row"],
      targetId: pageId,
      limit: 10,
      commentIds,
    });
    expect(rows.map((row) => row.targetId)).toEqual([ids.range]);
  });
});
