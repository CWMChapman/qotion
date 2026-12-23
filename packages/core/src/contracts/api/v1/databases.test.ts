import { describe, expect, it } from "vitest";
import { z } from "zod";
import wireProperty from "../../__fixtures__/events/property.updated/v1.json" with { type: "json" };
import wireRowCreated from "../../__fixtures__/events/row.created/v1.json" with { type: "json" };
import wsRowMoved from "../../__fixtures__/ws-server-message/row-moved-v1.json" with { type: "json" };
import wireRowUpdated from "../../__fixtures__/events/row.updated/v1.json" with { type: "json" };
import wireViewLinked from "../../__fixtures__/events/view.updated.linked/v1.json" with { type: "json" };
import wireViewOwn from "../../__fixtures__/events/view.updated.own/v1.json" with { type: "json" };
import { EX } from "../../events/examples.ts";
import * as wire from "../../events/v1.ts";
import * as storedEvents from "../../events/stored.ts";
import * as errors from "../../errors.ts";
import * as deriveEmbeds from "../../jobs/derive-embeds.ts";
import * as deriveRowSearch from "../../jobs/derive-row-search.ts";
import * as sweep from "../../jobs/sweep-orphan-inline.ts";
import {
  CreateCollectionBody,
  CreatePropertyBody,
  CreateRowBody,
  CreateViewBody,
  DB_EVENT_FIELDS,
  DeletePropertyBody,
  DeleteViewBody,
  IfMatchHeader,
  IfMatchOptionalHeader,
  ListCollectionsQuery,
  MoveBlocksBody,
  MoveViewBody,
  MovePropertyBody,
  PatchCollectionBody,
  PatchRowBody,
  PutPropertyBody,
  PutViewBody,
  RowsQuery,
  parseServerMessage,
} from "../../index.ts";
import * as collections from "./collections.ts";
import * as properties from "./properties.ts";
import * as rows from "./rows.ts";
import * as views from "./views.ts";

const id = (n: number) => `01950000-0000-7000-8000-${String(n).padStart(12, "0")}`;

function collectSchemas(...modules: Array<Record<string, unknown>>): Array<[string, z.ZodType]> {
  const out: Array<[string, z.ZodType]> = [];
  for (const mod of modules) for (const [name, value] of Object.entries(mod)) if (value instanceof z.ZodType) out.push([name, value]);
  return out;
}

const DB_SCHEMAS = collectSchemas(collections, properties, rows, views, errors, wire, storedEvents, deriveEmbeds, deriveRowSearch, sweep).filter(
  ([name]) => !/^(Ws(Hello|Ping|CaughtUp|Reset|UpgradeRequired|Pong|Error|Page|Client|Server|Connect)|StoredPage|PageEvent|WsConnectQuery|StoredEvent|ErrorCode|ApiError)/.test(name),
);

describe("database contract schemas are documented", () => {
  it("covers the new schemas", () => {
    expect(DB_SCHEMAS.length).toBeGreaterThan(50);
  });

  it.each(DB_SCHEMAS)("%s has an id, a description and examples that parse", (_name, schema) => {
    const meta = z.globalRegistry.get(schema);
    expect(meta?.id).toEqual(expect.any(String));
    expect(meta?.description).toEqual(expect.any(String));
    const examples = meta?.examples as unknown[] | undefined;
    expect(examples?.length).toBeGreaterThanOrEqual(1);
    for (const example of examples ?? []) expect(schema.safeParse(example).success, JSON.stringify(example)).toBe(true);
  });
});

const NAME_101 = "n".repeat(101);
const ids = (count: number) => Array.from({ length: count }, (_, i) => id(1000 + i));

