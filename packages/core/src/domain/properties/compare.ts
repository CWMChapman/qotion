import { type PropertyDefParsed, type RowId, type UserId, parseDateValue } from "@tn/core/contracts";
import { optionsOf } from "./options.ts";
import { textFromValue } from "./rich-text.ts";
import { filesOf, filesText } from "./files.ts";
import { peopleOf } from "./people.ts";
import { relatedOf } from "./relation.ts";
import { rollupPlain } from "./rollup-value.ts";

type PropType = PropertyDefParsed["type"];

/** Member display names, for the created/edited-by types. */
export type PeopleContext = { people?: ReadonlyMap<UserId, string> | undefined };

/** Names of what a value refers to: members (people) and pages (relations). */
export type ValueContext = PeopleContext & { related?: ReadonlyMap<RowId, string> | undefined };

/** The member name behind a stored or computed user id, if known. */
export function personName(v: unknown, ctx: PeopleContext | undefined): string | undefined {
  // No schema parse: sorting calls this per comparison, and an unknown string just misses the map.
  const names: ReadonlyMap<string, string> | undefined = ctx?.people;
  return typeof v === "string" ? names?.get(v) : undefined;
}

function isDateLike(v: unknown): v is { start: string } {
  return typeof v === "object" && v !== null && "start" in v && typeof v.start === "string";
}

function isEmptyDate(v: unknown): boolean {
  return !isDateLike(v) || v.start === "";
}

function isEmptyFormula(v: unknown): boolean {
  if (v === "") return true;
  if (Array.isArray(v)) return textFromValue(v) === "";
  if (typeof v === "object") return isEmptyDate(v);
  return false;
}

const isEmptyStringOrText = (v: unknown): boolean => textFromValue(v) === "";
const isEmptyIdOrUrl = (v: unknown): boolean => typeof v !== "string" || v === "";

const EMPTY_CHECKS: Readonly<Record<PropType, (v: unknown) => boolean>> = {
  title: isEmptyStringOrText,
  text: isEmptyStringOrText,
  number: (v) => typeof v !== "number" || Number.isNaN(v),
  select: isEmptyIdOrUrl,
  status: isEmptyIdOrUrl,
  multi_select: (v) => !Array.isArray(v) || v.length === 0,
  email: isEmptyIdOrUrl,
  phone: isEmptyIdOrUrl,
  url: isEmptyIdOrUrl,
  date: isEmptyDate,
  checkbox: (v) => typeof v !== "boolean",
  files: (v) => filesOf(v).length === 0,
  formula: isEmptyFormula,
  created_time: isEmptyDate,
  last_edited_time: isEmptyDate,
  created_by: isEmptyIdOrUrl,
  last_edited_by: isEmptyIdOrUrl,
  person: (v) => peopleOf(v).length === 0,
  relation: (v) => relatedOf(v).length === 0,
  rollup: (v) => rollupPlain(v) === null,
  unknown: () => true,
};

/** Return true if `v` is empty for the given property definition. */
export function isEmptyValue(def: PropertyDefParsed, v: unknown): boolean {
  if (v === null || v === undefined) return true;
  return EMPTY_CHECKS[def.type](v);
}

function statusRank(def: PropertyDefParsed, id: unknown): number {
  if (def.type !== "status" || typeof id !== "string") return Number.POSITIVE_INFINITY;
  let offset = 0;
  for (const group of def.config.groups) {
    const idx = group.optionIds.findIndex((optId) => optId === id);
    if (idx >= 0) return offset + idx;
    offset += group.optionIds.length;
  }
  const fallback = def.config.options.findIndex((o) => o.id === id);
  return fallback >= 0 ? offset + fallback : Number.POSITIVE_INFINITY;
}

function selectRank(def: PropertyDefParsed, id: unknown): number {
  if (typeof id !== "string") return Number.POSITIVE_INFINITY;
  const idx = optionsOf(def).findIndex((o) => o.id === id);
  return idx >= 0 ? idx : Number.POSITIVE_INFINITY;
}

/** Option order, first pick first; a shorter list that is a prefix sorts first. */
function compareMulti(def: PropertyDefParsed, a: unknown, b: unknown): number {
  const ranks = (v: unknown) => (Array.isArray(v) ? v.map((id: unknown) => selectRank(def, id)) : []);
  const ra = ranks(a);
  const rb = ranks(b);
  for (let i = 0; i < Math.min(ra.length, rb.length); i += 1) {
    const diff = (ra[i] ?? 0) - (rb[i] ?? 0);
    if (diff !== 0 && !Number.isNaN(diff)) return diff;
  }
  return ra.length - rb.length;
}

function compareText(a: string, b: string): number {
  return a.toLowerCase().localeCompare(b.toLowerCase(), "en", { numeric: true });
}

