import { PageId, type UserId } from "@tn/core/contracts";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { deliverNotice } from "../../../http/ws/notices.ts";
import type { WsConnection } from "../../../http/ws/registry.ts";
import { newId } from "../../../ids.ts";
import { isNoticeMessage } from "../../../infra/bus/port.ts";
import { seedMember, userCtx } from "../../workspaces/test-helpers.ts";
import { notifications, pageWatches } from "../tables.ts";
import {
  createCommentsForTest,
  createFanoutHarness,
  seedFanoutWorld,
  type FanoutHarness,
  type FanoutWorld,
} from "./test-helpers.ts";

const db = getTestDb();

let world: FanoutWorld;
let h: FanoutHarness;
let third: UserId;
let pageId: PageId;

afterAll(async () => {
  await closeTestDb();
});

beforeEach(async () => {
  world = await seedFanoutWorld(db);
  h = createFanoutHarness(db);
  third = (await seedMember(db, { workspaceId: world.workspaceId })).userId;
  const { row } = await h.rows.create(world.ctx(world.owner), {
    collectionId: world.collectionId,
    props: { [world.titleId]: [{ text: "Alpha" }] },
  });
  pageId = PageId.parse(row.id);
  h.enqueued.length = 0;
});

const ctx = (userId: UserId) => userCtx({ workspaceId: world.workspaceId, userId, clientMutationId: `t-${newId()}` });
const say = (text: string) => ({ v: 1 as const, spans: [{ type: "text" as const, text }] });
const mention = (userId: UserId) => ({ v: 1 as const, spans: [{ type: "mention" as const, userId }] });

async function typesFor(userId: UserId): Promise<string[]> {
  const rows = await db.orm
    .select({ userId: notifications.userId, type: notifications.type })
    .from(notifications)
    .where(eq(notifications.workspaceId, world.workspaceId));
  return rows.filter((r) => r.userId === userId).map((r) => r.type).sort();
}

describe("fanout: thread subscriptions and page mute", () => {
  it("someone mentioned in a thread gets its later replies", async () => {
    const t = createCommentsForTest(db, h);
    const { thread } = await t.service.createThread(ctx(world.member), { pageId, body: mention(third) });
    await h.drainNotifyActivity();
    expect(await typesFor(third)).toEqual(["mention"]);
    await t.service.reply(ctx(world.owner), { threadId: thread.id, body: say("reply") });
    await h.drainNotifyActivity();
    expect(await typesFor(third)).toEqual(["comment", "mention"]);
  });

  it("a muted thread participant gets no reply, but a mention still notifies", async () => {
    const t = createCommentsForTest(db, h);
    const { thread } = await t.service.createThread(ctx(third), { pageId, body: say("mine") });
    await h.drainNotifyActivity();
    await db.orm.insert(pageWatches).values({ workspaceId: world.workspaceId, userId: third, pageId, state: "mute" });
    await t.service.reply(ctx(world.member), { threadId: thread.id, body: say("reply") });
    await h.drainNotifyActivity();
    expect(await typesFor(third)).toEqual([]);
    await t.service.reply(ctx(world.member), { threadId: thread.id, body: mention(third) });
    await h.drainNotifyActivity();
    expect(await typesFor(third)).toEqual(["mention"]);
  });
});

describe("fanout: deleted comment", () => {
  it("removes its comment and mention rows and sends each recipient the ids and new unread count", async () => {
    const t = createCommentsForTest(db, h);
    await t.service.createThread(ctx(world.member), { pageId, body: say("kept") });
    const { thread: other } = await t.service.createThread(ctx(world.member), { pageId, body: mention(third) });
    await h.drainNotifyActivity();
    expect(await typesFor(world.owner)).toEqual(["comment", "comment"]);
    h.published.length = 0;

    await t.service.deleteComment(ctx(world.member), { commentId: other.comments[0]!.id });
    await h.drainNotifyActivity();

    expect(await typesFor(world.owner)).toEqual(["comment"]);
    expect(await typesFor(third)).toEqual([]);
    const removed = h.published.filter(isNoticeMessage).filter((m) => m.notice === "notification.removed");
    expect(removed.map((m) => [m.recipientUserId, m.ids.length, m.unreadCount]).sort()).toEqual(
      [
        [world.owner, 1, 1],
        [third, 1, 0],
      ].sort(),
    );

    const sent: unknown[] = [];
    const socket = { closed: false, workspaceId: world.workspaceId, userId: third, send: (m: unknown) => sent.push(m) };
    for (const msg of removed) deliverNotice([socket as unknown as WsConnection], msg);
    expect(sent).toMatchObject([{ type: "notice", notice: "notification.removed", unreadCount: 0 }]);
  });
});
