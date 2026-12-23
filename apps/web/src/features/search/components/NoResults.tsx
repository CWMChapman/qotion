import type { ReactElement } from "react";
import "./NoResults.css";

/** The empty state of a search that found nothing. */
export function NoResults({ query }: { query: string }): ReactElement {
  const q = query.trim();
  return (
    <>
      <div>{q === "" ? "No results" : `No results for "${q}"`}</div>
      <div className="search-modal__hint">Try other words or remove a filter.</div>
    </>
  );
}
