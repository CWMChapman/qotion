import { z } from "zod";
import { UserId } from "../ids.ts";

// Value of a `person` property (stored in the row's properties): workspace user ids, each once, in the order picked.
// Additive with the new property type: no other stored value changes meaning.

export const MAX_PEOPLE_PER_VALUE = 50;

export const PersonValue = z
  .array(UserId)
  .max(MAX_PEOPLE_PER_VALUE)
  .refine((ids) => new Set(ids).size === ids.length, { message: "people must be unique" })
  .meta({ id: "PersonValue", description: "Value of a person property" });
export type PersonValue = z.infer<typeof PersonValue>;

/** Tolerant reader: keeps every readable id once. Null when it is not a list at all. */
export function parsePersonValue(raw: unknown): PersonValue | null {
  return Array.isArray(raw) ? [...new Set(raw.flatMap((id: unknown) => UserId.safeParse(id).data ?? []))] : null;
}
