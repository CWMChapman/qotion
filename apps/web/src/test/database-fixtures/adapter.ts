// Fixture adapter: re-keys the generated event-planner.json (names as keys) into the
// contract shapes (ids, option ids, RichText, tolerant parsers). Runs once at module load.
import {
  CollectionId,
  PageId,
  PropertyId,
  type PropertyType,
  RowId,
  isComputedPropertyType,
  parsePropertyDef,
  parsePropertyValue,
  parseFilesValue, parsePersonValue,
  parseViewConfig,
  type PropertyDef,
  type PropertyDefParsed,
  type PropertyValue,
  type ViewConfigParsed,
} from "@tn/core/contracts";
import { formulaFromDisplay, richTextFromPlain } from "@tn/core/domain";
import fixtureJson from "./event-planner.json";
import { stableUuid } from "./ids.ts";
import { type Lookup, type Raw, type RawOption, type RawProperty, buildLookup, list, optStr, readProperty, rec, str } from "./raw.ts";

export { stableUuid } from "./ids.ts";

export const FIXTURE_ZONE = "Asia/Kolkata";
export const DATABASE_PAGE_ID = PageId.parse("5a1c0de0-0000-4000-8000-000000000001");

export interface DbRow {
  id: RowId;
  createdTime: string;
  props: Record<PropertyId, PropertyValue | null>;
}

export interface FixtureDatabase {
  collection: { id: CollectionId; pageId: PageId; title: string; description: string; teamName: string };
  properties: PropertyDefParsed[];
  views: ViewConfigParsed[];
  rows: DbRow[];
}

// Why: the fixture writes 4 datetimes with a space ("2026-12-19 18:00:00Z"); contracts Instant is strict ISO.
// Also covers createdTime, which the fixture writes without milliseconds ("…:14Z"); writers store the canonical .sss form.
const SPACE_DATETIME = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.\d{3})?Z$/;
export function toInstant(s: string): string {
  const m = SPACE_DATETIME.exec(s);
  return m ? `${m[1]}T${m[2]}.000Z` : s;
}

// ---- properties ------------------------------------------------------------------------------------------------

function optionJson(propName: string, o: RawOption, lookup: Lookup): Raw {
  return { id: lookup.optId(propName, o.name), name: o.name, color: o.color };
}

function propertyConfig(p: RawProperty, lookup: Lookup, idOf: (name: string) => PropertyId | undefined): Raw {
  switch (p.type) {
    case "number":
      return { format: "number" };
    case "select":
      return { options: p.options.map((o) => optionJson(p.name, o, lookup)) };
    case "status": {
      const groups = p.groups.map((g) => ({
        id: g.id,
        name: g.name,
        optionIds: g.options.map((o) => lookup.optId(p.name, o.name)),
      }));
      const config: Raw = {
        options: p.groups.flatMap((g) => g.options).map((o) => optionJson(p.name, o, lookup)),
        groups,
      };
      if (p.defaultOption !== undefined) config["defaultOptionId"] = lookup.optId(p.name, p.defaultOption);
      return config;
    }
    case "formula":
      return { formulaVersion: 1, expression: formulaFromDisplay(p.formula ?? "", idOf) };
    default:
      return {};
  }
}

function readDef(raw: unknown): PropertyDef {
  const def = parsePropertyDef(raw);
  if (def.type === "unknown") throw new Error(`fixture: property "${def.name}" is not a valid definition`);
  return def;
}

function convertProperties(props: RawProperty[], lookup: Lookup): PropertyDef[] {
  const idByName = new Map(props.map((p) => [p.name, PropertyId.parse(lookup.propId(p.name))]));
  return props.map((p) =>
    readDef({ v: 1, id: lookup.propId(p.name), name: p.name, type: p.type, config: propertyConfig(p, lookup, (n) => idByName.get(n)) }),
  );
}

// ---- values ----------------------------------------------------------------------------------------------------

function dateJson(v: unknown, what: string): Raw {
  const o = rec(v, what);
  const out: Raw = { start: toInstant(str(o["start"], `${what}.start`)) };
  const end = optStr(o["end"], `${what}.end`);
  if (end !== undefined) out["end"] = toInstant(end);
  return out;
}

interface ValueRef {
  lookup: Lookup;
  what: string;
}

const isNil = (v: unknown): v is null | undefined => v === null || v === undefined;

function numberValue(v: unknown, what: string): number | null {
  if (isNil(v)) return null;
  if (typeof v !== "number") throw new Error(`fixture: ${what} must be a number`);
  return v;
}

type ValueReader = (p: RawProperty, v: unknown, at: ValueRef) => unknown;
const readText: ValueReader = (_p, v, at) => richTextFromPlain(isNil(v) ? "" : str(v, at.what));
const readOption: ValueReader = (p, v, at) => (isNil(v) ? null : at.lookup.optId(p.name, str(v, at.what)));

const VALUE_READERS: Record<PropertyType, ValueReader> = {
  title: readText,
  text: readText,
  number: (_p, v, at) => numberValue(v, at.what),
  select: readOption,
  multi_select: (p, v, at) => (Array.isArray(v) ? v.map((name: unknown) => at.lookup.optId(p.name, str(name, at.what))) : []),
  status: readOption,
  date: (_p, v, at) => (isNil(v) ? null : dateJson(v, at.what)),
  url: (_p, v, at) => (isNil(v) || v === "" ? null : str(v, at.what)),
  email: (_p, v, at) => (isNil(v) || v === "" ? null : str(v, at.what)),
  phone: (_p, v, at) => (isNil(v) || v === "" ? null : str(v, at.what)),
  checkbox: (_p, v) => v === true,
  formula: () => null,
  rollup: () => null,
  relation: (_p, v) => (Array.isArray(v) ? v : []),
  created_time: () => null,
  last_edited_time: () => null,
  created_by: () => null,
  files: (_p, v) => (Array.isArray(v) ? parseFilesValue(v) : null),
  person: (_p, v) => parsePersonValue(v),
  last_edited_by: () => null,
};

