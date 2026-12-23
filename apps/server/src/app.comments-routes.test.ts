import { HealAnchorsResponse, ThreadResponse, type PageId, type ThreadId, type UserId } from "@tn/core/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { paragraphs, rangeInput, saveDoc, xmlText } from "../test/harness/comment-anchors.ts";
import { startCommentsApp, type CommentsApp, type Person, type World } from "../test/harness/comments-app.ts";

// The comment routes, driven through the real composition root (the per-module tests mount each plugin
// alone); route-coverage looks for one `describe(<operationId>)` per route that calls inject().

let h: CommentsApp;
let w: World;
let page: PageId;
let secretPage: PageId;

beforeAll(async () => {
  h = await startCommentsApp();
  w = await h.seedWorld();
  page = await h.createPage(w.owner, w, w.openTeamId);
  secretPage = await h.createPage(w.owner, w, w.privateTeamId);
});

afterAll(async () => {
  await h.close();
});

/** Headers naming an account without a session: the request gets past routing and then fails to authenticate. */
const NO_SESSION = { "x-tn-account": "0", "x-tn-user": "01950000-0000-7000-8000-000000000001" };

const text = (value: string) => ({ v: 1, spans: [{ type: "text", text: value }] });
const mention = (userId: UserId) => ({ v: 1, spans: [{ type: "text", text: "cc " }, { type: "mention", userId }] });

async function startThread(who: Person, pageId: PageId = page): Promise<ThreadId> {
  const res = await h.as(who).post("/api/v1/comments/threads", { pageId, body: text("First") });
  expect(res.status).toBe(201);
  return ThreadResponse.parse(res.data).thread.id;
}

describe("every comment route", () => {
  it("answers 401 without a session", async () => {
    const res = await h.app.inject({ method: "GET", url: `/api/v1/comments?pageId=${page}`, headers: NO_SESSION });
    expect(res.statusCode).toBe(401);
    const write = await h.app.inject({
      method: "POST",
      url: "/api/v1/comments/threads",
      headers: { ...NO_SESSION, origin: h.origin, "content-type": "application/json" },
      payload: { pageId: page, body: text("Hi") },
    });
    expect(write.statusCode).toBe(401);
  });
});

describe("createCommentThread", () => {
  it("starts a thread, and refuses a body that does not parse", async () => {
    const withBlock = await h.createPage(w.owner, w, w.openTeamId);
    await saveDoc(h.db, withBlock, paragraphs(["block-1", "Body"]));
    const ok = await h.as(w.owner).post("/api/v1/comments/threads", { pageId: withBlock, blockId: "block-1", body: text("Hello") });
    expect(ok.status).toBe(201);
    expect(ThreadResponse.parse(ok.data).thread.blockId).toBe("block-1");
    const bad = await h.as(w.owner).post("/api/v1/comments/threads", { pageId: page, body: { v: 1, spans: [] } });
    expect(bad.status).toBe(400);
  });

  it("answers 404 to a member who cannot read the page", async () => {
    const res = await h.as(w.member).post("/api/v1/comments/threads", { pageId: secretPage, body: text("Hi") });
    expect(res.status).toBe(404);
  });
});

describe("listCommentThreads", () => {
  it("lists the threads of a readable page and hides a private page from a non-member", async () => {
    const threadId = await startThread(w.owner);
    const listed = await h.as(w.member).get(`/api/v1/comments?pageId=${page}`);
    expect(listed.status).toBe(200);
    expect((listed.data as { threads: { id: string }[] }).threads.map((t) => t.id)).toContain(threadId);
    const hidden = await h.as(w.member).get(`/api/v1/comments?pageId=${secretPage}`);
    expect(hidden.status).toBe(404);
  });
});

describe("createCommentReply", () => {
  it("adds a reply for a reader and answers 404 for an unknown thread", async () => {
    const threadId = await startThread(w.owner);
    const reply = await h.as(w.member).post(`/api/v1/comments/threads/${threadId}/replies`, { body: text("Reply") });
    expect(reply.status).toBe(201);
    const missing = await h.as(w.member).post("/api/v1/comments/threads/01950000-0000-7000-8000-00000000dead/replies", { body: text("x") });
    expect(missing.status).toBe(404);
  });
});

describe("resolveCommentThread", () => {
  it("resolves and reopens a thread", async () => {
    const threadId = await startThread(w.owner);
    const done = await h.as(w.member).post(`/api/v1/comments/threads/${threadId}/resolve`, { resolved: true });
    expect(done.status).toBe(200);
    expect(ThreadResponse.parse(done.data).thread.resolvedAt).not.toBeNull();
    const reopened = await h.as(w.member).post(`/api/v1/comments/threads/${threadId}/resolve`, { resolved: false });
    expect(ThreadResponse.parse(reopened.data).thread.resolvedAt).toBeNull();
  });
});

