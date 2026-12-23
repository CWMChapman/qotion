import { eventsV1JsonSchema } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";

const M4_EVENT_IDS = [
  ["WsRowCreated", "row.created"],
  ["WsRowUpdated", "row.updated"],
  ["WsPropertyCreated", "property.created"],
  ["WsPropertyUpdated", "property.updated"],
  ["WsPropertyDeleted", "property.deleted"],
  ["WsViewCreated", "view.created"],
  ["WsViewUpdated", "view.updated"],
  ["WsViewDeleted", "view.deleted"],
  ["WsCollectionUpdated", "collection.updated"],
] as const;

type JsonObj = Record<string, unknown>;

function isObj(v: unknown): v is JsonObj {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function refIds(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const prefix = "#/$defs/";
  return list
    .filter(isObj)
    .map((entry) => entry["$ref"])
    .filter((ref): ref is string => typeof ref === "string" && ref.startsWith(prefix))
    .map((ref) => ref.slice(prefix.length));
}

describe("events.v1.schema.json", () => {
  it("matches the committed JSON Schema snapshot", async () => {
    const schema = eventsV1JsonSchema();
    await expect(`${JSON.stringify(schema, null, 2)}\n`).toMatchFileSnapshot("../../events.v1.schema.json");
  });

  it("documents every event schema with description and examples, and includes all database events", () => {
    const schema = eventsV1JsonSchema();
    const defs = isObj(schema["$defs"]) ? schema["$defs"] : {};

    const eventIds = [
      ...refIds(isObj(defs["WsPageEvent"]) ? defs["WsPageEvent"]["oneOf"] : []),
      ...refIds(isObj(defs["WsDbEvent"]) ? defs["WsDbEvent"]["oneOf"] : []),
    ];
    expect(eventIds.length).toBeGreaterThanOrEqual(7 + M4_EVENT_IDS.length);

    for (const id of eventIds) {
      const def = defs[id];
      expect(isObj(def), `${id} is an object in $defs`).toBe(true);
      if (!isObj(def)) continue;
      expect(typeof def["description"] === "string" && def["description"].length > 0, `${id} has description`).toBe(true);
      expect(Array.isArray(def["examples"]) && def["examples"].length > 0, `${id} has examples`).toBe(true);
    }

    for (const [id, eventName] of M4_EVENT_IDS) {
      const def = defs[id];
      expect(isObj(def), `${id} present in $defs`).toBe(true);
      if (!isObj(def)) continue;
      const props = isObj(def["properties"]) ? def["properties"] : {};
      const eventProp = isObj(props["event"]) ? props["event"] : {};
      expect(eventProp["const"]).toBe(eventName);
    }
  });
});
