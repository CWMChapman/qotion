import { describe, expect, it } from "vitest";
import { z } from "zod";
import wsFixtures from "../__fixtures__/ws-server-message/v1.json" with { type: "json" };
import storedFixtures from "../__fixtures__/stored-event/v1.json" with { type: "json" };
import {
  CollabAwarenessUser,
  CollabConnectQuery,
  CollabStatelessMessage,
  CreateFileInput,
  CreatePageInput,
  DeriveBlocksPayload,
  DocBlock,
  FileGcPayload,
  FileThumbnailPayload,
  MovePageInput,
  PROTOCOL,
  PatchPageInput,
  PurgeTrashPayload,
  StoredEvent,
  WORKSPACE_WIDE_EVENTS,
  WsClientMessage,
  WsConnectQuery,
  WsServerMessage,
  eventsV1JsonSchema,
  parseCollabStateless,
  parseServerMessage,
  parseStoredEvent,
  storedPageCreated,
  storedPageMoved,
} from "../index.ts";
import * as files from "../api/v1/files.ts";
import * as pages from "../api/v1/pages.ts";
import * as search from "../api/v1/search.ts";
import * as trash from "../api/v1/trash.ts";
import { EX } from "./examples.ts";
import * as events from "./v1.ts";
import * as stored from "./stored.ts";

const MESSAGE_IDS = [
  "WsHello", "WsPing", "WsCaughtUp", "WsReset", "WsUpgradeRequired", "WsPong", "WsError",
  "WsPageCreated", "WsPageUpdated", "WsPageMoved", "WsPageLeft", "WsPageTrashed", "WsPageRestored", "WsPageDeleted",
] as const;

function collectSchemas(...modules: Array<Record<string, unknown>>): Array<[string, z.ZodType]> {
  const out: Array<[string, z.ZodType]> = [];
  for (const mod of modules) for (const [name, value] of Object.entries(mod)) if (value instanceof z.ZodType) out.push([name, value]);
  return out;
}

const DOCUMENTED = collectSchemas(events, stored, pages, trash, search, files, { CollabConnectQuery, CollabAwarenessUser, CollabStatelessMessage, DocBlock,
  DeriveBlocksPayload, PurgeTrashPayload, FileThumbnailPayload, FileGcPayload });

describe("/ws, stored, collab, doc and job schemas are documented", () => {
  it.each(DOCUMENTED)("%s has an id, a description and at least one example that parses", (_name, schema) => {
    const meta = z.globalRegistry.get(schema);
    expect(meta?.id).toEqual(expect.any(String));
    expect(meta?.description).toEqual(expect.any(String));
    const examples = meta?.examples as unknown[] | undefined;
    expect(examples?.length).toBeGreaterThanOrEqual(1);
    for (const example of examples ?? []) expect(schema.safeParse(example).success).toBe(true);
  });
});

describe("parseServerMessage", () => {
  it.each([
    ["unknown type", { type: "from-the-future", x: 1 }],
    ["missing type", { seq: 1 }],
    ["not an object", "pong"],
    ["null", null],
    ["bad field on a known event", { ...wsFixtures[0], seq: -1 }],
  ])("%s -> unknown", (_name, raw) => {
    expect(parseServerMessage(raw)).toEqual({ type: "unknown" });
  });

  it("an unknown event in a well-formed envelope keeps its seq and prev", () => {
    expect(parseServerMessage({ ...wsFixtures[0], event: "page.teleported", seq: 9, prev: 8 })).toEqual({ type: "unknown_event", seq: 9, prev: 8 });
  });

  it("keeps every fixture as its own message", () => {
    for (const raw of wsFixtures) expect(parseServerMessage(raw)).toMatchObject({ type: raw.type });
  });

  it("covers every page event name in the fixtures", () => {
    const names = new Set(wsFixtures.flatMap((m) => ("event" in m ? [m.event] : [])));
    expect(names).toEqual(new Set(["page.created", "page.updated", "page.moved", "page.left", "page.trashed", "page.restored", "page.deleted"]));
  });
});