describe("updateComment", () => {
  it("lets the author edit and refuses another member", async () => {
    const thread = await h.as(w.owner).post("/api/v1/comments/threads", { pageId: page, body: text("Draft") });
    const commentId = ThreadResponse.parse(thread.data).thread.comments[0]?.id;
    const edited = await h.as(w.owner).patch(`/api/v1/comments/${commentId}`, { body: text("Final") });
    expect(edited.status).toBe(200);
    const refused = await h.as(w.member).patch(`/api/v1/comments/${commentId}`, { body: text("Hijack") });
    expect(refused.status).toBe(403);
  });
});

describe("deleteComment", () => {
  it("lets the author delete and refuses a plain member", async () => {
    const thread = await h.as(w.owner).post("/api/v1/comments/threads", { pageId: page, body: text("Oops") });
    const commentId = ThreadResponse.parse(thread.data).thread.comments[0]?.id;
    const refused = await h.as(w.member).del(`/api/v1/comments/${commentId}`);
    expect(refused.status).toBe(403);
    const removed = await h.as(w.owner).del(`/api/v1/comments/${commentId}`);
    expect(removed.status).toBe(204);
  });
});

describe("listMentionableUsers", () => {
  it("offers readers of the page and none for a page the caller cannot read", async () => {
    const found = await h.as(w.owner).get(`/api/v1/comments/mentionable?pageId=${page}&q=bob`);
    expect(found.status).toBe(200);
    expect((found.data as { users: { id: string }[] }).users.map((u) => u.id)).toContain(w.member.id);
    const hidden = await h.as(w.member).get(`/api/v1/comments/mentionable?pageId=${secretPage}&q=a`);
    expect(hidden.status).toBe(404);
  });

  it("keeps a mention of someone who cannot read the page out of the stored body", async () => {
    const res = await h.as(w.owner).post("/api/v1/comments/threads", { pageId: secretPage, body: mention(w.member.id) });
    expect(JSON.stringify(ThreadResponse.parse(res.data).thread.comments[0]?.body)).toContain("@unknown");
  });
});

describe("healCommentAnchors", () => {
  it("heals through the composed app, and only a private page's readers hear about it", async () => {
    const quote = "quick brown fox";
    const doc = paragraphs(["a", `the ${quote}`]);
    const hidden = await h.createPage(w.owner, w, w.privateTeamId);
    await saveDoc(h.db, hidden, doc);
    const owner = await h.openSocket(w.owner, w.workspaceId);
    const member = await h.openSocket(w.member, w.workspaceId);
    const attempt = { pageId: hidden, anchor: rangeInput(doc, "a", quote), body: text("x") };
    expect((await h.as(w.member).post("/api/v1/comments/threads", attempt)).status).toBe(404);
    const created = await h.as(w.owner).post("/api/v1/comments/threads", { pageId: hidden, anchor: rangeInput(doc, "a", quote), body: text("Range") });
    expect(created.status).toBe(201);
    const { thread } = ThreadResponse.parse(created.data);
    xmlText(doc, "a").delete(0, xmlText(doc, "a").length);
    xmlText(doc, "a").insert(0, `now the ${quote}`);
    await saveDoc(h.db, hidden, doc);
    const { start, end } = rangeInput(doc, "a", quote);
    const body = { pageId: hidden, heals: [{ threadId: thread.id, version: thread.version, start, end }] };

    expect((await h.as(w.member).post("/api/v1/comments/anchors/heal", body)).status).toBe(404);
    expect((await h.as(w.member).get(`/api/v1/comments?pageId=${hidden}`)).status).toBe(404);
    await h.runNotifyJobs();
    const healed = await h.as(w.owner).post("/api/v1/comments/anchors/heal", body);
    expect(healed.status).toBe(200);
    expect(HealAnchorsResponse.parse(healed.data).results).toMatchObject([{ status: "healed" }]);
    await owner.waitFor((m) => m["event"] === "comment.anchors_healed");
    expect(await h.runNotifyJobs()).toBe(0);

    // An open-team event sent afterwards arrives; nothing about the private page did before it.
    const open = await startThread(w.owner);
    await member.waitFor((m) => m["threadId"] === open);
    expect(member.messages.filter((m) => m["pageId"] === hidden)).toEqual([]);
    owner.close();
    member.close();
  });
});
