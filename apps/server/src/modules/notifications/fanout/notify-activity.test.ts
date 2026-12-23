import { DOC_FRAGMENT, PageId, Uuid, type NotifyActivityV1 } from "@tn/core/contracts";
import { eq } from "drizzle-orm";
import * as Y from "yjs";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { seedPage } from "../../../../test/harness/content.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { activity } from "../../../db/tables.ts";
import { newId } from "../../../ids.ts";
import { blocksToYDoc, createPageService, createPagesHooks, createPagesPort } from "../../content/index.ts";
import { createWorkspaceAccess } from "../../workspaces/index.ts";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { seedTeam, seedTeamMember, userCtx } from "../../workspaces/test-helpers.ts";
import { notifications, pageWatches } from "../tables.ts";
import { handleNotifyActivity } from "./notify-activity.ts";
import {
  createCommentsForTest,
  createFanoutHarness,
  removeMember,
  seedFanoutWorld,
  type FanoutHarness,
  type FanoutWorld,
} from "./test-helpers.ts";

const db = getTestDb();

let world: FanoutWorld;
let h: FanoutHarness;

afterAll(async () => {
  await closeTestDb();
});

beforeEach(async () => {
  world = await seedFanoutWorld(db);
  h = createFanoutHarness(db);
});

async function rowsFor(userId: string) {
  const all = await db.orm
    .select({
      userId: notifications.userId,
      type: notifications.type,
      payload: notifications.payload,
      dedupeKey: notifications.dedupeKey,
    })
    .from(notifications)
    .where(eq(notifications.workspaceId, world.workspaceId));
  return all.filter((r) => r.userId === userId);
}

async function createRow(): Promise<PageId> {
  const { row } = await h.rows.create(world.ctx(world.owner), {
    collectionId: world.collectionId,
    props: { [world.titleId]: [{ text: "Alpha" }], [world.statusId]: world.optTodo },
  });
  return PageId.parse(row.id);
}

describe("fanout notify-activity: comments", () => {
  it("control: a comment by the member notifies the row owner (watcher) as type comment", async () => {
    const rowId = await createRow();
    const t = createCommentsForTest(db, h);
    await t.service.createThread(userCtx({ workspaceId: world.workspaceId, userId: world.member, clientMutationId: "c1" }), {
      pageId: rowId,
      body: { v: 1, spans: [{ type: "text", text: "hi" }] },
    });
    await h.drainNotifyActivity();
    const owner = await rowsFor(world.owner);
    expect(owner.map((r) => r.type)).toEqual(["comment"]);
    expect(await rowsFor(world.member)).toEqual([]);
  });

  it("comment deleted before notify-activity runs -> no comment rows", async () => {
    const rowId = await createRow();
    const t = createCommentsForTest(db, h);
    const memberCtx = userCtx({ workspaceId: world.workspaceId, userId: world.member, clientMutationId: "c2" });
    const { thread } = await t.service.createThread(memberCtx, {
      pageId: rowId,
      body: { v: 1, spans: [{ type: "text", text: "soon gone" }] },
    });
    const commentId = thread.comments[0]?.id;
    if (commentId === undefined) throw new Error("comment not created");
    await t.service.deleteComment(userCtx({ workspaceId: world.workspaceId, userId: world.member, clientMutationId: "c3" }), {
      commentId,
    });
    await h.drainNotifyActivity();
    expect(await rowsFor(world.owner)).toEqual([]);
  });
});

/** A one-paragraph body and the range anchor around `quote` in it. */
const BODY_TEXT = "the quick brown fox";
function rangeAnchor(doc: Y.Doc, quote: string) {
  const [text] = [...doc.getXmlFragment(DOC_FRAGMENT).createTreeWalker((node) => node instanceof Y.XmlText)];
  if (!(text instanceof Y.XmlText)) throw new Error("no text");
  const point = (offset: number, assoc: number) => {
    const position = Y.createRelativePositionFromTypeIndex(text, offset, assoc);
    return { fmt: "y13" as const, b64: Buffer.from(Y.encodeRelativePosition(position)).toString("base64url") };
  };
  const at = BODY_TEXT.indexOf(quote);
  return { v: 1 as const, kind: "range" as const, start: point(at, 0), end: point(at + quote.length, -1), quote };
}

