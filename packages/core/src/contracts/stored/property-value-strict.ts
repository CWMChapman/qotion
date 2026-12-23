import { z } from "zod";
import { OptionId } from "../ids.ts";
import { DateValue } from "./date.ts";
import { FilesValue } from "./files-value.ts";
import { PersonValue } from "./person-value.ts";
import { RelationValue } from "./relation.ts";
import type { PropertyDefParsed } from "./property-def-tolerant.ts";
import { type ComputedPropertyType, isComputedPropertyType } from "./property-def.ts";
import { MultiSelectValue, PlainValue, type PropertyValue } from "./property-value.ts";
import { RichText } from "./rich-text.ts";
import { SafeUrl } from "./url.ts";

// Write-side validation of one row value. The tolerant reader (parsePropertyValue) turns anything unreadable
// into null; this one never does: an invalid value is rejected so it is never coerced into data loss.
export type ValueCheck =
  | { ok: true; value: PropertyValue | null }
  | { ok: false; reason: "INVALID_VALUE" | "FORMULA_NOT_WRITABLE"; message: string };

const invalid = (message: string): ValueCheck => ({ ok: false, reason: "INVALID_VALUE", message });

function parseWith(schema: z.ZodType<PropertyValue>, raw: unknown): ValueCheck {
  const result = schema.safeParse(raw);
  return result.success ? { ok: true, value: result.data } : invalid(result.error.issues[0]?.message ?? "invalid value");
}

const Checkbox = z.boolean();
const Num = z.number();

function parseOption(def: Extract<PropertyDefParsed, { type: "select" | "status" }>, raw: unknown): ValueCheck {
  const id = OptionId.safeParse(raw);
  if (!id.success) return invalid("option must be an option id");
  if (!def.config.options.some((o) => o.id === id.data)) return invalid("option id is not one of the property's options");
  return { ok: true, value: id.data };
}

function parseOptions(def: Extract<PropertyDefParsed, { type: "multi_select" }>, raw: unknown): ValueCheck {
  const ids = MultiSelectValue.safeParse(raw);
  if (!ids.success) return invalid("value must be a list of unique option ids");
  const known = new Set<string>(def.config.options.map((o) => o.id));
  if (!ids.data.every((id) => known.has(id))) return invalid("option id is not one of the property's options");
  return { ok: true, value: ids.data };
}

/** The rows themselves, and a one-page limit (it depends on the stored value), are checked by the service. */
function parseRelation(raw: unknown): ValueCheck {
  const ids = RelationValue.safeParse(raw);
  if (!ids.success) return invalid("value must be a list of unique page ids (at most 100)");
  return { ok: true, value: ids.data };
}

/** Types whose value is checked on its own, without the property's config. */
const SIMPLE = {
  title: RichText,
  text: RichText,
  number: Num,
  date: DateValue,
  url: SafeUrl,
  email: PlainValue,
  phone: PlainValue,
  checkbox: Checkbox,
  files: FilesValue,
  // Membership is checked by the service: the contract knows no workspace.
  person: PersonValue,
} as const;

type NoWritableType = ComputedPropertyType | "unknown";
type NoWritableDef = Extract<PropertyDefParsed, { type: NoWritableType }>;

// Formula and created/edited values are computed; an unknown type cannot be checked.
const isNotWritable = (def: PropertyDefParsed): def is NoWritableDef => def.type === "unknown" || isComputedPropertyType(def.type);

function noWritableValue(def: NoWritableDef): ValueCheck {
  const kind = def.type === "unknown" || def.type === "formula" ? `a ${def.type}` : "a computed";
  return { ok: false, reason: "FORMULA_NOT_WRITABLE", message: `${kind} property has no writable value` };
}

/**
 * Strictly validates a client-supplied value for a property. `null` is always valid and means "no value" (a
 * patch removes the key). Formula, created/edited and unknown-type properties are never writable.
 */
export function validatePropertyValue(def: PropertyDefParsed, raw: unknown): ValueCheck {
  if (raw === null) return { ok: true, value: null };
  if (isNotWritable(def)) {
    return noWritableValue(def);
  }
  switch (def.type) {
    case "select":
    case "status":
      return parseOption(def, raw);
    case "multi_select":
      return parseOptions(def, raw);
    case "relation":
      return parseRelation(raw);
    default:
      return parseWith(SIMPLE[def.type], raw);
  }
}
