import { describe, expect, it } from "vitest";
import commentBodyV1 from "./__fixtures__/comment-body/v1.json" with { type: "json" };
import anchorsHealedEvents from "./__fixtures__/events/comment.anchors_healed/v1.json" with { type: "json" };
import commentCreatedEvents from "./__fixtures__/events/comment.created/v1.json" with { type: "json" };
import commentUpdatedEvents from "./__fixtures__/events/comment.updated/v1.json" with { type: "json" };
import noticeCreatedEvents from "./__fixtures__/events/notice.created/v1.json" with { type: "json" };
import noticeReadEvents from "./__fixtures__/events/notice.read/v1.json" with { type: "json" };
import rowDerivedEvents from "./__fixtures__/events/notice.row-derived/v1.json" with { type: "json" };
import noticeRemovedEvents from "./__fixtures__/events/notice.removed/v1.json" with { type: "json" };
import notificationPayloadV1 from "./__fixtures__/notification-payload/v1.json" with { type: "json" };
import personAssignedV1 from "./__fixtures__/notification-payload/v1-person-assigned.json" with { type: "json" };
import notificationPrefsV1 from "./__fixtures__/notification-prefs/v1.json" with { type: "json" };
import pushMessageV1 from "./__fixtures__/push-message/v1.json" with { type: "json" };
import storedAnchorsHealedFixture from "./__fixtures__/stored-event/comment-anchors-healed-v1.json" with { type: "json" };
import storedCommentCreatedFixture from "./__fixtures__/stored-event/comment-created-v1.json" with { type: "json" };
import storedCommentUpdatedFixture from "./__fixtures__/stored-event/comment-updated-v1.json" with { type: "json" };
import {
  CommentBody,
  DEFAULT_NOTIFICATION_PREFS,
  ERROR_STATUS,
  ErrorCode,
  MarkReadRequest,
  NotificationItem,
  PushSubscribeRequest,
  WORKSPACE_WIDE_EVENTS,
  eventsV1JsonSchema,
  isSameOriginPath,
  parseCommentBody,
  parseNotificationPayload,
  parseNotificationPrefs,
  parsePushMessage,
  parseServerMessage,
  parseStoredEvent,
  storedCommentAnchorsHealed,
  storedCommentCreated,
  storedCommentUpdated,
} from "./index.ts";

const USER = "01950000-0000-7000-8000-000000000001";
const PAGE = "01950000-0000-7000-8000-000000000030";
const TEAM = "01950000-0000-7000-8000-000000000020";
const THREAD = "01950000-0000-7000-8000-000000000a01";
const COMMENT = "01950000-0000-7000-8000-000000000a02";

const jsonCopy = (value: unknown): unknown => JSON.parse(JSON.stringify(value));
const text = (t: string, extra: object = {}) => ({ type: "text", text: t, ...extra });
const body = (...spans: unknown[]) => ({ v: 1, spans });

describe.each<[string, (raw: unknown) => unknown, unknown[]]>([
  ["comment-body", parseCommentBody, commentBodyV1],
  ["notification-payload", parseNotificationPayload, [...notificationPayloadV1, ...personAssignedV1]],
  ["notification-prefs", parseNotificationPrefs, notificationPrefsV1],
  ["push-message", parsePushMessage, pushMessageV1],
])("%s v1 fixtures", (_name, parse, docs) => {
  it("parse and survive a JSON round trip", () => {
    expect(docs.length).toBeGreaterThan(0);
    for (const doc of docs) {
      const parsed = parse(doc);
      expect(parse(jsonCopy(parsed))).toEqual(parsed);
    }
  });
});

describe("notification-payload fixtures", () => {
  it("cover every payload type", () => {
    const types = [...notificationPayloadV1, ...personAssignedV1].map((doc) => parseNotificationPayload(doc).type);
    expect(new Set(types)).toEqual(
      new Set([
        "mention",
        "comment",
        "status_change",
        "team_join_request",
        "team_join_approved",
        "team_added",
        "role_changed",
        "person_assigned",
        "invite_accepted",
        "invite_declined",
      ]),
    );
  });
});

