import { NotificationList, WatchResponse, type PageId, type UserId } from "@tn/core/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startCommentsApp, uniq, type CommentsApp, type World } from "../test/harness/comments-app.ts";

// The ten notification routes, driven through the real composition root; route-coverage looks for one
// `describe(<operationId>)` per route that calls inject().

let h: CommentsApp;
let w: World;
let page: PageId;

beforeAll(async () => {
  h = await startCommentsApp();
  w = await h.seedWorld();
  page = await h.createPage(w.owner, w, w.openTeamId);
});

afterAll(async () => {
  await h.close();
});

/** Headers naming an account without a session: the request gets past routing and then fails to authenticate. */
const NO_SESSION = { "x-tn-account": "0", "x-tn-user": "01950000-0000-7000-8000-000000000001" };
const mention = (userId: UserId) => ({ v: 1, spans: [{ type: "text", text: "cc " }, { type: "mention", userId }] });
const inbox = (query = "") => `/api/v1/notifications?workspaceId=${w.workspaceId}${query}`;
const endpoint = () => `https://fcm.googleapis.com/fcm/send/${uniq()}`;
const KEYS = { p256dh: "B".repeat(87), auth: "a".repeat(22) };

/** The owner mentions the member on the page; the fan-out jobs then put one row in the member's inbox. */
async function mentionMember(): Promise<void> {
  const res = await h.as(w.owner).post("/api/v1/comments/threads", { pageId: page, body: mention(w.member.id) });
  expect(res.status).toBe(201);
  await h.runNotifyJobs();
}

describe("every notification route", () => {
  it("answers 401 without a session", async () => {
    for (const url of [inbox(), `/api/v1/notifications/prefs?workspaceId=${w.workspaceId}`, "/api/v1/notifications/push/config"]) {
      const res = await h.app.inject({ method: "GET", url, headers: NO_SESSION });
      expect(res.statusCode, url).toBe(401);
    }
  });
});

describe("listNotifications", () => {
  it("lists the member's unread mention, and an empty inbox for the author", async () => {
    await mentionMember();
    const res = await h.as(w.member).get(inbox("&unreadOnly=true"));
    expect(res.status).toBe(200);
    const list = NotificationList.parse(res.data);
    expect(list.unreadCount).toBeGreaterThan(0);
    expect(list.items[0]?.type).toBe("mention");
    const own = NotificationList.parse((await h.as(w.owner).get(inbox())).data);
    expect(own.items).toEqual([]);
  });

  it("answers 404 to a non-member of the workspace", async () => {
    const outsider = await h.seedWorld();
    const res = await h.as(outsider.owner).get(inbox());
    expect(res.status).toBe(404);
  });
});

describe("getNotification", () => {
  it("returns one of the caller's notifications and 404 for someone else's", async () => {
    await mentionMember();
    const item = NotificationList.parse((await h.as(w.member).get(inbox())).data).items[0];
    const mine = await h.as(w.member).get(`/api/v1/notifications/${item?.id}?workspaceId=${w.workspaceId}`);
    expect(mine.status).toBe(200);
    const theirs = await h.as(w.owner).get(`/api/v1/notifications/${item?.id}?workspaceId=${w.workspaceId}`);
    expect(theirs.status).toBe(404);
  });
});

describe("markNotificationsRead", () => {
  it("marks everything read and refuses a body naming neither ids nor all", async () => {
    await mentionMember();
    const done = await h.as(w.member).post("/api/v1/notifications/read", { workspaceId: w.workspaceId, all: true });
    expect(done.status).toBe(200);
    expect(done.data).toEqual({ unreadCount: 0 });
    const bad = await h.as(w.member).post("/api/v1/notifications/read", { workspaceId: w.workspaceId });
    expect(bad.status).toBe(400);
  });
});

describe("getNotificationPrefs", () => {
  it("returns the defaults at version 0", async () => {
    const res = await h.as(w.member).get(`/api/v1/notifications/prefs?workspaceId=${w.workspaceId}`);
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ version: 0, prefs: { muted: false, push: "all", email: "mentions" } });
  });
});

describe("putNotificationPrefs", () => {
  it("saves, bumps the version and rejects a stale If-Match with 409", async () => {
    const prefs = { v: 1, muted: false, push: "mentions", email: "off", digest: true, zone: "Asia/Kolkata" };
    const saved = await h.as(w.owner).put("/api/v1/notifications/prefs", { workspaceId: w.workspaceId, prefs });
    expect(saved.status).toBe(200);
    expect(saved.data).toMatchObject({ version: 1, prefs: { digest: true, zone: "Asia/Kolkata" } });
    const stale = await h.as(w.owner).put("/api/v1/notifications/prefs", { workspaceId: w.workspaceId, prefs }, { "if-match": "0" });
    expect(stale.status).toBe(409);
  });
});

describe("getPageWatch", () => {
  it("reports the default state and 404 for an unknown page", async () => {
    const res = await h.as(w.member).get(`/api/v1/notifications/watches/${page}`);
    expect(res.status).toBe(200);
    expect(WatchResponse.parse(res.data).state).toBe("default");
    const missing = await h.as(w.member).get("/api/v1/notifications/watches/01950000-0000-7000-8000-00000000dead");
    expect(missing.status).toBe(404);
  });
});

describe("putPageWatch", () => {
  it("mutes a page for the caller", async () => {
    const muted = await h.as(w.member).put(`/api/v1/notifications/watches/${page}`, { state: "mute" });
    expect(muted.status).toBe(200);
    expect(WatchResponse.parse(muted.data)).toEqual({ state: "mute", watching: false });
    const again = await h.as(w.member).get(`/api/v1/notifications/watches/${page}`);
    expect(WatchResponse.parse(again.data).state).toBe("mute");
  });
});

describe("getPushConfig", () => {
  it("reports Web Push as enabled with the memory sender", async () => {
    const res = await h.as(w.member).get("/api/v1/notifications/push/config");
    expect(res.status).toBe(200);
    expect(res.data).toEqual({ enabled: true, vapidPublicKey: null });
  });
});

describe("subscribePush", () => {
  it("stores an allowlisted endpoint and refuses any other host", async () => {
    const ok = await h.as(w.member).post("/api/v1/notifications/push/subscriptions", { endpoint: endpoint(), keys: KEYS });
    expect(ok.status).toBe(201);
    const refused = await h.as(w.member).post("/api/v1/notifications/push/subscriptions", { endpoint: "https://evil.example/push/1", keys: KEYS });
    expect(refused.status).toBe(400);
  });
});

describe("unsubscribePush", () => {
  it("removes the caller's subscription and succeeds for an unknown endpoint", async () => {
    const url = endpoint();
    await h.as(w.member).post("/api/v1/notifications/push/subscriptions", { endpoint: url, keys: KEYS });
    const removed = await h.as(w.member).del("/api/v1/notifications/push/subscriptions", { endpoint: url });
    expect(removed.status).toBe(200);
    expect(removed.data).toEqual({ remaining: 0 });
    const unknown = await h.as(w.member).del("/api/v1/notifications/push/subscriptions", { endpoint: endpoint() });
    expect(unknown.status).toBe(200);
  });
});
