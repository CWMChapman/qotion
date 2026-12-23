import { randomUUID } from "node:crypto";
import { BlockAnchor, CommentId, MentionId, PageId, ThreadId, UserId, type WorkspaceId } from "@tn/core/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { seedWorkspace } from "../../workspaces/test-helpers.ts";
import { commentThreads, comments, mentions } from "../tables.ts";
import { getMentionsForNotification } from "./notify-query.ts";

const db = getTestDb();
let workspaceId: WorkspaceId;
let userId: UserId;
const pageId = PageId.parse(randomUUID());

beforeAll(async () => {
  const ws = await seedWorkspace(db);
  workspaceId = ws.workspaceId;
  userId = ws.userId;
});

afterAll(async () => {
  await closeTestDb();
});

async function insertMention(sourceKey: string, opts: { commentId?: CommentId; removed?: boolean } = {}) {
  const id = MentionId.parse(randomUUID());
  await db.orm.insert(mentions).values({
    id,
    workspaceId,
    pageId,
    userId,
    createdBy: null,
    sourceKey,
    commentId: opts.commentId ?? null,
    removedAt: opts.removed ? new Date() : null,
  });
  return id;
}

async function insertComment(blockId: string, deleted: boolean): Promise<{ commentId: CommentId; threadId: ThreadId }> {
  const threadId = ThreadId.parse(randomUUID());
  const commentId = CommentId.parse(randomUUID());
  await db.orm.insert(commentThreads).values({
    id: threadId,
    workspaceId,
    pageId,
    blockId,
    anchorKind: "block",
    anchor: { v: 1, kind: "block", blockId },
    createdBy: userId,
    lastActivityAt: new Date(),
  });
  await db.orm.insert(comments).values({
    id: commentId,
    workspaceId,
    threadId,
    authorId: userId,
    actorKind: "user",
    body: deleted ? null : { v: 1, spans: [{ type: "text", text: "x" }] },
    deletedAt: deleted ? new Date() : null,
  });
  return { commentId, threadId };
}

describe("comments mentions: getMentionsForNotification (10.4 read)", () => {
  it("returns no rows for an empty id list", async () => {
    expect(await getMentionsForNotification(db, { workspaceId, mentionIds: [] })).toEqual([]);
  });

  it("returns a live body mention with its block id from source_key and no thread", async () => {
    const id = await insertMention("body:block-a");
    const [row] = await getMentionsForNotification(db, { workspaceId, mentionIds: [id] });
    expect(row).toMatchObject({ id, pageId, userId, commentId: null, threadId: null, blockId: BlockAnchor.parse("block-a") });
  });

  it("omits a tombstoned body mention", async () => {
    const id = await insertMention("body:block-b", { removed: true });
    expect(await getMentionsForNotification(db, { workspaceId, mentionIds: [id] })).toEqual([]);
  });

  it("returns a live comment mention with thread and block; omits one whose comment is deleted", async () => {
    const live = await insertComment("block-c", false);
    const liveMention = await insertMention("comment:live", { commentId: live.commentId });
    const [row] = await getMentionsForNotification(db, { workspaceId, mentionIds: [liveMention] });
    expect(row).toMatchObject({ threadId: live.threadId, blockId: BlockAnchor.parse("block-c"), commentId: live.commentId });

    const gone = await insertComment("block-d", true);
    const goneMention = await insertMention("comment:gone", { commentId: gone.commentId });
    expect(await getMentionsForNotification(db, { workspaceId, mentionIds: [goneMention] })).toEqual([]);
  });
});