describe("team notification payloads", () => {
  it("requires a role on role_changed", () => {
    const base = { v: 1, teamId: USER, actorId: USER, type: "role_changed" };
    expect(() => parseNotificationPayload(base)).toThrow();
    expect(parseNotificationPayload({ ...base, role: "member" })).toMatchObject({ role: "member" });
  });
});

describe("CommentBody", () => {
  it("accepts 20 mentions and 4,000 characters, rejects 21 mentions and 4,001 characters", () => {
    const mention = { type: "mention", userId: USER };
    expect(CommentBody.safeParse(body(...Array.from({ length: 20 }, () => mention))).success).toBe(true);
    expect(CommentBody.safeParse(body(...Array.from({ length: 21 }, () => mention))).success).toBe(false);
    expect(CommentBody.safeParse(body(text("a".repeat(4_000)))).success).toBe(true);
    expect(CommentBody.safeParse(body(text("a".repeat(4_001)))).success).toBe(false);
    expect(CommentBody.safeParse(body(text("a".repeat(2_000)), text("b".repeat(2_001)))).success).toBe(false);
  });

  it("needs 1 to 200 spans and a version", () => {
    expect(CommentBody.safeParse(body()).success).toBe(false);
    expect(CommentBody.safeParse(body(...Array.from({ length: 201 }, () => text("x")))).success).toBe(false);
    expect(CommentBody.safeParse({ spans: [text("x")] }).success).toBe(false);
  });

  it.each(["javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,x", " https://a.example", "ftp://a.example"])(
    "rejects href %j",
    (href) => {
      expect(CommentBody.safeParse(body(text("x", { href }))).success).toBe(false);
    },
  );

  it.each(["https://example.com/a", "http://example.com", "mailto:a@b.co"])("accepts href %j", (href) => {
    expect(CommentBody.safeParse(body(text("x", { href }))).success).toBe(true);
  });
});

describe("BlockAnchor in requests and events", () => {
  const thread = (blockId: string) => ({ ...commentCreatedEvents[0], blockId });
  it.each(["a b", '"><x', "", "a".repeat(65), "é"])("rejects blockId %j", (blockId) => {
    expect(parseServerMessage(thread(blockId))).toEqual({ type: "unknown" });
  });
  it.each(["block-1", "A_b-9", "a".repeat(64)])("accepts blockId %j", (blockId) => {
    expect(parseServerMessage(thread(blockId)).type).toBe("event");
  });
});

describe("NotificationPrefs", () => {
  it("rejects an unknown or over-long zone and accepts IANA zones and UTC", () => {
    expect(NotificationPrefsParse({ zone: "x" })).toBe(false);
    expect(NotificationPrefsParse({ zone: "Mars/Olympus" })).toBe(false);
    expect(NotificationPrefsParse({ zone: "A".repeat(65) })).toBe(false);
    expect(NotificationPrefsParse({ zone: "UTC" })).toBe(true);
    expect(NotificationPrefsParse({ zone: "Europe/Berlin" })).toBe(true);
    expect(NotificationPrefsParse({ zone: "Asia/Kolkata" })).toBe(true);
    expect(NotificationPrefsParse({ zone: "Asia/Calcutta" })).toBe(true);
    expect(NotificationPrefsParse({ zone: "+05:30" })).toBe(false);
  });

  it("fills defaults and exports DEFAULT_NOTIFICATION_PREFS", () => {
    expect(parseNotificationPrefs({ v: 1 })).toEqual(DEFAULT_NOTIFICATION_PREFS);
    expect(DEFAULT_NOTIFICATION_PREFS).toEqual({ v: 1, muted: false, push: "all", email: "mentions", digest: false, zone: "UTC" });
  });

  it("rejects a missing or unknown version and bad levels", () => {
    expect(() => parseNotificationPrefs({ muted: false })).toThrow();
    expect(() => parseNotificationPrefs({ v: 2 })).toThrow();
    expect(NotificationPrefsParse({ push: "sometimes" })).toBe(false);
  });
});

function NotificationPrefsParse(patch: object): boolean {
  try {
    parseNotificationPrefs({ v: 1, ...patch });
    return true;
  } catch {
    return false;
  }
}

