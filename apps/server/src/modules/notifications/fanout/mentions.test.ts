import { PageId, UserId, type DocBlock, type NotifyMentionsV1 } from "@tn/core/contracts";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { runInTx } from "../../../db/tx.ts";
import { createBodyMentionsHandler, createMentionHooks } from "../../comments/index.ts";
import { newId } from "../../../ids.ts";
import { userCtx } from "../../workspaces/test-helpers.ts";
import { notifications } from "../tables.ts";
import { createMentionsCreatedHandler } from "./mentions-created.ts";
import { handleNotifyMentions } from "./notify-mentions.ts";
import { createCommentsForTest, createFanoutHarness, seedFanoutWorld, type FanoutHarness, type FanoutWorld } from "./test-helpers.ts";

const db = getTestDb();
let world: FanoutWorld;
let h: FanoutHarness;

beforeEach(async () => {
  world = await seedFanoutWorld(db);
  h = createFanoutHarness(db);
});

afterAll(async () => {
  await closeTestDb();
});

async function rowsFor(userId: string) {
  const all = await db.orm
    .select({ userId: notifications.userId, type: notifications.type, payload: notifications.payload })
    .from(notifications)
    .where(eq(notifications.workspaceId, world.workspaceId));
  return all.filter((r) => r.userId === userId);
}

const mentionSpan = (userId: UserId) => ({ type: "mention" as const, userId });

describe("fanout mentions", () => {
  it("comment by B mentioning A: A gets exactly one mention row, no comment duplicate; rerun creates nothing", async () => {
    const { row } = await h.rows.create(world.ctx(world.owner), {
      collectionId: world.collectionId,
      props: { [world.titleId]: [{ text: "Page A" }] },
    });
    const pageId = PageId.parse(row.id);
    const t = createCommentsForTest(db, h);
    const memberCtx = userCtx({ workspaceId: world.workspaceId, userId: world.member, clientMutationId: "t1-c" });
    await t.service.createThread(memberCtx, {
      pageId,
      body: { v: 1, spans: [mentionSpan(world.owner), { type: "text", text: " look" }] },
    });
    const queued = h.enqueued.filter((j) => j.name === "notify-mentions").map((j) => j.payload as NotifyMentionsV1);
    expect(queued).toHaveLength(1);
    await h.drainNotifyActivity();

    const owner = await rowsFor(world.owner);
    expect(owner.map((r) => r.type)).toEqual(["mention"]);
    expect(await rowsFor(world.member)).toEqual([]);

    // Job rerun is a no-op (dedupe key mention:<id>).
    for (const payload of queued) await handleNotifyMentions(h.deps, payload);
    expect(await rowsFor(world.owner)).toHaveLength(1);
  });

  it("self comment-mention (author mentions self) produces no notification", async () => {
    const { row } = await h.rows.create(world.ctx(world.owner), {
      collectionId: world.collectionId,
      props: { [world.titleId]: [{ text: "Page S" }] },
    });
    const t = createCommentsForTest(db, h);
    await t.service.createThread(userCtx({ workspaceId: world.workspaceId, userId: world.member, clientMutationId: "t1-s" }), {
      pageId: PageId.parse(row.id),
      body: { v: 1, spans: [mentionSpan(world.member), { type: "text", text: " me" }] },
    });
    await h.drainNotifyActivity();
    expect(await rowsFor(world.member)).toEqual([]);
  });

  it("self body-mention (sole editor is the mentioned user) produces no notification", async () => {
    const { row } = await h.rows.create(world.ctx(world.owner), {
      collectionId: world.collectionId,
      props: { [world.titleId]: [{ text: "Body" }] },
    });
    const pageId = PageId.parse(row.id);
    const hooks = createMentionHooks();
    hooks.onMentionsCreated(createMentionsCreatedHandler({ jobs: h.jobs }));
    const handler = createBodyMentionsHandler({
      recentEditors: async () => [{ userId: world.owner, lastAt: FIXED_NOW }],
      mentionHooks: hooks,
      now: () => FIXED_NOW,
      newId,
    });
    const block: DocBlock = {
      id: "block-self",
      type: "paragraph",
      content: [
        { type: "text", text: "Hi ", styles: {} },
        { type: "mention", props: { userId: world.owner } },
      ],
      children: [],
    };
    await runInTx(db.pool, async (tx) => {
      await handler(tx, { workspaceId: world.workspaceId, pageId, blocks: [block] });
    });
    await h.drainNotifyActivity();
    expect(await rowsFor(world.owner)).toEqual([]);
  });
});
