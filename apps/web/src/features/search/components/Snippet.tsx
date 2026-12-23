import type { ReactElement } from "react";
import { END_MARK, type SnippetPart, START_MARK } from "./marks.ts";
import { Parts } from "./Parts.tsx";

function splitSnippet(raw: string): SnippetPart[] {
  const parts: SnippetPart[] = [];
  let cursor = 0;

  while (cursor < raw.length) {
    const start = raw.indexOf(START_MARK, cursor);
    if (start === -1) {
      parts.push({ text: raw.slice(cursor).replaceAll(END_MARK, ""), marked: false });
      break;
    }
    if (start > cursor) {
      parts.push({ text: raw.slice(cursor, start).replaceAll(END_MARK, ""), marked: false });
    }
    const end = raw.indexOf(END_MARK, start + 1);
    if (end === -1) {
      parts.push({ text: raw.slice(start + 1), marked: false });
      break;
    }
    const markedText = raw.slice(start + 1, end).replaceAll(START_MARK, "");
    if (markedText.length > 0) {
      parts.push({ text: markedText, marked: true });
    }
    cursor = end + 1;
  }

  return parts;
}

export interface SnippetProps {
  text: string;
}

/** Renders a search snippet, splitting U+E000/U+E001 markers into literal text and <mark> spans. */
export function Snippet({ text }: SnippetProps): ReactElement {
  return (
    <span className="search-hit__snippet">
      <Parts parts={splitSnippet(text)} />
    </span>
  );
}
