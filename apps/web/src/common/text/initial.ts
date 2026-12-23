/** The first user-perceived character of `name` (never half an emoji), upper-cased when it is a letter. */
export function initialOf(name: string, fallback: string): string {
  const text = name.trim();
  const first =
    typeof Intl.Segmenter === "function"
      ? new Intl.Segmenter().segment(text)[Symbol.iterator]().next().value?.segment
      : Array.from(text)[0];
  if (first === undefined) return fallback;
  return /^\p{L}/u.test(first) ? first.toUpperCase() : first;
}