describe("isSameOriginPath", () => {
  it.each([
    ["//evil.com", false],
    ["/\\evil.com", false],
    ["/\t/evil.com", false],
    ["/a\nb", false],
    ["https://evil.com", false],
    ["evil.com", false],
    ["", false],
    ["/a\\b", false],
    [`/${"a".repeat(2_048)}`, false],
    [`/${"a".repeat(2_047)}`, true],
    ["/n/abc?u=1", true],
    ["/", true],
    ["/u/0/w/acme/p/x?thread=1#block-2", true],
  ])("%j -> %s", (path, expected) => {
    expect(isSameOriginPath(path)).toBe(expected);
  });

  it("PushMessage rejects an off-origin url", () => {
    const [message] = pushMessageV1;
    expect(() => parsePushMessage({ ...message, url: "//evil.com" })).toThrow();
    expect(() => parsePushMessage({ ...message, title: "t".repeat(121) })).toThrow();
  });
});

describe("comments & notifications api contracts", () => {
  it("PUSH_ENDPOINT_NOT_ALLOWED is a known 400 code", () => {
    expect(ErrorCode.options).toContain("PUSH_ENDPOINT_NOT_ALLOWED");
    expect(ERROR_STATUS.PUSH_ENDPOINT_NOT_ALLOWED).toBe(400);
  });

  it("no request schema accepts a clientMutationId key (D2)", () => {
    expect(MarkReadRequest.safeParse({ workspaceId: "01950000-0000-7000-8000-000000000010", all: true, clientMutationId: "m" }).success).toBe(false);
  });

  it("MarkReadRequest needs ids or all", () => {
    const workspaceId = "01950000-0000-7000-8000-000000000010";
    expect(MarkReadRequest.safeParse({ workspaceId }).success).toBe(false);
    expect(MarkReadRequest.safeParse({ workspaceId, all: true }).success).toBe(true);
  });

  it("PushSubscribeRequest checks key lengths", () => {
    const keys = { p256dh: "B".repeat(87), auth: "a".repeat(22) };
    const endpoint = "https://fcm.googleapis.com/fcm/send/x";
    expect(PushSubscribeRequest.safeParse({ endpoint, keys }).success).toBe(true);
    expect(PushSubscribeRequest.safeParse({ endpoint, keys: { ...keys, auth: "a".repeat(21) } }).success).toBe(false);
    expect(PushSubscribeRequest.safeParse({ endpoint: "x".repeat(1_025), keys }).success).toBe(false);
  });

  it("NotificationItem.type tolerates `unknown`", () => {
    const item = NotificationItem.safeParse({
      id: "01950000-0000-7000-8000-000000000c01",
      type: "unknown",
      createdAt: "2026-12-09T11:00:00.000Z",
      readAt: null,
      workspaceSlug: "acme",
      actor: null,
      page: { id: PAGE, title: "Roadmap" },
      blockId: null,
      threadId: null,
      commentId: null,
      excerpt: null,
      statusChange: null,
    });
    expect(item.success).toBe(true);
  });
});