describe("refinements and limits", () => {
  it("an inline database needs a page parent", () => {
    expect(CreateCollectionBody.safeParse({ parent: { type: "team", teamId: EX.teamId }, inline: true }).success).toBe(false);
    expect(CreateCollectionBody.safeParse({ parent: { type: "team", teamId: EX.teamId }, inline: false }).success).toBe(true);
    expect(CreateCollectionBody.safeParse({ parent: { type: "page", pageId: EX.pageId }, inline: true }).success).toBe(true);
  });

  it("a row patch needs at least one property", () => {
    expect(PatchRowBody.safeParse({ props: {} }).success).toBe(false);
    expect(PatchRowBody.safeParse({ props: { [id(61)]: null } }).success).toBe(true);
  });

  it.each([
    ["limit 1001", { limit: "1001" }],
    ["limit 0", { limit: "0" }],
    ["101 ids", { ids: ids(101) }],
    ["101 ids as a comma list", { ids: ids(101).join(",") }],
    ["a malformed id", { ids: "nope" }],
  ])("RowsQuery rejects %s", (_name, query) => {
    expect(RowsQuery.safeParse(query).success).toBe(false);
  });

  it("RowsQuery defaults and accepts the documented bounds", () => {
    expect(RowsQuery.parse({}).limit).toBe(500);
    expect(RowsQuery.parse({ limit: "1000", ids: ids(100) }).ids).toHaveLength(100);
    expect(RowsQuery.parse({ ids: `${id(1)},${id(2)}` }).ids).toEqual([id(1), id(2)]);
  });

  it("ListCollectionsQuery bounds q and limit", () => {
    expect(ListCollectionsQuery.parse({}).limit).toBe(20);
    expect(ListCollectionsQuery.safeParse({ limit: "51" }).success).toBe(false);
    expect(ListCollectionsQuery.safeParse({ q: "x".repeat(201) }).success).toBe(false);
  });

  it("property and view names are 1..100 characters", () => {
    expect(CreatePropertyBody.safeParse({ name: NAME_101, type: "text" }).success).toBe(false);
    expect(CreatePropertyBody.safeParse({ name: "", type: "text" }).success).toBe(false);
    expect(CreatePropertyBody.safeParse({ name: "n".repeat(100), type: "text" }).success).toBe(true);
    expect(CreateViewBody.safeParse({ name: NAME_101, type: "table" }).success).toBe(false);
  });

  it("the description is at most 2,000 characters", () => {
    expect(PatchCollectionBody.safeParse({ description: "d".repeat(2001) }).success).toBe(false);
    expect(PatchCollectionBody.safeParse({ description: "d".repeat(2000) }).success).toBe(true);
  });

  it("If-Match is decimal digits parsed to an integer", () => {
    expect(IfMatchHeader.parse("12")).toBe(12);
    expect(IfMatchOptionalHeader.parse(undefined)).toBeUndefined();
    for (const bad of ["", "-1", "1.5", "abc", "W/\"1\"", "1 "]) expect(IfMatchHeader.safeParse(bad).success, bad).toBe(false);
  });
});

describe("DELETE bodies are the strict empty object", () => {
  it.each([
    ["DeletePropertyBody", DeletePropertyBody],
    ["DeleteViewBody", DeleteViewBody],
  ])("%s", (_name, schema) => {
    expect(schema.safeParse({}).success).toBe(true);
    expect(schema.safeParse({ clientMutationId: "x" }).success).toBe(false);
  });
});

describe("no body schema accepts clientMutationId (it is a header)", () => {
  const ROW_PATCH = { props: { [id(61)]: null } };
  it.each<[string, z.ZodType, unknown]>([
    ["CreateCollectionBody", CreateCollectionBody, { parent: { type: "page", pageId: EX.pageId }, inline: true }],
    ["PatchCollectionBody", PatchCollectionBody, { description: "x" }],
    ["CreatePropertyBody", CreatePropertyBody, { name: "P", type: "text" }],
    ["PutPropertyBody", PutPropertyBody, { name: "P", type: "text", config: {} }],
    ["CreateViewBody", CreateViewBody, { name: "V", type: "table" }],
    ["PutViewBody", PutViewBody, { config: views.VIEW_CONFIG_EXAMPLE }],
    ["MoveViewBody", MoveViewBody, { afterViewId: null }],
    ["MovePropertyBody", MovePropertyBody, { afterPropertyId: null }],
    ["CreateRowBody", CreateRowBody, {}],
    ["PatchRowBody", PatchRowBody, ROW_PATCH],
    ["MoveBlocksBody", MoveBlocksBody, { blockIds: ["block-1"], targetPageId: EX.pageId }],
  ])("%s", (_name, schema, valid) => {
    expect(schema.safeParse(valid).success).toBe(true);
    expect(schema.safeParse({ ...(valid as object), clientMutationId: "m-1" }).success).toBe(false);
  });
});

