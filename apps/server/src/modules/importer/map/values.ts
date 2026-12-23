import { isNotionHostedImage } from "../images.ts";
import { linkItem } from "./file-items.ts";
import type { Member } from "./member.ts";
import {
  DateValue,
  MAX_PLAIN_VALUE,
  type NotionValue,
  type OptionId,
  type PropertyDef,
  type PropertyValue,
  SafeUrl,
  type UserId,
  MAX_PEOPLE_PER_VALUE,
} from "@tn/core/contracts";

// Matches the RichText contract cap (contracts/stored/rich-text.ts).
const MAX_SPANS = 2_000;
// Notion datetimes always carry an offset; without one, Date.parse would read the server's local zone.
const OFFSET_SUFFIX = /(Z|[+-]\d{2}:\d{2})$/;

export type MappedValue = { value: PropertyValue | undefined; warning: string | undefined };

type NotionFiles = Extract<NotionValue, { type: "files" }>["files"];
type NotionDate = Extract<NotionValue, { type: "date" }>;
type NotionPeople = Extract<NotionValue, { type: "people" }>["people"];

// Computed from the row itself: Qotion never stores a value for these.
const COMPUTED: ReadonlySet<PropertyDef["type"]> = new Set(["created_time", "last_edited_time", "created_by", "last_edited_by", "rollup"]);

const absent = (): MappedValue => ({ value: undefined, warning: undefined });
const keep = (value: PropertyValue, warning?: string): MappedValue => ({ value, warning });
const drop = (warning: string): MappedValue => ({ value: undefined, warning });

const FITS: Readonly<Record<Exclude<NotionValue["type"], "empty">, ReadonlyArray<PropertyDef["type"]>>> = {
  rich_text: ["title", "text"],
  option: ["select", "status"],
  options: ["multi_select"],
  plain: ["email", "phone"],
  date: ["date"],
  url: ["url"],
  number: ["number"],
  checkbox: ["checkbox"],
  files: ["files"],
  people: ["person"],
  relation: ["relation"],
};

/** The stored property a value goes to. */
type Target = { def: PropertyDef; optionIdsByName: ReadonlyMap<string, OptionId>; members?: readonly Member[] };

/** One Notion value for a stored property. Unusable values are dropped with a warning; empty values are absent. */
export function mapValue(def: PropertyDef, raw: NotionValue, optionIdsByName: ReadonlyMap<string, OptionId>): MappedValue {
  return mapTargetValue({ def, optionIdsByName }, raw);
}

/** `mapValue` for a planned property, whose member list people values are matched against. */
export function mapTargetValue({ def, optionIdsByName, members = [] }: Target, raw: NotionValue): MappedValue {
  if (raw.type === "empty" || COMPUTED.has(def.type)) return absent();
  if (!FITS[raw.type].includes(def.type)) {
    return drop(`Value of type ${raw.type} does not fit ${def.type} property "${def.name}"`);
  }
  if (raw.type === "people") return people(raw.people, members, def.name);
  // Linked rows are written once every row exists (upsert/relations.ts).
  if (raw.type === "relation") return absent();
  return mapFitting(def.name, raw, optionIdsByName);
}

function mapFitting(name: string, raw: Exclude<NotionValue, { type: "empty" | "people" | "relation" }>, optionIdsByName: ReadonlyMap<string, OptionId>): MappedValue {
  switch (raw.type) {
    case "rich_text":
      return richText(raw.spans, name);
    case "option":
      return option(raw.name, optionIdsByName);
    case "date":
      return dateValue(raw);
    case "url":
      return url(raw.value, name);
    case "number":
      return raw.value === null ? absent() : keep(raw.value);
    case "checkbox":
      return keep(raw.value);
    case "files":
      return links(raw.files, name);
    case "options":
      return options(raw.names, optionIdsByName, name);
    case "plain":
      return plain(raw.value);
  }
}

