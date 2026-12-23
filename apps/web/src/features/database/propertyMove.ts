// Moving a property in the database's own order (`position`). Online only; the new place shows at once with a
// temporary position, and the server's position and version replace it when the reply (or the echo) arrives.
import type { Property, PropertyId } from "@tn/core/contracts";
import { keysBetween } from "@tn/core/domain";
import type { Ctx } from "./actions.ts";
import { type DbState, upsertProperty } from "./events.ts";

const find = (s: DbState, id: PropertyId): Property | undefined =>
  Object.values(s.properties).flat().find((p) => p.def.id === id);

/** A position right after `afterId` (null: before the first) among the siblings, without the moved property. */
export function positionAfter(siblings: readonly Property[], afterId: PropertyId | null): string | null {
  const index = afterId === null ? -1 : siblings.findIndex((p) => p.def.id === afterId);
  if (afterId !== null && index < 0) return null;
  const prev = siblings[index]?.position ?? null;
  const next = siblings.slice(index + 1).find((p) => prev === null || p.position > prev)?.position ?? null;
  return keysBetween(prev, next, 1)[0] ?? null;
}

/** Moves property `id` after `afterId` (null = first). A refused move puts the old place back and tells the user. */
export async function moveProperty(c: Ctx, id: PropertyId, afterId: PropertyId | null): Promise<void> {
  const before = find(c.get(), id);
  if (before === undefined || afterId === id) return;
  const siblings = (c.get().properties[before.collectionId] ?? []).filter((p) => p.def.id !== id);
  const position = positionAfter(siblings, afterId);
  if (position === null) return;
  c.update((s) => upsertProperty(s, { ...before, position }));
  try {
    const { property } = await c.deps.api.moveProperty(c.write(), id, afterId);
    // The echo can land first with the same version; only a newer one replaces what is shown.
    c.update((s) => ((find(s, id)?.version ?? -1) > property.version ? s : upsertProperty(s, property)));
  } catch (error) {
    c.update((s) => (find(s, id)?.position === position ? upsertProperty(s, before) : s));
    c.fail("Moving the property", error);
  }
}