describe("database events", () => {
  const NAMES = Object.keys(DB_EVENT_FIELDS);

  it.each(NAMES)("%s has no teamId or payload field of its own (teamId is the envelope field)", (name) => {
    const fields = DB_EVENT_FIELDS[name as keyof typeof DB_EVENT_FIELDS];
    expect(Object.keys(fields)).not.toContain("teamId");
    expect(Object.keys(fields)).not.toContain("payload");
  });

  it("a linked view event has no view field, on the wire and stored", () => {
    for (const doc of wireViewLinked) {
      expect("view" in doc).toBe(false);
      expect(wire.WsViewUpdated.safeParse(doc).success).toBe(true);
      expect(wire.WsViewUpdated.safeParse({ ...doc, view: wireViewOwn[0]?.view }).success).toBe(false);
    }
    const linked = { v: 1, event: "view.updated", teamId: EX.teamId, collectionId: id(50), viewId: id(80), hostPageId: EX.pageId, version: 2 };
    expect(storedEvents.StoredViewUpdated.safeParse(linked).success).toBe(true);
    expect(storedEvents.StoredViewUpdated.safeParse({ ...linked, view: wireViewOwn[0]?.view }).success).toBe(false);
  });

  it("the stored constructors never put a view on a linked view event", () => {
    const own = wireViewOwn[0]?.view as never;
    const event = storedEvents.storedViewUpdated(EX.teamId as never, { collectionId: id(50) as never, viewId: id(80) as never, hostPageId: EX.pageId as never, version: 2, view: own });
    expect("view" in event).toBe(false);
  });

  it("a stored constructor drops an optional object over 4 KiB", () => {
    const row = { ...(wireRowCreated[0]?.row as Record<string, unknown>), title: "t".repeat(5_000) } as never;
    const event = storedEvents.storedRowCreated(EX.teamId as never, { collectionId: id(50) as never, rowId: id(31) as never, version: 1, row });
    expect("row" in event).toBe(false);
  });
});

describe("database wire fixtures", () => {
  it.each([
    ["row.created", wireRowCreated],
    ["row.updated", wireRowUpdated],
    ["view.updated.own", wireViewOwn],
    ["view.updated.linked", wireViewLinked],
    ["property.updated", wireProperty],
  ])("%s parses as a known server message and survives a JSON round trip", (_name, docs) => {
    for (const doc of docs) {
      const parsed = parseServerMessage(doc);
      expect(parsed.type).toBe("event");
      expect(parseServerMessage(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
    }
  });

  it("an unknown database event from a newer server reads as unknown_event with its seq and prev", () => {
    const { seq, prev } = wireRowCreated[0]!;
    expect(parseServerMessage({ ...wireRowCreated[0], event: "row.teleported" })).toEqual({ type: "unknown_event", seq, prev });
  });

  // A client whose event-name set lacks `row.moved` sees it as a name it does not know.
  it("a row.moved envelope reads as unknown_event to a reader that does not know the name", () => {
    expect(parseServerMessage({ ...wsRowMoved[0], event: "row.moved.not_in_old_set" })).toEqual({ type: "unknown_event", seq: 44, prev: 43 });
  });

  it("row.updated carries the new position when the write also moved the row", () => {
    expect(parseServerMessage({ ...wireRowUpdated[0], position: "a1" })).toMatchObject({ type: "event", event: "row.updated", position: "a1" });
  });
});

describe("list and board request bodies", () => {
  const move = { afterRowId: id(31), beforeRowId: null };

  it.each([
    ["move alone", { move }, true],
    ["props alone", { props: { [id(61)]: null } }, true],
    ["props and move", { props: { [id(61)]: null }, move }, true],
    ["nothing", {}, false],
    ["empty props", { props: {} }, false],
    ["a move without both anchors", { move: { afterRowId: null } }, false],
  ])("PatchRowBody %s -> %s", (_name, body, ok) => {
    expect(PatchRowBody.safeParse(body).success).toBe(ok);
  });

  it.each([
    [{ description: "d" }, true],
    [{ descriptionHidden: true }, true],
    [{}, false],
    [{ title: "x" }, false],
  ])("PatchCollectionBody %j -> %s", (body, ok) => {
    expect(PatchCollectionBody.safeParse(body).success).toBe(ok);
  });
});
