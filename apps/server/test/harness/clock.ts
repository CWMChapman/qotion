/** The fixed "now" every test injects (services take `now()` from deps). */
export const FIXED_NOW: Date = new Date("2026-12-09T10:00:00.000Z");

/** Deterministic UUID-shaped ids: 00000000-0000-4000-8000-000000000001, …0002, … */
export function createIdSequence(): () => string {
  let n = 0;
  return () => {
    n += 1;
    return `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
  };
}
