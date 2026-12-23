import { Fragment, type ReactElement } from "react";
import type { SnippetPart } from "./marks.ts";

/** Text parts, with the marked ones wrapped in <mark>. */
export function Parts({ parts }: { parts: readonly SnippetPart[] }): ReactElement {
  return (
    <>
      {parts.map((part, index) =>
        part.marked ? (
          <mark key={index} className="search-hit__mark">
            {part.text}
          </mark>
        ) : (
          <Fragment key={index}>{part.text}</Fragment>
        ),
      )}
    </>
  );
}
