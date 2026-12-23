// Deterministic UUID-shaped ids for the fixture (property, option and collection ids).
// Why: ids must be stable across reloads (localStorage edits reference them) and look like Uuid.
function fnv1a(seed: string, basis: number): number {
  let h = basis >>> 0;
  for (let i = 0; i < seed.length; i += 1) {
    h = Math.imul(h ^ seed.charCodeAt(i), 0x01000193) >>> 0;
  }
  return h;
}

export function stableUuid(seed: string): string {
  const h = [0x811c9dc5, 0x01000193, 0x2f3a1b77, 0x5bd1e995]
    .map((basis) => fnv1a(seed, basis).toString(16).padStart(8, "0"))
    .join("");
  const variant = ((parseInt(h[16] ?? "0", 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
