import { type RowId, parseRelationValue } from "@tn/core/contracts";

/** The page ids a relation value names; empty for anything else. */
export function relatedOf(v: unknown): RowId[] {
  return parseRelationValue(v) ?? [];
}

/** Their titles, in the order linked; pages whose title is not known (no access, in Trash) are left out. */
export function relatedText(v: unknown, ctx: { related?: ReadonlyMap<RowId, string> | undefined } | undefined): string {
  return relatedOf(v)
    .flatMap((id) => ctx?.related?.get(id) ?? [])
    .join(", ");
}
