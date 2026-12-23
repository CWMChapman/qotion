import { type PropertyDefParsed, parseDateValue } from "@tn/core/contracts";
import { formatDate } from "../dates/index.ts";
import { type ValueContext, personName } from "./compare.ts";
import { findOption, pickedOptions } from "./options.ts";
import { textFromValue } from "./rich-text.ts";
import { filesText } from "./files.ts";
import { peopleText } from "./people.ts";
import { relatedText } from "./relation.ts";
import { isRollupValue } from "./rollup-value.ts";

type PropType = PropertyDefParsed["type"];

const NUMBER_FORMATTER = new Intl.NumberFormat("en-US");

function formatNumber(def: PropertyDefParsed, v: unknown): string {
  if (def.type !== "number" || typeof v !== "number" || Number.isNaN(v)) return "";
  switch (def.config.format) {
    case "number_with_commas":
      return NUMBER_FORMATTER.format(v);
    case "percent":
      return `${v}%`;
    case "number":
      return String(v);
  }
}

function formatFormulaValue(v: unknown): string {
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return textFromValue(v);
  return "";
}

const formatOption = (def: PropertyDefParsed, v: unknown): string =>
  typeof v === "string" ? (findOption(def, v)?.name ?? "") : "";

type FormatContext = ValueContext & { zone: string };

function formatDateValue(v: unknown, ctx: FormatContext): string {
  const parsed = parseDateValue(v);
  return parsed ? formatDate(parsed, ctx) : "";
}

function formatPerson(v: unknown, ctx: FormatContext): string {
  if (typeof v !== "string" || v === "") return "";
  return personName(v, ctx) ?? "Unknown user";
}

function formatRollup(v: unknown, ctx: FormatContext): string {
  if (!isRollupValue(v) || v.kind === "none") return "";
  if (v.kind === "list") return v.items.join(", ");
  if (v.kind === "date") return formatDateValue(v.value, ctx);
  if (v.value === null) return "";
  if (v.format === "percent") return `${Math.round(v.value * 10_000) / 100}%`;
  return v.format === "number_with_commas" ? NUMBER_FORMATTER.format(v.value) : String(Number(v.value.toPrecision(12)));
}

const FORMATTERS: Readonly<Record<PropType, (def: PropertyDefParsed, v: unknown, ctx: FormatContext) => string>> = {
  title: (_def, v) => textFromValue(v),
  text: (_def, v) => textFromValue(v),
  number: (def, v) => formatNumber(def, v),
  select: formatOption,
  status: formatOption,
  multi_select: (def, v) => pickedOptions(def, v).map((o) => o.name).join(", "),
  email: (_def, v) => (typeof v === "string" ? v : ""),
  phone: (_def, v) => (typeof v === "string" ? v : ""),
  checkbox: (_def, v) => (v === true ? "✓" : ""),
  date: (_def, v, ctx) => formatDateValue(v, ctx),
  url: (_def, v) => (typeof v === "string" ? v : ""),
  files: (_def, v) => filesText(v),
  formula: (_def, v) => formatFormulaValue(v),
  created_time: (_def, v, ctx) => formatDateValue(v, ctx),
  last_edited_time: (_def, v, ctx) => formatDateValue(v, ctx),
  created_by: (_def, v, ctx) => formatPerson(v, ctx),
  last_edited_by: (_def, v, ctx) => formatPerson(v, ctx),
  person: (_def, v, ctx) => peopleText(v, ctx),
  relation: (_def, v, ctx) => relatedText(v, ctx),
  rollup: (_def, v, ctx) => formatRollup(v, ctx),
  unknown: () => "",
};

/** Format a property value for display in the given time zone. */
export function formatValue(def: PropertyDefParsed, v: unknown, ctx: FormatContext): string {
  if (v === null || v === undefined) return "";
  return FORMATTERS[def.type](def, v, ctx);
}
