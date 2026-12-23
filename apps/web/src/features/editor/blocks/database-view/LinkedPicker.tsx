// Search-and-pick list for `/linked`. Titles render as text only; the search itself is injected by the caller.
import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import type { CollectionId } from "@tn/core/contracts";

export interface LinkedChoice {
  id: CollectionId;
  title: string;
}

export interface LinkedPickerProps {
  /** Must be stable across renders (memoised by the caller): a new function re-runs the search. */
  search: (query: string) => Promise<readonly LinkedChoice[]>;
  onPick: (id: CollectionId) => void;
}

export function LinkedPicker({ search, onPick }: LinkedPickerProps): ReactElement {
  const [query, setQuery] = useState("");
  const [choices, setChoices] = useState<readonly LinkedChoice[]>([]);
  const [failed, setFailed] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    input.current?.focus();
  }, []);

  useEffect(() => {
    let current = true;
    search(query).then(
      (found) => {
        if (!current) return;
        setChoices(found);
        setFailed(false);
      },
      () => {
        if (current) setFailed(true);
      },
    );
    return () => {
      current = false;
    };
  }, [query, search]);

  return (
    <div className="linked-picker" role="dialog" aria-label="Link a database">
      <input ref={input} type="search" aria-label="Search databases" placeholder="Search databases" value={query} onChange={(e) => setQuery(e.target.value)} />
      {failed ? <p>Could not load databases.</p> : null}
      {!failed && choices.length === 0 ? <p>No databases found.</p> : null}
      <ul>
        {choices.map((choice) => (
          <li key={choice.id}>
            <button type="button" onClick={() => onPick(choice.id)}>
              {choice.title}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
