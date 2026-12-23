import { FILE_NAME_MAX, MAX_PEOPLE_PER_VALUE, MAX_PLAIN_VALUE, type OptionId, type PropertyDefParsed, type PropertyValue, SafeUrl, UserId, parseDateValue } from "@tn/core/contracts";
import { type PeopleContext, personName } from "./compare.ts";
import { formatDate } from "../dates/index.ts";
import { filesOf, filesText } from "./files.ts";
import { findOption, optionsOf, pickedOptions } from "./options.ts";
import { peopleText } from "./people.ts";
import { richTextFromPlain, textFromValue } from "./rich-text.ts";

type PropType = PropertyDefParsed["type"];

/** Used only to turn computed values into text; `zone` defaults to UTC. */
type CoerceContext = PeopleContext & { zone?: string };

function instantText(v: unknown, ctx: CoerceContext): string {
  return formatDate(parseDateValue(v), { zone: ctx.zone ?? "UTC" });
}

const AS_TEXT: Readonly<Record<PropType, (from: PropertyDefParsed, v: unknown, ctx: CoerceContext) => string>> = {
  title: (_from, v) => textFromValue(v),
  text: (_from, v) => textFromValue(v),
  number: (_from, v) => (typeof v === "number" ? String(v) : ""),
  select: (from, v) => (typeof v === "string" ? (findOption(from, v)?.name ?? "") : ""),
  status: (from, v) => (typeof v === "string" ? (findOption(from, v)?.name ?? "") : ""),
  multi_select: (from, v) => pickedOptions(from, v).map((o) => o.name).join(", "),
  email: (_from, v) => (typeof v === "string" ? v : ""),
  phone: (_from, v) => (typeof v === "string" ? v : ""),
  date: (_from, v) => {
    const parsed = parseDateValue(v);
    return parsed ? parsed.start : "";
  },
  url: (_from, v) => (typeof v === "string" ? v : ""),
  checkbox: (_from, v) => (typeof v === "boolean" ? (v ? "true" : "false") : ""),
  files: (_from, v) => filesText(v),
  formula: (_from, v) => (typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? String(v) : textFromValue(v)),
  created_time: (_from, v, ctx) => instantText(v, ctx),
  last_edited_time: (_from, v, ctx) => instantText(v, ctx),
  created_by: (_from, v, ctx) => personName(v, ctx) ?? "",
  last_edited_by: (_from, v, ctx) => personName(v, ctx) ?? "",
  person: (_from, v, ctx) => peopleText(v, ctx),
  // A relation never converts (the server blocks it); links are not text.
  relation: () => "",
  // Never converted either (computed from other pages).
  rollup: () => "",
  unknown: (_from, v) => (typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? String(v) : textFromValue(v)),
};

function asPlainString(from: PropertyDefParsed, v: unknown, ctx: CoerceContext): string {
  if (v === null || v === undefined) return "";
  return AS_TEXT[from.type](from, v, ctx);
}

function coerceToNumber(from: PropertyDefParsed, v: unknown, ctx: CoerceContext): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const s = asPlainString(from, v, ctx).trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function coerceToOption(to: PropertyDefParsed, text: string): PropertyValue | null {
  const s = text.trim();
  if (!s) return null;
  const opts = optionsOf(to);
  const byId = opts.find((o) => o.id === s);
  if (byId) return byId.id;
  const lower = s.toLowerCase();
  return opts.find((o) => o.name.toLowerCase() === lower)?.id ?? null;
}

/** The whole text when it names one option, else each comma-separated part that does. */
function coerceToOptions(to: PropertyDefParsed, text: string): OptionId[] | null {
  const find = (name: string) => optionsOf(to).find((o) => o.id === name.trim() || o.name.toLowerCase() === name.trim().toLowerCase())?.id;
  const whole = find(text);
  const ids = whole !== undefined ? [whole] : [...new Set(text.split(",").flatMap((part) => find(part) ?? []))];
  return ids.length > 0 ? ids : null;
}

const coerceToPlain = (text: string): string | null => text.trim().slice(0, MAX_PLAIN_VALUE) || null;

function coerceToUrl(from: PropertyDefParsed, v: unknown, ctx: CoerceContext): PropertyValue | null {
  const link = from.type === "files" ? filesOf(v).find((item) => item.kind === "link") : undefined;
  const s = link?.kind === "link" ? link.url : asPlainString(from, v, ctx).trim();
  if (!s) return null;
  const parsed = SafeUrl.safeParse(s);
  return parsed.success ? parsed.data : null;
}

const TRUE_TEXTS = new Set(["true", "1", "yes", "✓"]);
const FALSE_TEXTS = new Set(["false", "0", "no", ""]);