describe("fanout notify-activity: anchored and imported comments", () => {
  const text = { v: 1 as const, spans: [{ type: "text" as const, text: "hi" }] };
  const memberCtx = () => userCtx({ workspaceId: world.workspaceId, userId: world.member, clientMutationId: `c-${newId()}` });

  it("a range thread with a mention notifies the watcher and the mentioned user like a block thread", async () => {
    const rowId = await createRow();
    const doc = blocksToYDoc([{ id: "a", type: "paragraph", content: BODY_TEXT }]);
    const t = createCommentsForTest(db, h, () => doc);
    await t.service.createThread(memberCtx(), { pageId: rowId, anchor: rangeAnchor(doc, "quick"), body: text });
    await t.service.createThread(userCtx({ workspaceId: world.workspaceId, userId: world.owner, clientMutationId: "m1" }), {
      pageId: rowId,
      anchor: rangeAnchor(doc, "brown"),
      body: { v: 1, spans: [{ type: "mention", userId: world.member }] },
    });
    await h.drainNotifyActivity();
    const owner = await rowsFor(world.owner);
    expect(owner.map((r) => r.payload)).toMatchObject([{ type: "comment", blockId: "a", anchorKind: "range" }]);
    expect((await rowsFor(world.member)).map((r) => r.type)).toContain("mention");
  });

  it("an imported comment sends nothing, even when its job was already enqueued", async () => {
    const rowId = await createRow();
    const t = createCommentsForTest(db, h);
    const { thread } = await t.service.createThread(memberCtx(), { pageId: rowId, body: text, silent: true });
    expect(h.enqueued.filter((j) => j.name === "notify-activity")).toHaveLength(0);
    const [act] = await db.orm.select().from(activity).where(eq(activity.targetId, thread.comments[0]?.id ?? ""));
    await handleNotifyActivity(h.deps, { v: 1, workspaceId: world.workspaceId, activityId: Uuid.parse(act?.id) });
    expect(await rowsFor(world.owner)).toEqual([]);
  });

  it("a watcher who cannot read a closed team's page is not notified", async () => {
    const teamId = await seedTeam(db, { workspaceId: world.workspaceId, name: "Closed", visibility: "private" });
    await seedTeamMember(db, { workspaceId: world.workspaceId, teamId, userId: world.owner });
    const pageId = await seedPage(db.orm, { workspaceId: world.workspaceId, teamId, createdBy: world.owner });
    await db.orm.insert(pageWatches).values({ workspaceId: world.workspaceId, userId: world.member, pageId, state: "watch" });
    const t = createCommentsForTest(db, h);
    await t.service.createThread(userCtx({ workspaceId: world.workspaceId, userId: world.owner, clientMutationId: "o1" }), { pageId, body: text });
    await h.drainNotifyActivity();
    expect(await rowsFor(world.member)).toEqual([]);
  });
});

