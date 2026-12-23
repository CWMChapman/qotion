import { ThreadResponse, type UserId } from "@tn/core/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startCommentsApp, uniq, type CommentsApp } from "../test/harness/comments-app.ts";

// Comments and notifications composition: a comment that mentions a member goes through the real routes, queue, fan-out and delivery
// jobs (memory mailer and push) and reaches only the people who can read the page.

let h: CommentsApp;

beforeAll(async () => {
  h = await startCommentsApp();
});

afterAll(async () => {
  await h.close();
});

const mentionBody = (userId: UserId) => ({
  v: 1,
  spans: [{ type: "text", text: "Please look, " }, { type: "mention", userId }],
});

describe("comment mention through the full composition", () => {
  it("sends one mail and one push to the mentioned reader, and never shows a private-team comment to a non-member", async () => {
    const w = await h.seedWorld();
    const openPage = await h.createPage(w.owner, w, w.openTeamId);
    const privatePage = await h.createPage(w.owner, w, w.privateTeamId);
    const subscribed = await h.as(w.member).post("/api/v1/notifications/push/subscriptions", {
      endpoint: `https://fcm.googleapis.com/fcm/send/${uniq()}`,
      keys: { p256dh: "B".repeat(87), auth: "a".repeat(22) },
    });
    expect(subscribed.status).toBe(201);
    const socket = await h.openSocket(w.member, w.workspaceId);

    const secret = await h.as(w.owner).post("/api/v1/comments/threads", { pageId: privatePage, body: mentionBody(w.member.id) });
    expect(secret.status).toBe(201);
    const open = await h.as(w.owner).post("/api/v1/comments/threads", { pageId: openPage, body: mentionBody(w.member.id) });
    expect(open.status).toBe(201);
    expect(ThreadResponse.parse(open.data).thread.comments[0]?.body?.spans).toContainEqual({ type: "mention", userId: w.member.id });
    // The member cannot read the private page, so the mention there was rewritten to plain text.
    expect(ThreadResponse.parse(secret.data).thread.comments[0]?.body?.spans).not.toContainEqual({ type: "mention", userId: w.member.id });

    await h.runNotifyJobs();

    expect(h.mailer.sent(w.member.email)).toHaveLength(1);
    expect(h.push.sent.filter((p) => p.userId === w.member.id)).toHaveLength(1);

    // Events reach the socket in order, so the probe page proves every earlier event was already delivered.
    const probe = await h.createPage(w.owner, w, w.openTeamId);
    await socket.waitFor((m) => m["pageId"] === probe);
    socket.close();
    expect(socket.messages.filter((m) => m["event"] === "comment.created").map((m) => m["pageId"])).toEqual([openPage]);
    expect(socket.messages.filter((m) => m["pageId"] === privatePage)).toEqual([]);
  });
});
