import { z } from "zod";
import { PropertyId, PropertyValue, UserId } from "@tn/core/contracts";

export const PropVersionEntry = z.object({
  v: z.number().int().min(0),
  by: UserId,
});
export type PropVersionEntry = z.infer<typeof PropVersionEntry>;

export type PropVersions = Record<PropertyId, PropVersionEntry>;

/** Parses stored `pages.prop_versions` JSONB tolerances-first so malformed legacy keys are ignored. */
export function parsePropVersions(raw: unknown): PropVersions {
  const out: PropVersions = {};
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return out;
  for (const [key, val] of Object.entries(raw)) {
    const id = PropertyId.safeParse(key);
    if (!id.success) continue;
    const entry = PropVersionEntry.safeParse(val);
    if (entry.success) out[id.data] = entry.data;
  }
  return out;
}

/** Parses stored `pages.properties` JSONB safely into a `PropertyValue` map. */
export function parseStoredProps(raw: unknown): Record<PropertyId, PropertyValue> {
  const out: Record<PropertyId, PropertyValue> = {};
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return out;
  for (const [key, val] of Object.entries(raw)) {
    const id = PropertyId.safeParse(key);
    if (!id.success) continue;
    const parsed = PropertyValue.safeParse(val);
    if (parsed.success) out[id.data] = parsed.data;
  }
  return out;
}

export type OverwriteProbe = { ifMatch: number | undefined; actor: UserId };

/**
 * Returns patched property ids whose stored version is newer than `ifMatch`
 * and was written by a different actor. Without `ifMatch`, no overwrote notice is emitted.
 */
export function computeOverwrote(pv: PropVersions, keys: readonly PropertyId[], probe: OverwriteProbe): PropertyId[] {
  const { ifMatch, actor } = probe;
  if (ifMatch === undefined) return [];
  return keys.filter((k) => {
    const entry = pv[k];
    return entry !== undefined && entry.v > ifMatch && entry.by !== actor;
  });
}

/** Applies a field-level patch to stored properties; `null` removes the key. */
export function mergeProps(
  before: Record<PropertyId, PropertyValue>,
  patch: Record<PropertyId, PropertyValue | null>,
): Record<PropertyId, PropertyValue> {
  const next: Record<PropertyId, PropertyValue> = { ...before };
  for (const [key, value] of Object.entries(patch)) {
    const id = PropertyId.parse(key);
    if (value === null) {
      delete next[id];
    } else {
      next[id] = value;
    }
  }
  return next;
}

/** Stamps `prop_versions[k] = { v: version, by: actor }` for each patched key. */
export function stampPropVersions(
  pv: PropVersions,
  keys: readonly PropertyId[],
  stamp: { version: number; actor: UserId },
): PropVersions {
  const next: PropVersions = { ...pv };
  for (const key of keys) {
    next[key] = { v: stamp.version, by: stamp.actor };
  }
  return next;
}
