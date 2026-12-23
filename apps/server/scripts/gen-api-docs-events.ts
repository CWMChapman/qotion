import { isObj, jsonBlock, listOf, refName, textOf, typeLabel, type Obj } from "./gen-api-docs-schema.ts";

// Renders the `/ws` events section from events.v1.schema.json.

function eventDefsList(eventsSchema: unknown): Array<{ id: string; def: Obj }> {
  if (!isObj(eventsSchema) || !isObj(eventsSchema["$defs"])) return [];
  const defs = eventsSchema["$defs"];
  const groups = [defs["WsPageEvent"], defs["WsDbEvent"], defs["WsCommentEvent"], defs["WsNotice"]].filter(isObj);
  const out: Array<{ id: string; def: Obj }> = [];
  for (const group of groups) {
    for (const entry of listOf(group["oneOf"])) {
      const id = refName(entry);
      if (id !== undefined && isObj(defs[id])) out.push({ id, def: defs[id] });
    }
  }
  return out;
}

function eventHeadingName(id: string, def: Obj): string {
  const props = isObj(def["properties"]) ? def["properties"] : {};
  const ev = isObj(props["event"]) ? props["event"] : {};
  return typeof ev["const"] === "string" ? ev["const"] : id;
}

function singleEventSection(id: string, def: Obj): string[] {
  const name = eventHeadingName(id, def);
  const props = isObj(def["properties"]) ? def["properties"] : {};
  const required = new Set(listOf(def["required"]).filter((r): r is string => typeof r === "string"));
  const lines = [`### ${name}`, "", textOf(def["description"]), "", "| Field | Required | Type |", "| --- | --- | --- |"];
  for (const [field, schema] of Object.entries(props)) {
    lines.push(`| \`${field}\` | ${required.has(field) ? "yes" : "no"} | ${typeLabel(schema)} |`);
  }
  const examples = listOf(def["examples"]);
  if (examples.length > 0) lines.push("", "**Example:**", "", jsonBlock(examples[0]));
  return [...lines, ""];
}

export function eventsSection(eventsSchema: unknown): string[] {
  const entries = eventDefsList(eventsSchema);
  if (entries.length === 0) return [];
  const lines = ["## Events", "", "WebSocket `/ws` events (protocol v1).", ""];
  for (const { id, def } of entries) lines.push(...singleEventSection(id, def));
  return lines;
}
