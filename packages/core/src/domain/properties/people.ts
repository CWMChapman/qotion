import { type UserId, parsePersonValue } from "@tn/core/contracts";

/** The user ids a person value names; empty for anything else. */
export function peopleOf(v: unknown): UserId[] {
  return parsePersonValue(v) ?? [];
}

/** Their names, in the order picked. */
export function peopleText(v: unknown, ctx: { people?: ReadonlyMap<UserId, string> | undefined } | undefined): string {
  return peopleOf(v)
    .map((id) => ctx?.people?.get(id) ?? "Unknown user")
    .join(", ");
}
