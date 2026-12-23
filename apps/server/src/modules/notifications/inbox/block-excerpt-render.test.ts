import { MentionId, NotificationId, PageId, UserId } from "@tn/core/contracts";
import { keyBetween } from "@tn/core/domain";
import { afterAll, describe, expect, it } from "vitest";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { newId } from "../../../ids.ts";
import { blockExcerptKey, getBlockExcerpts } from "../../content/index.ts";
import { blocks, pages } from "../../content/tables.ts";
import { getUsersByIds } from "../../identity/index.ts";
import { getWorkspaceRow, listMemberIds } from "../../workspaces/index.ts";
import { seedWorkspace } from "../../workspaces/test-helpers.ts";
import { renderNotifications, type InboxRenderDeps } from "./render.ts";
import type { NotificationRow } from "./repo.ts";

const db = getTestDb();
afterAll(closeTestDb);

const deps: InboxRenderDeps = {
  recipientAccess: { filterReaders: async (_d, o) => [...o.userIds] },
  getWorkspaceRow,
  listMemberIds,
  getUsersByIds: (_d, ids) => getUsersByIds(db, [...ids]),
  getPagesMeta: async (_d, o) => new Map(o.pageIds.map((id) => [id, { title: "Page", collectionId: null }])),
  getCommentForNotification: async () => null,
  getPropertySchemas: async () => [],
  getBlockExcerpts,
};

describe("body mention excerpt (R2a)", () => {
  it("shows the mentioned block's text with member names, and null for a missing block", async () => {
    const ws = await seedWorkspace(db);
    const userId = UserId.parse(ws.userId);
    const [owner] = await getUsersByIds(db, [userId]);
    const pageId = PageId.parse(newId());
    await db.orm.insert(pages).values({
      id: pageId,
      workspaceId: ws.workspaceId,
      teamId: ws.teamId,
      parentType: "team",
      parentPageId: null,
      collectionId: null,
      position: keyBetween(null, null),
      createdBy: userId,
      updatedBy: userId,
    });
    await db.orm.insert(blocks).values({
      workspaceId: ws.workspaceId,
      pageId,
      id: "b1",
      parentBlockId: null,
      type: "paragraph",
      props: {},
      content: [
        { type: "text", text: "ping ", styles: {} },
        { type: "mention", props: { userId } },
        { type: "text", text: " about the launch", styles: {} },
      ],
      ord: 0,
    });
    const row = (blockId: string): NotificationRow => {
      const id = NotificationId.parse(newId());
      return {
        id,
        workspaceId: ws.workspaceId,
        userId,
        pageId,
        type: "mention",
        payload: {
          v: 1,
          type: "mention",
          pageId,
          blockId,
          commentId: null,
          threadId: null,
          mentionId: MentionId.parse(newId()),
          actorId: null,
        },
        dedupeKey: id,
        readAt: null,
        createdAt: new Date(),
      } as NotificationRow;
    };
    const rows = [row("b1"), row("gone")];

    const out = await renderNotifications(db, deps, { workspaceId: ws.workspaceId, userId, rows });

    expect(out.get(rows[0]!.id)?.excerpt).toBe(`ping @${owner!.name} about the launch`);
    expect(out.get(rows[1]!.id)?.excerpt).toBeNull();
    const other = await getBlockExcerpts(db, { workspaceId: ws.workspaceId, refs: [{ pageId, blockId: "b1" }] });
    expect(other.has(blockExcerptKey({ pageId, blockId: "b1" }))).toBe(true);
  });
});
