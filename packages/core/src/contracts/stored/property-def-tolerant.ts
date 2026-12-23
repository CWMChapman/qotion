import { z } from "zod";
import { CollectionId, OptionId, PropertyId } from "../ids.ts";
import { OptionColor } from "./colors.ts";
import { RelationLimit, RelationPair } from "./relation.ts";
import { RollupFunction } from "./rollup.ts";
import {
  MAX_FORMULA_LENGTH,
  MAX_OPTIONS,
  NumberFormat,
  type PropertyDef,
  StatusGroup,
  checkStatusGroups,
} from "./property-def.ts";

// Tolerant reader (team-notes-coding §5 "readers tolerant"): loose objects keep unknown keys; an unknown
// option colour → "default", unknown number format → "number"; an unknown type — or a known type whose
// config no longer parses — becomes { type: "unknown" } so the UI shows "Unsupported property".

/** Reader-only member of PropertyDefParsed; never written. */
export type UnknownPropertyDef = {
  v: 1;
  id: PropertyId;
  name: string;
  type: "unknown";
  rawType: unknown;
  raw: unknown;
};
export type PropertyDefParsed = PropertyDef | UnknownPropertyDef;

const Name = z.string().min(1).max(100);
const Base = z.looseObject({ v: z.literal(1), id: PropertyId, name: Name });
const base = Base.shape;

const Option = z.looseObject({ id: OptionId, name: Name, color: OptionColor.catch("default") });
const Options = z.array(Option).max(MAX_OPTIONS);
// Why z.object (not loose): the strict empty config types as Record<string, never>; extra keys are dropped.
const EmptyConfig = z.object({});

const PropertyDefTolerant = z.discriminatedUnion("type", [
  z.looseObject({ ...base, type: z.literal("title"), config: EmptyConfig }),
  z.looseObject({ ...base, type: z.literal("text"), config: EmptyConfig }),
  z.looseObject({ ...base, type: z.literal("number"), config: z.looseObject({ format: NumberFormat.catch("number") }) }),
  z.looseObject({ ...base, type: z.literal("select"), config: z.looseObject({ options: Options }) }),
  z.looseObject({ ...base, type: z.literal("multi_select"), config: z.looseObject({ options: Options }) }),
  z.looseObject({
    ...base,
    type: z.literal("status"),
    config: z.looseObject({
      options: Options,
      groups: z.array(z.looseObject(StatusGroup.shape)).superRefine(checkStatusGroups),
      defaultOptionId: OptionId.optional(),
    }),
  }),
  z.looseObject({ ...base, type: z.literal("date"), config: EmptyConfig }),
  z.looseObject({ ...base, type: z.literal("url"), config: EmptyConfig }),
  z.looseObject({ ...base, type: z.literal("email"), config: EmptyConfig }),
  z.looseObject({ ...base, type: z.literal("phone"), config: EmptyConfig }),
  z.looseObject({ ...base, type: z.literal("checkbox"), config: EmptyConfig }),
  z.looseObject({ ...base, type: z.literal("files"), config: EmptyConfig }),
  z.looseObject({
    ...base,
    type: z.literal("formula"),
    config: z.looseObject({ formulaVersion: z.literal(1), expression: z.string().max(MAX_FORMULA_LENGTH) }),
  }),
  z.looseObject({ ...base, type: z.literal("created_time"), config: EmptyConfig }),
  z.looseObject({ ...base, type: z.literal("last_edited_time"), config: EmptyConfig }),
  z.looseObject({ ...base, type: z.literal("created_by"), config: EmptyConfig }),
  z.looseObject({ ...base, type: z.literal("last_edited_by"), config: EmptyConfig }),
  z.looseObject({ ...base, type: z.literal("person"), config: EmptyConfig }),
  z.looseObject({
    ...base,
    type: z.literal("relation"),
    config: z.looseObject({
      targetCollectionId: CollectionId,
      limit: RelationLimit.catch("no_limit"),
      pair: z.looseObject(RelationPair.shape).nullable().catch(null).default(null),
    }),
  }),
  z.looseObject({
    ...base,
    type: z.literal("rollup"),
    // An unknown function or version makes the whole def unknown, like formula.
    config: z.looseObject({
      rollupVersion: z.literal(1),
      relationPropertyId: PropertyId,
      targetPropertyId: PropertyId,
      function: RollupFunction,
      numberFormat: NumberFormat.optional().catch(undefined),
    }),
  }),
]);

function unknownDef(doc: z.infer<typeof Base>, rawType: unknown, raw: unknown): UnknownPropertyDef {
  return { v: 1, id: doc.id, name: doc.name, type: "unknown", rawType, raw };
}

/**
 * Tolerant reader. Throws ZodError only on structural failure (not an object, bad `v`, `id` or `name`).
 * Idempotent: a JSON copy of an UnknownPropertyDef re-reads its `raw` exactly one level (no recursion), and
 * stays unknown when `raw` is not a def this version can read.
 */
export function parsePropertyDef(raw: unknown): PropertyDefParsed {
  const doc = Base.parse(raw);
  if (doc["type"] !== "unknown" || !("raw" in doc)) {
    const known = PropertyDefTolerant.safeParse(raw);
    return known.success ? known.data : unknownDef(doc, doc["type"], raw);
  }
  const inner: unknown = doc["raw"];
  const known = PropertyDefTolerant.safeParse(inner);
  if (known.success) return known.data;
  const innerBase = Base.safeParse(inner);
  if (innerBase.success) return unknownDef(innerBase.data, innerBase.data["type"], inner);
  return unknownDef(doc, doc["rawType"], inner);
}
