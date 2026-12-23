import { z } from "zod";
import { OptionId } from "../ids.ts";
import { DateValue, parseDateValue } from "./date.ts";
import { FilesValue, parseFilesValue } from "./files-value.ts";
import { PersonValue, parsePersonValue } from "./person-value.ts";
import { RelationValue, parseRelationValue } from "./relation.ts";
import { type ComputedPropertyType, type PropertyDef, type PropertyType, isComputedPropertyType } from "./property-def.ts";
import { RichText, parseRichText } from "./rich-text.ts";
import { SafeUrl } from "./url.ts";

export const MAX_PLAIN_VALUE = 320;

/** Value of an email or phone property: the text as typed. */
export const PlainValue = z.string().min(1).max(MAX_PLAIN_VALUE).meta({ id: "PlainValue", description: "Value of an email or phone property" });

/** Value of a multi_select property: option ids, each once, in the order picked. */
export const MultiSelectValue = z
  .array(OptionId)
  .max(200)
  .refine((ids) => new Set(ids).size === ids.length, { message: "options must be unique" })
  .meta({ id: "MultiSelectValue", description: "Value of a multi_select property" });
export type MultiSelectValue = z.infer<typeof MultiSelectValue>;

// A row's stored value for one property. Its meaning comes from the property's type + config;
// stored values are never reinterpreted (team-notes-coding §5). Formula and created/edited values are computed, never stored.
export const PropertyValue = z
  .union([RichText, z.number(), OptionId, DateValue, SafeUrl, PlainValue, z.boolean(), MultiSelectValue, FilesValue, PersonValue, RelationValue, z.null()])
  .meta({ id: "PropertyValue", description: "Stored row value; shape depends on the property type" });
export type PropertyValue = z.infer<typeof PropertyValue>;

const VALUE_BY_TYPE: Readonly<Record<Exclude<PropertyType, ComputedPropertyType>, z.ZodType<PropertyValue>>> = {
  title: RichText,
  text: RichText,
  number: z.number().nullable(),
  select: OptionId.nullable(),
  multi_select: MultiSelectValue,
  status: OptionId.nullable(),
  date: DateValue.nullable(),
  url: SafeUrl.nullable(),
  email: PlainValue.nullable(),
  phone: PlainValue.nullable(),
  checkbox: z.boolean(),
  files: FilesValue,
  person: PersonValue,
  relation: RelationValue,
};

/** Keeps every readable id once, like files. Null when it is not a list at all. */
function parseOptionIds(raw: unknown): MultiSelectValue | null {
  return Array.isArray(raw) ? [...new Set(raw.flatMap((id: unknown) => OptionId.safeParse(id).data ?? []))] : null;
}

/** Tolerant reader: a value that does not fit the property's type reads as null; formula and created/edited → null.
 * Text keeps every readable span (see parseRichText); dates accept any instant precision and drop a bad zone. */
export function parsePropertyValue(def: PropertyDef, raw: unknown): PropertyValue | null {
  if (def.type === "multi_select") return parseOptionIds(raw);
  if (isComputedPropertyType(def.type)) return null;
  switch (def.type) {
    case "title":
    case "text":
      return parseRichText(raw);
    case "files":
      return parseFilesValue(raw);
    case "person":
      return parsePersonValue(raw);
    case "relation":
      return parseRelationValue(raw);
    case "date":
      return raw === null ? null : parseDateValue(raw);
    default: {
      const result = VALUE_BY_TYPE[def.type].safeParse(raw);
      return result.success ? result.data : null;
    }
  }
}
