import { z } from "zod";
import type { LocationSnapshot } from "./router.ts";

const STORAGE_KEY = "tn:v1:nav-depth";
/** Entries remembered; older ones are forgotten. */
const MAX_ENTRIES = 100;

/** In-app entries behind the current one, and the depth of each history entry by its router key. */
export const NavDepthSchema = z.object({
  v: z.literal(1),
  current: z.number().int().nonnegative(),
  byKey: z.record(z.string(), z.number().int().nonnegative()),
});

export type NavDepth = z.infer<typeof NavDepthSchema>;

export const EMPTY_NAV_DEPTH: NavDepth = { v: 1, current: 0, byKey: {} };

/**
 * The depth after arriving at `location`. Idempotent. Only the document's first entry has the key
 * "initial" (an overlay entry keeps the key of the page under it unless that is the first one).
 */
export function nextDepth(prev: NavDepth, location: Pick<LocationSnapshot, "key" | "action">): NavDepth {
  const { key, action } = location;
  if (key === "initial") return { ...prev, current: 0 };
  const known = prev.byKey[key];
  if (known !== undefined) return { ...prev, current: known };
  const step = action === "push" ? 1 : action === "pop" ? -1 : 0;
  const current = Math.max(0, prev.current + step);
  const entries = [...Object.entries(prev.byKey), [key, current] as const].slice(-MAX_ENTRIES);
  return { v: 1, current, byKey: Object.fromEntries(entries) };
}

export function read(): NavDepth {
  try {
    const parsed = NavDepthSchema.safeParse(JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) ?? "null"));
    return parsed.success ? parsed.data : EMPTY_NAV_DEPTH;
  } catch {
    return EMPTY_NAV_DEPTH;
  }
}

export function write(depth: NavDepth): void {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(depth));
  } catch {
    // Storage is blocked or full: no Back button, nothing else breaks.
  }
}

// A newly loaded document must not inherit the depth of the one before it, even if it redirects before the first render.
if (typeof window !== "undefined" && window.history.state === null) write(EMPTY_NAV_DEPTH);