describe("client messages and connect queries", () => {
  it("accepts hello and ping, rejects unknown types", () => {
    expect(WsClientMessage.safeParse({ type: "hello", protocol: PROTOCOL, workspaceId: EX.workspaceId, since: null, epoch: null }).success).toBe(true);
    expect(WsClientMessage.safeParse({ type: "ping" }).success).toBe(true);
    expect(WsClientMessage.safeParse({ type: "subscribe" }).success).toBe(false);
  });

  it.each([
    ["account out of range", { account: "5", user: EX.userId }],
    ["account not a number", { account: "x", user: EX.userId }],
    ["user not a uuid", { account: "0", user: "nope" }],
  ])("WsConnectQuery rejects %s", (_name, query) => {
    expect(WsConnectQuery.safeParse(query).success).toBe(false);
  });

  it("parses query-string numbers", () => {
    expect(WsConnectQuery.parse({ account: "2", user: EX.userId }).account).toBe(2);
    expect(CollabConnectQuery.parse({ account: "0", user: EX.userId, editorSchemaVersion: "1" }).editorSchemaVersion).toBe(1);
    expect(CollabConnectQuery.safeParse({ account: "0", user: EX.userId }).success).toBe(false);
  });
});

describe("eventsV1JsonSchema", () => {
  it("contains every message id", () => {
    const json = JSON.stringify(eventsV1JsonSchema());
    for (const id of MESSAGE_IDS) expect(json, id).toContain(`"${id}"`);
  });
});

describe("parseStoredEvent", () => {
  it("rejects a missing or unknown version and an unknown event", () => {
    expect(() => parseStoredEvent({ ...storedFixtures[0], v: undefined })).toThrow();
    expect(() => parseStoredEvent({ ...storedFixtures[0], v: 2 })).toThrow();
    expect(() => parseStoredEvent({ ...storedFixtures[0], event: "page.left" })).toThrow();
    expect(() => parseStoredEvent(null)).toThrow();
  });

  it("accepts a redacted page.created (title removed)", () => {
    const redacted = storedFixtures.find((e) => e.event === "page.created" && !("title" in e));
    expect(redacted).toBeDefined();
    expect(StoredEvent.safeParse(redacted).success).toBe(true);
  });

  it("typed constructors produce parseable events", () => {
    const created = storedPageCreated(EX.teamId as never, { pageId: EX.pageId as never, parentType: "team", parentPageId: null, title: "T", position: "a0", version: 1 });
    expect(parseStoredEvent(created)).toEqual(created);
    const moved = storedPageMoved(EX.teamId as never, { pageId: EX.pageId as never, fromTeamId: EX.fromTeamId as never, parentType: "team", parentPageId: null, position: "a1", version: 2, movedIds: [] });
    expect(parseStoredEvent(moved)).toEqual(moved);
  });

  it("no workspace-wide page events", () => {
    expect(WORKSPACE_WIDE_EVENTS).toEqual([]);
  });
});

describe("collab stateless", () => {
  it.each([
    ["unknown type", { type: "teleport" }],
    ["unknown reason", { type: "read-only", reason: "mood" }],
    ["invalid JSON string", "{nope"],
    ["number", 3],
  ])("%s -> unknown", (_name, raw) => {
    expect(parseCollabStateless(raw)).toEqual({ type: "unknown" });
  });

  it("accepts a JSON string and an object", () => {
    expect(parseCollabStateless('{"type":"writable"}')).toEqual({ type: "writable" });
    expect(parseCollabStateless({ type: "read-only", reason: "trashed" })).toEqual({ type: "read-only", reason: "trashed" });
  });

  it("awareness colour must be a hex colour", () => {
    expect(CollabAwarenessUser.safeParse({ id: EX.userId, name: "A", color: "red" }).success).toBe(false);
  });
});

describe("REST input schemas never accept clientMutationId (it is a header)", () => {
  it.each<[string, z.ZodType, unknown]>([
    ["CreatePageInput", CreatePageInput, { teamId: EX.teamId, parentPageId: null, afterId: null }],
    ["PatchPageInput", PatchPageInput, { title: "x" }],
    ["MovePageInput", MovePageInput, { teamId: EX.teamId, parentPageId: null, afterId: null }],
    ["CreateFileInput", CreateFileInput, { pageId: EX.pageId, name: "a", mime: "image/png", size: 1 }],
  ])("%s", (_name, schema, valid) => {
    expect(schema.safeParse(valid).success).toBe(true);
    expect(schema.safeParse({ ...(valid as object), clientMutationId: "m-1" }).success).toBe(false);
  });

  it("server messages parse through the union too", () => {
    expect(WsServerMessage.safeParse({ type: "pong" }).success).toBe(true);
  });
});
