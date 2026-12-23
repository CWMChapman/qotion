const PREFIX_TOKEN_RE = /^[\p{L}\p{N}]{2,}$/u;

/**
 * Returns the last whitespace-delimited token of `q` when it consists solely of at least two
 * Unicode letters/digits, or `null` otherwise. Safe to concatenate with `':*'` in `to_tsquery`.
 */
export function lastPrefixToken(q: string): string | null {
  const trimmed = q.trim();
  if (trimmed === "") return null;
  const parts = trimmed.split(/\s+/);
  const last = parts[parts.length - 1];
  if (last === undefined || !PREFIX_TOKEN_RE.test(last)) return null;
  return last;
}

// Scripts the `simple` text-search parser cannot split into words, plus emoji and non-ASCII symbols.
const UNSEGMENTED_RE =
  /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}\p{scx=Thai}\p{Extended_Pictographic}\p{Regional_Indicator}]|(?=\P{ASCII})\p{S}/u;
const WORD_CHAR_RE = /[\p{L}\p{N}]/u;
const SUBSTRING_MAX_CHARS = 100;

/**
 * Whether full-text search alone would miss matches for `q`: unsegmented scripts, emoji or symbols,
 * or no letters/digits at all (its tsquery is empty).
 */
export function needsSubstring(q: string): boolean {
  const trimmed = q.trim();
  if (trimmed === "") return false;
  return UNSEGMENTED_RE.test(trimmed) || !WORD_CHAR_RE.test(trimmed);
}

/** The trimmed query, capped at 100 code points, as used by the substring match. */
export function substringNeedle(q: string): string {
  return Array.from(q.trim()).slice(0, SUBSTRING_MAX_CHARS).join("");
}

/** An `ILIKE ... ESCAPE '\'` pattern that matches `needle` literally anywhere. */
export function containsPattern(needle: string): string {
  return `%${needle.replace(/[\\%_]/g, "\\$&")}%`;
}
