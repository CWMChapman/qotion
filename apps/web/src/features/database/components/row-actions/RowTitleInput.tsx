import { useLayoutEffect, useRef, useState } from "react";
import type { RowId } from "@tn/core/contracts";
import { richTextFromPlain } from "@tn/core/domain";
import type { DbRef } from "../../selectors.ts";
import { databaseActions, databaseSelectors } from "../../store.ts";
import { useDatabase } from "../../useStore.ts";
import { type DoneHow, endTypeAhead, typeAheadFor } from "./typeAhead.ts";
import "./RowTitleInput.css";

export interface RowTitleInputProps {
  dbRef: DbRef;
  rowId: RowId;
  onDone: (how: DoneHow, value: string) => void;
}

/** Focused inline title editor of a just-created row. Enter, Escape and blur all keep what was typed; `onDone` says which. */
export function RowTitleInput({ dbRef, rowId, onDone }: RowTitleInputProps) {
  const titleId = useDatabase((s) => databaseSelectors.properties(s, dbRef.collectionId).find((d) => d.type === "title")?.id);
  const title = useDatabase((s) => s.rows[rowId]?.title ?? "");
  // Keys typed while the row was being created. Read at the first render, which commits without yielding.
  const [typed] = useState(() => typeAheadFor(rowId));
  const [text, setText] = useState(() => title + (typed?.text ?? ""));
  const ref = useRef<HTMLInputElement>(null);
  const finished = useRef(false);

  const commit = (value: string, how: DoneHow) => {
    if (finished.current) return;
    finished.current = true;
    if (titleId !== undefined && value !== title) databaseActions.patchRow(rowId, { [titleId]: richTextFromPlain(value) });
    onDone(how, value);
  };

  useLayoutEffect(() => {
    ref.current?.focus();
    endTypeAhead(rowId);
  }, [rowId]);

  return (
    <input
      ref={ref}
      className="row-title-input"
      aria-label="Row title"
      placeholder="Untitled"
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => commit(text, "blur")}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing || e.keyCode === 229 || (e.key !== "Enter" && e.key !== "Escape")) return;
        e.preventDefault();
        commit(text, e.key === "Enter" ? "enter" : "escape");
      }}
    />
  );
}
