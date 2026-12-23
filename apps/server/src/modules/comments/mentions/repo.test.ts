import { MentionId, PageId, UserId, type CommentBody } from "@tn/core/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { runInTx } from "../../../db/tx.ts";
import { newId } from "../../../ids.ts";
import { seedWorkspace } from "../../workspaces/test-helpers.ts";
import { mentionUserIds } from "./extract.ts";
import { createMentionHooks } from "./hooks.ts";
import {
  deleteMentions,
  insertMentions,
  listBodyMentions,
  revive,
  tombstone,
} from "./repo.ts";

const db = getTestDb();

let workspaceId: Awaited<ReturnType<typeof seedWorkspace>>["workspaceId"];
let userId: UserId;

beforeAll(async () => {
  const ws = await seedWorkspace(db);
  workspaceId = ws.workspaceId;
  userId = ws.userId;
});

afterAll(async () => {
  await closeTestDb();
});

describe("mentionUserIds", () => {
  it("extracts unique user ids in first-seen order", () => {
    const u1 = UserId.parse(newId());
    const u2 = UserId.parse(newId());
    const body: CommentBody = {
      v: 1,
      spans: [
        { type: "text", text: "Hi " },
        { type: "mention", userId: u1 },
        { type: "text", text: " and " },
        { type: "mention", userId: u2 },
        { type: "text", text: " again " },
        { type: "mention", userId: u1 },
      ],
    };
    expect(mentionUserIds(body)).toEqual([u1, u2]);
  });
});

describe("mentions repo & hooks", () => {
  it("inserts, deduplicates on conflict, tombstones, revives, and deletes", async () => {
    const pageId = PageId.parse(newId());
    const id1 = MentionId.parse(newId());
    const id2 = MentionId.parse(newId());
    const hooks = createMentionHooks();
    const emitted: MentionId[][] = [];
    hooks.onMentionsCreated(async (_tx, e) => {
      emitted.push(e.mentionIds);
    });

    await runInTx(db.pool, async (tx) => {
      const first = await insertMentions(tx, [
        {
          id: id1,
          workspaceId,
          pageId,
          userId,
          createdBy: userId,
          sourceKey: "body:b1",
          commentId: null,
          createdAt: FIXED_NOW,
        },
      ]);
      expect(first).toEqual([id1]);
      await hooks.emit(tx, { workspaceId, mentionIds: first });

      const dup = await insertMentions(tx, [
        {
          id: id2,
          workspaceId,
          pageId,
          userId,
          createdBy: userId,
          sourceKey: "body:b1",
          commentId: null,
          createdAt: FIXED_NOW,
        },
      ]);
      expect(dup).toEqual([]);
      await hooks.emit(tx, { workspaceId, mentionIds: dup });

      await tombstone(tx, [id1], FIXED_NOW);
      const tombstoned = await listBodyMentions(tx, { workspaceId, pageId });
      expect(tombstoned).toHaveLength(1);
      expect(tombstoned[0]?.removedAt).toEqual(FIXED_NOW);

      await revive(tx, [id1]);
      const revived = await listBodyMentions(tx, { workspaceId, pageId });
      expect(revived[0]?.removedAt).toBeNull();

      await deleteMentions(tx, [id1]);
      const afterDel = await listBodyMentions(tx, { workspaceId, pageId });
      expect(afterDel).toEqual([]);
    });

    expect(emitted).toEqual([[id1]]);
  });
});
