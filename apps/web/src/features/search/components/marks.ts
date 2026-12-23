// Pure text splitting for search result marks.
export const START_MARK = "\uE000";
export const END_MARK = "\uE001";

export interface SnippetPart {
  text: string;
  marked: boolean;
}

function queryTerms(query: string): string[] {
  return query.trim().split(/\s+/).filter((term) => term !== "");
}

/** Splits plain text around the query terms, case-insensitively. */
export function splitByTerms(text: string, query: string): SnippetPart[] {
  const terms = queryTerms(query).sort((a, b) => b.length - a.length);
  if (terms.length === 0) return [{ text, marked: false }];
  const escaped = terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  // With one capture group, `split` puts the matches at the odd positions.
  return text
    .split(new RegExp(`(${escaped.join("|")})`, "giu"))
    .map((part, i) => ({ text: part, marked: i % 2 === 1 }))
    .filter((part) => part.text !== "");
}

/** The snippet only repeats context: the title matched and nothing in the snippet is marked. */
export function isTitleOnlyMatch(title: string, snippet: string | null, query: string): boolean {
  if (snippet === null || snippet.includes(START_MARK)) return false;
  return splitByTerms(title, query).some((part) => part.marked) && !splitByTerms(snippet, query).some((p) => p.marked);
}