function compareDates(a: unknown, b: unknown): number {
  const pa = parseDateValue(a);
  const pb = parseDateValue(b);
  const sa = pa ? pa.start : isDateLike(a) ? a.start : "";
  const sb = pb ? pb.start : isDateLike(b) ? b.start : "";
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

function compareFormula(a: unknown, b: unknown): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "boolean" && typeof b === "boolean") return (a ? 1 : 0) - (b ? 1 : 0);
  return compareText(String(a), String(b));
}

/** By name, then id; people without a known name come after the named ones. */
function comparePeople(a: unknown, b: unknown, ctx: PeopleContext | undefined): number {
  const na = personName(a, ctx);
  const nb = personName(b, ctx);
  if (na !== undefined && nb !== undefined) return compareText(na, nb) || compareText(String(a), String(b));
  if (na !== undefined) return -1;
  if (nb !== undefined) return 1;
  return compareText(String(a), String(b));
}

/** By the first person, then by how many. */
function comparePersonValues(a: unknown, b: unknown, ctx: PeopleContext | undefined): number {
  const pa = peopleOf(a);
  const pb = peopleOf(b);
  return comparePeople(pa[0], pb[0], ctx) || pa.length - pb.length;
}

/** By the first readable title, then by how many. */
function compareRelations(a: unknown, b: unknown, ctx: ValueContext | undefined): number {
  const first = (ids: readonly RowId[]) => ids.map((id) => ctx?.related?.get(id)).find((title) => title !== undefined);
  const ra = relatedOf(a);
  const rb = relatedOf(b);
  const ta = first(ra);
  const tb = first(rb);
  if (ta !== undefined && tb !== undefined) return compareText(ta, tb) || ra.length - rb.length;
  if (ta !== undefined) return -1;
  return tb !== undefined ? 1 : ra.length - rb.length;
}

/** Numbers by size, dates by start, lists by their text. */
function compareRollups(a: unknown, b: unknown): number {
  const pa = rollupPlain(a);
  const pb = rollupPlain(b);
  if (typeof pa === "number" && typeof pb === "number") return pa - pb;
  if (typeof pa === "object" && typeof pb === "object") return compareDates(pa, pb);
  return compareText(String(pa), String(pb));
}

type Comparator = (def: PropertyDefParsed, values: readonly [unknown, unknown], ctx: ValueContext | undefined) => number;

const compareTextVal: Comparator = (_def, [a, b]) => compareText(textFromValue(a), textFromValue(b));

const COMPARATORS: Readonly<Record<PropType, Comparator>> = {
  number: (_def, [a, b]) => (typeof a === "number" ? a : 0) - (typeof b === "number" ? b : 0),
  checkbox: (_def, [a, b]) => (a === true ? 1 : 0) - (b === true ? 1 : 0),
  select: (def, [a, b]) => selectRank(def, a) - selectRank(def, b),
  status: (def, [a, b]) => statusRank(def, a) - statusRank(def, b),
  date: (_def, [a, b]) => compareDates(a, b),
  multi_select: (def, [a, b]) => compareMulti(def, a, b),
  email: compareTextVal,
  phone: compareTextVal,
  title: compareTextVal,
  text: compareTextVal,
  url: compareTextVal,
  files: (_def, [a, b]) => compareText(filesText(a), filesText(b)),
  formula: (_def, [a, b]) => compareFormula(a, b),
  created_time: (_def, [a, b]) => compareDates(a, b),
  last_edited_time: (_def, [a, b]) => compareDates(a, b),
  created_by: (_def, [a, b], ctx) => comparePeople(a, b, ctx),
  last_edited_by: (_def, [a, b], ctx) => comparePeople(a, b, ctx),
  person: (_def, [a, b], ctx) => comparePersonValues(a, b, ctx),
  relation: (_def, [a, b], ctx) => compareRelations(a, b, ctx),
  rollup: (_def, [a, b]) => compareRollups(a, b),
  unknown: () => 0,
};

/** Compare two values for a property; empty values always sort last. */
export function compareValues(def: PropertyDefParsed, a: unknown, b: unknown): number {
  return compareValuesWith(def, [a, b], {});
}

/** `compareValues` with member names and page titles, so people and relations sort by what they show. */
export function compareValuesWith(def: PropertyDefParsed, [a, b]: readonly [unknown, unknown], ctx: ValueContext): number {
  const aEmpty = isEmptyValue(def, a);
  const bEmpty = isEmptyValue(def, b);
  if (aEmpty && bEmpty) return 0;
  if (aEmpty) return 1;
  if (bEmpty) return -1;
  return COMPARATORS[def.type](def, [a, b], ctx);
}