describe("comments & notifications events", () => {
  it.each([
    ["comment.created", commentCreatedEvents],
    ["comment.updated", commentUpdatedEvents],
    ["comment.anchors_healed", anchorsHealedEvents],
    ["notice.created", noticeCreatedEvents],
    ["notice.read", noticeReadEvents],
    ["notice.removed", noticeRemovedEvents],
    ["notice.row-derived", rowDerivedEvents],
  ])("%s fixtures parse as known server messages and round trip", (_name, docs) => {
    for (const doc of docs) {
      const parsed = parseServerMessage(doc);
      expect(parsed.type).not.toBe("unknown");
      expect(parseServerMessage(jsonCopy(parsed))).toEqual(parsed);
    }
  });

  it("an unknown event name with seq and prev is an unknown_event; a malformed known one is unknown", () => {
    expect(parseServerMessage({ ...commentCreatedEvents[0], event: "comment.teleported" })).toEqual({ type: "unknown_event", seq: 42, prev: 41 });
    expect(parseServerMessage({ ...commentCreatedEvents[0], event: "comment.teleported", seq: "42" })).toEqual({ type: "unknown" });
    expect(parseServerMessage({ ...anchorsHealedEvents[0], threadIds: [] })).toEqual({ type: "unknown" });
  });

  it("accepts a future anchorKind on comment.created and on the notification payload", () => {
    expect(parseServerMessage({ ...commentCreatedEvents[0], anchorKind: "future" })).toMatchObject({ type: "event", event: "comment.created", anchorKind: "future" });
    const payload = notificationPayloadV1.find((doc) => doc.type === "comment");
    expect(parseNotificationPayload({ ...payload, anchorKind: "future" })).toMatchObject({ type: "comment", anchorKind: "future" });
  });

  it("a notice with more than 100 ids is not a known message", () => {
    const ids = Array.from({ length: 101 }, (_v, i) => `01950000-0000-7000-8000-${String(i).padStart(12, "0")}`);
    expect(parseServerMessage({ ...noticeReadEvents[0], ids })).toEqual({ type: "unknown" });
  });

  it("the JSON Schema documents comment.* and notice with descriptions and examples", () => {
    const schema = JSON.stringify(eventsV1JsonSchema());
    for (const needle of ["comment.created", "comment.updated", "comment.anchors_healed", "notification.created", "notification.read", "notification.removed"]) {
      expect(schema).toContain(needle);
    }
    const defs = (eventsV1JsonSchema()["$defs"] ?? {}) as Record<string, { description?: string; examples?: unknown[] }>;
    for (const id of ["WsCommentCreated", "WsCommentUpdated", "WsCommentAnchorsHealed", "WsNoticeCreated", "WsNoticeRead", "WsNoticeRemoved", "WsRowDerived"]) {
      expect(defs[id]?.description, id).toEqual(expect.any(String));
      expect(defs[id]?.examples?.length, id).toBeGreaterThan(0);
    }
  });
});

describe("comments & notifications stored events", () => {
  it.each([
    ["comment.created", [storedCommentCreatedFixture]],
    ["comment.updated", [storedCommentUpdatedFixture]],
    ["comment.anchors_healed", [storedAnchorsHealedFixture]],
  ])("%s fixtures parse", (event, files) => {
    for (const docs of files) {
      for (const doc of docs) expect(parseStoredEvent(doc)).toMatchObject({ v: 1, event });
    }
  });

  it("round-trips the typed constructors", () => {
    const created = storedCommentCreated({ teamId: TEAM as never, pageId: PAGE as never, threadId: THREAD as never, commentId: COMMENT as never, blockId: "block-1" });
    const updated = storedCommentUpdated({ teamId: TEAM as never, pageId: PAGE as never, threadId: THREAD as never, commentId: null, change: "resolved" });
    expect(created).toMatchObject({ v: 1, event: "comment.created", teamId: TEAM });
    expect(parseStoredEvent(jsonCopy(created))).toEqual(created);
    expect(parseStoredEvent(jsonCopy(updated))).toEqual(updated);
  });

  it("builds comment.anchors_healed for its team, never workspace-wide", () => {
    const healed = storedCommentAnchorsHealed({ teamId: TEAM as never, pageId: PAGE as never, threadIds: [THREAD as never] });
    expect(parseStoredEvent(jsonCopy(healed))).toEqual(healed);
    expect(() => parseStoredEvent({ ...healed, teamId: null })).toThrow();
  });

  it("a raw comment.created without v throws", () => {
    const raw: Record<string, unknown> = { ...storedCommentCreatedFixture[0] };
    delete raw["v"];
    expect(() => parseStoredEvent(raw)).toThrow();
  });

  it("a stored comment event needs a team", () => {
    expect(() => parseStoredEvent({ ...storedCommentCreatedFixture[0], teamId: null })).toThrow();
  });

  it("comment events are not workspace-wide", () => {
    expect(WORKSPACE_WIDE_EVENTS.filter((name) => name.startsWith("comment."))).toEqual([]);
  });

  it("stored comment events carry ids only", () => {
    const keys = Object.keys(storedCommentCreatedFixture[0] ?? {});
    expect(keys.sort()).toEqual(["blockId", "commentId", "event", "pageId", "teamId", "threadId", "v"]);
    expect(USER).toBeDefined();
  });
});