/** By email first, then by an exact, case-insensitive name. */
function memberOf(person: NotionPeople[number], members: readonly Member[]): UserId | undefined {
  const same = (a: string, b: string | undefined) => b !== undefined && a.trim().toLowerCase() === b.trim().toLowerCase();
  return (members.find((m) => same(m.email, person.email)) ?? members.find((m) => same(m.name, person.name)))?.id;
}

function people(list: NotionPeople, members: readonly Member[], property: string): MappedValue {
  if (list.length === 0) return absent();
  const found = list.map((person) => memberOf(person, members));
  const ids = [...new Set(found.flatMap((id) => id ?? []))].slice(0, MAX_PEOPLE_PER_VALUE);
  const missing = found.filter((id) => id === undefined).length;
  const warning = missing === 0 ? undefined : `${missing} people in "${property}" are not members of this workspace and were left out`;
  return ids.length === 0 ? drop(warning ?? "") : keep(ids, warning);
}

function richText(spans: Extract<NotionValue, { type: "rich_text" }>["spans"], name: string): MappedValue {
  if (spans.length <= MAX_SPANS) return keep(spans);
  return keep(spans.slice(0, MAX_SPANS), `Text of "${name}" truncated to ${MAX_SPANS} spans`);
}

function option(name: string | null, optionIdsByName: ReadonlyMap<string, OptionId>): MappedValue {
  if (name === null) return absent();
  const id = optionIdsByName.get(name);
  return id === undefined ? drop(`Option "${name}" is not defined on its property`) : keep(id);
}

function options(names: readonly string[], ids: ReadonlyMap<string, OptionId>, property: string): MappedValue {
  const known = [...new Set(names.flatMap((name) => ids.get(name) ?? []))];
  const warning = names.every((name) => ids.has(name)) ? undefined : `An option of "${property}" is not defined on it`;
  return known.length === 0 ? (warning === undefined ? absent() : drop(warning)) : keep(known, warning);
}

const plain = (value: string | null): MappedValue => (value === null || value === "" ? absent() : keep(value.slice(0, MAX_PLAIN_VALUE)));

function url(value: string | null, name: string): MappedValue {
  if (value === null) return absent();
  const safe = SafeUrl.safeParse(value);
  return safe.success
    ? keep(safe.data)
    : drop(`A link in "${name}" was dropped (only http, https and mailto links are imported)`);
}

/** A list with a Notion-hosted file is written after the row exists (upsert/row-files.ts); links go in directly. */
function links(files: NotionFiles, name: string): MappedValue {
  if (files.length === 0 || files.some((f) => isNotionHostedImage(f.url))) return absent();
  const items = files.flatMap((f) => linkItem(f) ?? []);
  const warning = items.length === files.length ? undefined : `A link in "${name}" was dropped (only http and https links are imported)`;
  return items.length === 0 ? drop(warning ?? "") : keep(items, warning);
}

function dateValue(raw: NotionDate): MappedValue {
  const start = point(raw.start, raw.isDatetime);
  if (start === undefined) return drop(`Date "${raw.start}" is not a readable datetime with an offset`);
  const end = raw.end === null || raw.end === undefined ? undefined : point(raw.end, raw.isDatetime);
  if (raw.end !== null && raw.end !== undefined && end === undefined) {
    return drop(`End date "${raw.end}" is not a readable datetime with an offset`);
  }
  // Datetimes: UTC instant, plus the IANA zone only when Notion names one (SKILL §5; F16): a stored zone wins
  // over the viewer's at display time. Date-only values carry no zone.
  const candidate = raw.isDatetime && raw.timeZone ? { start, end, zone: raw.timeZone } : { start, end };
  const parsed = DateValue.safeParse(candidate);
  return parsed.success ? keep(parsed.data) : drop(`Date value rejected: ${parsed.error.issues[0]?.message ?? "invalid"}`);
}

function point(value: string, isDatetime: boolean): string | undefined {
  if (!isDatetime) return value;
  if (!OFFSET_SUFFIX.test(value)) return undefined;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? undefined : new Date(ms).toISOString();
}