function coerceToCheckbox(from: PropertyDefParsed, v: unknown, ctx: CoerceContext): boolean {
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  const s = asPlainString(from, v, ctx).trim().toLowerCase();
  if (TRUE_TEXTS.has(s)) return true;
  if (FALSE_TEXTS.has(s)) return false;
  return Boolean(s);
}

function coerceToDate(from: PropertyDefParsed, v: unknown, ctx: CoerceContext): PropertyValue | null {
  const direct = parseDateValue(v);
  if (direct) return direct;
  const s = asPlainString(from, v, ctx).trim();
  if (!s) return null;
  return parseDateValue({ start: s });
}

/** Members named by the text, matched exactly but case-insensitively (the whole text, else each comma part). */
function namedPeople(text: string, ctx: CoerceContext): UserId[] | null {
  const find = (name: string): UserId | undefined => {
    const wanted = name.trim().toLowerCase();
    return [...(ctx.people ?? [])].find(([, member]) => member.toLowerCase() === wanted)?.[0];
  };
  const whole = find(text);
  const ids = whole !== undefined ? [whole] : [...new Set(text.split(",").flatMap((part) => find(part) ?? []))];
  return ids.length > 0 ? ids.slice(0, MAX_PEOPLE_PER_VALUE) : null;
}

const NAME_SOURCES: ReadonlySet<PropType> = new Set(["text", "title", "select", "multi_select"]);

function coerceToPeople(from: PropertyDefParsed, v: unknown, ctx: CoerceContext): PropertyValue | null {
  if (from.type === "created_by" || from.type === "last_edited_by") {
    const id = UserId.safeParse(v);
    return id.success ? [id.data] : null;
  }
  return NAME_SOURCES.has(from.type) ? namedPeople(asPlainString(from, v, ctx), ctx) : null;
}

type Input = { v: unknown; ctx: CoerceContext };
type Coercer = (from: PropertyDefParsed, to: PropertyDefParsed, input: Input) => PropertyValue | null;

const asText: Coercer = (from, _to, { v, ctx }) => richTextFromPlain(asPlainString(from, v, ctx));

const COERCE_TO: Readonly<Record<PropType, Coercer>> = {
  title: asText,
  text: asText,
  number: (from, _to, { v, ctx }) => coerceToNumber(from, v, ctx),
  // A multi-select gives its first pick.
  select: (from, to, { v, ctx }) => coerceToOption(to, from.type === "multi_select" ? (pickedOptions(from, v)[0]?.name ?? "") : asPlainString(from, v, ctx)),
  status: (from, to, { v, ctx }) => coerceToOption(to, asPlainString(from, v, ctx)),
  // Names may themselves hold commas, so a multi-select source is matched id by id first.
  multi_select: (from, to, { v, ctx }) => {
    if (from.type !== "multi_select") return coerceToOptions(to, asPlainString(from, v, ctx));
    const ids = pickedOptions(from, v).flatMap((o) => coerceToOptions(to, o.name)?.[0] ?? []);
    return ids.length > 0 ? ids : null;
  },
  email: (from, _to, { v, ctx }) => coerceToPlain(asPlainString(from, v, ctx)),
  phone: (from, _to, { v, ctx }) => coerceToPlain(asPlainString(from, v, ctx)),
  url: (from, _to, { v, ctx }) => coerceToUrl(from, v, ctx),
  checkbox: (from, _to, { v, ctx }) => coerceToCheckbox(from, v, ctx),
  date: (from, _to, { v, ctx }) => coerceToDate(from, v, ctx),
  // Only a web link can become a file entry.
  files: (from, _to, { v, ctx }) => {
    const url = coerceToUrl(from, v, ctx);
    if (typeof url !== "string" || !/^https?:/i.test(url)) return null;
    return [{ kind: "link", url, name: url.slice(0, FILE_NAME_MAX) }];
  },
  formula: () => null,
  created_time: () => null,
  last_edited_time: () => null,
  created_by: () => null,
  last_edited_by: () => null,
  person: (from, _to, { v, ctx }) => coerceToPeople(from, v, ctx),
  relation: () => null,
  rollup: () => null,
  unknown: () => null,
};

/** Coerce a property value from `from` definition to `to` definition (best-effort, null on mismatch). */
export function coerceValue(from: PropertyDefParsed, to: PropertyDefParsed, v: unknown): PropertyValue | null {
  return coerceValueWith(from, to, { v });
}

/** `coerceValue` with the zone and member names that turn computed values into text. */
export function coerceValueWith(from: PropertyDefParsed, to: PropertyDefParsed, { v, ...ctx }: CoerceContext & { v: unknown }): PropertyValue | null {
  if (v === null || v === undefined) return null;
  return COERCE_TO[to.type](from, to, { v, ctx });
}