describe("fanout notify-activity: row.update status changes", () => {
  it("status change notifies the watcher once with toOptionId and fromOptionId null; actor is not notified", async () => {
    const rowId = await createRow();
    await h.rows.patch(userCtx({ workspaceId: world.workspaceId, userId: world.member, clientMutationId: "p1" }), {
      rowId,
      props: { [world.statusId]: world.optDone },
    });
    await h.drainNotifyActivity();
    const owner = await rowsFor(world.owner);
    expect(owner).toHaveLength(1);
    expect(owner[0]?.type).toBe("status_change");
    expect(owner[0]?.payload).toMatchObject({
      type: "status_change",
      propertyId: world.statusId,
      fromOptionId: null,
      toOptionId: world.optDone,
    });
    expect(await rowsFor(world.member)).toEqual([]);
  });

  it("muted watcher gets no row", async () => {
    const rowId = await createRow();
    await db.orm.insert(pageWatches).values({
      workspaceId: world.workspaceId,
      userId: world.owner,
      pageId: rowId,
      state: "mute",
    });
    await h.rows.patch(userCtx({ workspaceId: world.workspaceId, userId: world.member, clientMutationId: "p2" }), {
      rowId,
      props: { [world.statusId]: world.optDone },
    });
    await h.drainNotifyActivity();
    expect(await rowsFor(world.owner)).toEqual([]);
  });

  it("non-status property change produces no rows", async () => {
    const rowId = await createRow();
    await h.rows.patch(userCtx({ workspaceId: world.workspaceId, userId: world.member, clientMutationId: "p3" }), {
      rowId,
      props: { [world.notesId]: [{ text: "a note" }] },
    });
    await h.drainNotifyActivity();
    expect(await rowsFor(world.owner)).toEqual([]);
  });

  it("activity whose event has no changed map -> no rows, one log line, no throw", async () => {
    const rowId = await createRow();
    await h.rows.patch(userCtx({ workspaceId: world.workspaceId, userId: world.member, clientMutationId: "p4" }), {
      rowId,
      props: { [world.statusId]: world.optDone },
    });
    const job = h.enqueued.find((j) => j.name === "notify-activity");
    if (job === undefined) throw new Error("no notify-activity job");
    const payload = job.payload as NotifyActivityV1;
    const [act] = await db.orm
      .select({ event: activity.event })
      .from(activity)
      .where(eq(activity.id, payload.activityId));
    const event = { ...(act?.event as Record<string, unknown>) };
    delete event.changed;
    await db.orm.update(activity).set({ event }).where(eq(activity.id, payload.activityId));

    await expect(handleNotifyActivity(h.deps, payload)).resolves.toBeUndefined();
    expect(h.logs).toHaveLength(1);
    expect(await rowsFor(world.owner)).toEqual([]);
  });
});

describe("fanout notify-activity: recipients", () => {
  it("a watcher who is no longer a workspace member gets no row at fan-out", async () => {
    const memberRow = await (async () => {
      const { row } = await h.rows.create(
        userCtx({ workspaceId: world.workspaceId, userId: world.member, clientMutationId: "m-create" }),
        {
          collectionId: world.collectionId,
          props: { [world.titleId]: [{ text: "Beta" }], [world.statusId]: world.optTodo },
        },
      );
      return PageId.parse(row.id);
    })();
    await removeMember(db, world.workspaceId, world.member);
    await h.rows.patch(world.ctx(world.owner), { rowId: memberRow, props: { [world.statusId]: world.optDone } });
    await h.drainNotifyActivity();
    expect(await rowsFor(world.member)).toEqual([]);
  });
});

describe("fanout notify-activity: page trash, restore and delete recount the recipient's badge", () => {
  it("pushes the new unread count to each recipient; a restore asks for a refetch", async () => {
    const rowId = await createRow();
    const t = createCommentsForTest(db, h);
    await t.service.createThread(userCtx({ workspaceId: world.workspaceId, userId: world.member, clientMutationId: "c-trash" }), {
      pageId: rowId,
      body: { v: 1, spans: [{ type: "text", text: "hi" }] },
    });
    await h.drainNotifyActivity();
    const pages = createPageService({ write: h.write, db, access: createWorkspaceAccess({ orm: db.orm }), pagesPort: createPagesPort(db), now: () => FIXED_NOW, newId, hooks: createPagesHooks({ reportError: () => undefined }), flushDocs: async () => undefined });
    const ctx = (clientMutationId: string) => userCtx({ workspaceId: world.workspaceId, userId: world.owner, clientMutationId });
    async function noticeAfter(run: () => Promise<unknown>) {
      h.published.length = 0;
      await run();
      await h.drainNotifyActivity();
      return h.published.filter((m) => m.kind === "notice");
    }

    const trashed = await noticeAfter(() => pages.trash(ctx("t1"), { pageId: rowId }));
    expect(trashed).toMatchObject([{ notice: "notification.removed", recipientUserId: world.owner, unreadCount: 0 }]);
    expect(trashed[0]).toHaveProperty("ids.length", 1);

    const restored = await noticeAfter(() => pages.restore(ctx("r1"), { pageId: rowId }));
    expect(restored).toMatchObject([{ recipientUserId: world.owner, ids: [], unreadCount: 1 }]);

    await noticeAfter(() => pages.trash(ctx("t2"), { pageId: rowId }));
    const deleted = await noticeAfter(() => pages.deleteForever(ctx("d1"), { pageId: rowId }));
    expect(deleted).toMatchObject([{ recipientUserId: world.owner, unreadCount: 0 }]);
  });
});
