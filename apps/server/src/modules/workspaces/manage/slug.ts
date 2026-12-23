const SLUG_MAX_LEN = 40;
const FALLBACK_SLUG = "workspace";

/**
 * Normalizes a workspace name into a lowercase ASCII hyphenated slug (≤ 40 chars),
 * falling back to `"workspace"` when no ASCII alphanumeric characters remain.
 */
export function slugify(name: string): string {
  const clean = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_MAX_LEN)
    .replace(/-+$/g, "");
  return clean === "" ? FALLBACK_SLUG : clean;
}

/**
 * Picks `base` if not in `taken`, otherwise tries `${base}-2`, `${base}-3`, … until free.
 */
export function nextFreeSlug(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  let suffix = 2;
  while (taken.has(`${base}-${suffix}`)) {
    suffix += 1;
  }
  return `${base}-${suffix}`;
}
