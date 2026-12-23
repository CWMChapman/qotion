import { z } from "zod";
import { CollectionId, PropertyId, RowId } from "../ids.ts";

// Config and value of a `relation` property. The value is the linked row ids (stored in the row's properties); the
// config names the target database and, for a two-way relation, the paired property on it. Additive: no other stored
// value changes meaning.

export const MAX_RELATED = 100;

export const RelationLimit = z.enum(["no_limit", "one"]).meta({ id: "RelationLimit" });
export type RelationLimit = z.infer<typeof RelationLimit>;

export const RelationPair = z.object({ propertyId: PropertyId }).meta({ id: "RelationPair", description: "The reverse property on the target database" });

export const RelationConfig = z
  .object({
    targetCollectionId: CollectionId,
    limit: RelationLimit.default("no_limit"),
    pair: RelationPair.nullable().default(null),
  })
  .meta({ id: "RelationConfig", description: "Config of a relation property" });
export type RelationConfig = z.infer<typeof RelationConfig>;

export const RelationValue = z
  .array(RowId)
  .max(MAX_RELATED)
  .refine((ids) => new Set(ids).size === ids.length, { message: "related pages must be unique" })
  .meta({ id: "RelationValue", description: "Value of a relation property" });
export type RelationValue = z.infer<typeof RelationValue>;

/** Tolerant reader: keeps every readable id once. Null when it is not a list at all. */
export function parseRelationValue(raw: unknown): RelationValue | null {
  return Array.isArray(raw) ? [...new Set(raw.flatMap((id: unknown) => RowId.safeParse(id).data ?? []))] : null;
}
