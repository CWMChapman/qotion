import { describe, expect, it } from "vitest";
import templatesChanged from "../__fixtures__/stored-event/collection.templates_changed/v1.json" with { type: "json" };
import collectionUpdated from "../__fixtures__/stored-event/collection.updated/v1.json" with { type: "json" };
import propertyUpdated from "../__fixtures__/stored-event/property.updated/v1.json" with { type: "json" };
import rowMoved from "../__fixtures__/stored-event/row.moved/v1.json" with { type: "json" };
import rowCreated from "../__fixtures__/stored-event/row.created/v1.json" with { type: "json" };
import rowUpdated from "../__fixtures__/stored-event/row.updated/v1.json" with { type: "json" };
import viewDeleted from "../__fixtures__/stored-event/view.deleted/v1.json" with { type: "json" };
import viewLinked from "../__fixtures__/stored-event/view.updated.linked/v1.json" with { type: "json" };
import { WORKSPACE_WIDE_EVENTS, parseStoredEvent, type StoredEvent } from "../index.ts";
import { EX } from "./examples.ts";
import {
  STORED_CHANGED_MAX_BYTES,
  storedCollectionUpdated,
  storedPropertyCreated,
  storedPropertyDeleted,
  storedPropertyUpdated,
  storedRowCreated,
  storedRowMoved,
  storedRowUpdated,
  storedViewCreated,
  storedViewDeleted,
  storedViewUpdated,
} from "./stored.ts";

const id = (n: number) => `01950000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const TEAM = EX.teamId as never;
const COLLECTION = id(50) as never;
const ROW = id(31) as never;
const STATUS = id(61) as never;
const NOTES = id(62) as never;
const OPTION = id(72);

const M4_EVENTS = [
  "row.created",
  "row.updated",
  "row.moved",
  "property.created",
  "property.updated",
  "property.deleted",
  "view.created",
  "view.updated",
  "view.deleted",
  "collection.updated",
];

describe("stored database events", () => {
  it.each([
    ["row.created", rowCreated],
    ["row.updated", rowUpdated],
    ["row.moved", rowMoved],
    ["view.updated.linked", viewLinked],
    ["property.updated", propertyUpdated],
    ["view.deleted", viewDeleted],
    ["collection.updated", collectionUpdated],
    ["collection.templates_changed", templatesChanged],
  ])("%s fixture round-trips through parseStoredEvent", (_name, docs) => {
    for (const doc of docs) {
      const parsed = parseStoredEvent(doc);
      expect(parsed).toEqual(doc);
      expect(parseStoredEvent(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
    }
  });

  it("WORKSPACE_WIDE_EVENTS holds no database event", () => {
    for (const name of M4_EVENTS) expect(WORKSPACE_WIDE_EVENTS).not.toContain(name);
  });

  it("every constructor produces a parseable event", () => {
    const events: StoredEvent[] = [
      storedRowCreated(TEAM, { collectionId: COLLECTION, rowId: ROW, version: 1 }),
      storedRowUpdated(TEAM, { collectionId: COLLECTION, rowId: ROW, version: 2, changed: { [STATUS]: OPTION } }),
      storedRowMoved(TEAM, { collectionId: COLLECTION, rowId: ROW, version: 3, position: "a1" }),
      storedPropertyCreated(TEAM, { collectionId: COLLECTION, propertyId: STATUS, version: 1, collectionVersion: 2, valuesConverted: false }),
      storedPropertyUpdated(TEAM, { collectionId: COLLECTION, propertyId: STATUS, version: 2, collectionVersion: 3, valuesConverted: true }),
      storedPropertyDeleted(TEAM, { collectionId: COLLECTION, propertyId: STATUS, collectionVersion: 4 }),
      storedViewCreated(TEAM, { collectionId: COLLECTION, viewId: id(80) as never, hostPageId: null, version: 1 }),
      storedViewUpdated(TEAM, { collectionId: COLLECTION, viewId: id(80) as never, hostPageId: EX.pageId as never, version: 2 }),
      storedViewDeleted(TEAM, { collectionId: COLLECTION, viewId: id(80) as never, hostPageId: null }),
      storedCollectionUpdated(TEAM, { collectionId: COLLECTION, version: 2, description: "d" }),
    ];
    expect(events.map((e) => e.event)).toEqual(M4_EVENTS);
    for (const event of events) expect(parseStoredEvent(event)).toEqual(event);
  });

  describe("storedRowUpdated changed trim", () => {
    const bigText = Array.from({ length: 8 }, () => ({ text: "x".repeat(9_000) }));

    it("keeps a status change, drops a 70 KiB text value, and lists both in changedIds", () => {
      const event = storedRowUpdated(TEAM, { collectionId: COLLECTION, rowId: ROW, version: 3, changed: { [NOTES]: bigText, [STATUS]: OPTION } });
      if (event.event !== "row.updated") throw new Error("wrong event");
      expect(JSON.stringify(bigText).length).toBeGreaterThan(70 * 1024);
      expect(event.changed).toEqual({ [STATUS]: OPTION });
      expect([...event.changedIds].sort()).toEqual([NOTES, STATUS].sort());
      expect(parseStoredEvent(event)).toEqual(event);
    });

    it("keeps everything when it fits, including cleared (null) values", () => {
      const changed = { [NOTES]: [{ text: "short" }], [STATUS]: null };
      const event = storedRowUpdated(TEAM, { collectionId: COLLECTION, rowId: ROW, version: 3, changed });
      if (event.event !== "row.updated") throw new Error("wrong event");
      expect(event.changed).toEqual(changed);
      expect(event.changedIds).toHaveLength(2);
    });

    it("drops the largest text first and stops once it fits", () => {
      const medium = Array.from({ length: 3 }, () => ({ text: "y".repeat(9_000) })); // ~27 KB
      const huge = Array.from({ length: 5 }, () => ({ text: "z".repeat(9_000) })); // ~45 KB
      const event = storedRowUpdated(TEAM, { collectionId: COLLECTION, rowId: ROW, version: 3, changed: { [NOTES]: medium, [id(63)]: huge } });
      if (event.event !== "row.updated") throw new Error("wrong event");
      expect(Object.keys(event.changed ?? {})).toEqual([NOTES]);
      expect(JSON.stringify(event.changed).length).toBeLessThanOrEqual(STORED_CHANGED_MAX_BYTES);
    });

    it("omits `changed` when nothing fits", () => {
      const event = storedRowUpdated(TEAM, { collectionId: COLLECTION, rowId: ROW, version: 3, changed: { [NOTES]: [...bigText, ...bigText] } });
      expect("changed" in event).toBe(false);
      if (event.event === "row.updated") expect(event.changedIds).toEqual([NOTES]);
    });
  });
});