interface RowContext {
  defs: PropertyDef[];
  rawProps: RawProperty[];
  lookup: Lookup;
}

function convertRow(raw: unknown, index: number, ctx: RowContext): DbRow {
  const { defs, rawProps, lookup } = ctx;
  const what = `rows[${index}]`;
  const o = rec(raw, what);
  const values = rec(o["props"], `${what}.props`);
  const props: Record<PropertyId, PropertyValue | null> = {};
  defs.forEach((def, i) => {
    const p = rawProps[i];
    if (p === undefined || isComputedPropertyType(def.type)) return;
    props[def.id] = parsePropertyValue(def, VALUE_READERS[p.type](p, values[p.name], { lookup, what: `${what}.${p.name}` }));
  });
  return { id: RowId.parse(o["id"]), createdTime: toInstant(str(o["createdTime"], `${what}.createdTime`)), props };
}

// ---- views -----------------------------------------------------------------------------------------------------

function isOptionFilterOp(op: string): boolean {
  return op.startsWith("enum_") || op === "status_is" || op === "status_is_not";
}

function filterValue(rule: Raw, propName: string, lookup: Lookup): unknown {
  const v = rule["value"] === undefined ? undefined : rec(rule["value"], "filter.value");
  if (v === undefined) return undefined;
  const type = str(v["type"], "filter.value.type");
  if (type === "is_option") return { type: "option", optionId: lookup.optId(propName, str(v["value"], "filter.value.value")) };
  if (type === "is_group") return { type: "status_group", groupId: v["value"] };
  const kind = lookup.typeOf(propName);
  if (type === "exact" && typeof v["value"] === "string" && isOptionFilterOp(str(rule["operator"], "filter.operator")) && (kind === "select" || kind === "status")) {
    return { type: "option", optionId: lookup.optId(propName, v["value"]) };
  }
  return v;
}

function filterNode(raw: unknown, lookup: Lookup): unknown {
  const o = rec(raw, "filter");
  if (o["type"] === "group") {
    return { type: "group", operator: o["operator"], filters: list(o["filters"], "filter.filters").map((f) => filterNode(f, lookup)) };
  }
  const propName = str(o["property"], "filter.property");
  const value = filterValue(o, propName, lookup);
  const isGroup = rec(o["value"] ?? {}, "filter.value")["type"] === "is_group";
  const rule: Raw = {
    type: "property",
    propertyId: lookup.propId(propName),
    operator: isGroup ? "status_is_group" : o["operator"],
  };
  if (value !== undefined) rule["value"] = value;
  return rule;
}

function viewJson(raw: unknown, lookup: Lookup): Raw {
  const o = rec(raw, "view");
  const ids = (names: unknown, what: string): string[] => list(names, what).map((n) => lookup.propId(str(n, what)));
  const widths = Object.entries(rec(o["widths"] ?? {}, "view.widths")).map(([name, w]) => [lookup.propId(name), w]);
  const out: Raw = {
    v: 1,
    id: o["id"],
    name: o["name"],
    type: o["type"],
    visible: ids(o["visible"], "view.visible"),
    widths: Object.fromEntries(widths),
    sorts: list(o["sorts"] ?? [], "view.sorts").map((s) => {
      const sort = rec(s, "view.sorts[]");
      return { propertyId: lookup.propId(str(sort["property"], "sort.property")), direction: sort["direction"] };
    }),
    quickFilters: list(o["quickFilters"] ?? [], "view.quickFilters").map((q) => {
      const qf = rec(q, "view.quickFilters[]");
      return { id: qf["id"], propertyId: lookup.propId(str(qf["property"], "quickFilter.property")), operator: qf["operator"] };
    }),
  };
  if (o["filter"] !== undefined) out["filter"] = filterNode(o["filter"], lookup);
  if (o["groupBy"] !== undefined) {
    const g = rec(o["groupBy"], "view.groupBy");
    out["group"] = { propertyId: lookup.propId(str(g["property"], "groupBy.property")), hideEmpty: g["hideEmpty"], sort: g["sort"] };
  }
  if (o["calendarBy"] !== undefined) out["calendarBy"] = lookup.propId(str(o["calendarBy"], "view.calendarBy"));
  if (o["cardLayout"] !== undefined) out["cardLayout"] = o["cardLayout"];
  return out;
}

// ---- entry point -----------------------------------------------------------------------------------------------

function dashedId(id: string): string {
  return `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20)}`;
}

export function adaptFixture(raw: unknown): FixtureDatabase {
  const root = rec(raw, "fixture");
  const meta = rec(root["database"], "database");
  const rawProps = list(root["properties"], "properties").map(readProperty);
  const lookup = buildLookup(rawProps);
  const defs = convertProperties(rawProps, lookup);
  const databaseId = str(meta["id"], "database.id");
  return {
    collection: {
      id: CollectionId.parse(stableUuid(`collection:${databaseId}`)),
      pageId: PageId.parse(dashedId(databaseId)),
      title: str(meta["title"], "database.title"),
      description: str(meta["description"], "database.description"),
      teamName: str(meta["teamspace"], "database.teamspace"),
    },
    properties: defs,
    views: list(root["views"], "views").map((v) => parseViewConfig(viewJson(v, lookup))),
    rows: list(root["rows"], "rows").map((r, i) => convertRow(r, i, { defs, rawProps, lookup })),
  };
}

export const FIXTURE_DB: FixtureDatabase = adaptFixture(fixtureJson);
