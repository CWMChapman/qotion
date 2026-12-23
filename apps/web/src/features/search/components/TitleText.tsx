import type { ReactElement } from "react";
import { splitByTerms } from "./marks.ts";
import { Parts } from "./Parts.tsx";

/** A result title with the terms of `query`, the one the results answer, marked. */
export function TitleText({ text, query }: { text: string; query: string }): ReactElement {
  return <Parts parts={splitByTerms(text, query)} />;
}
