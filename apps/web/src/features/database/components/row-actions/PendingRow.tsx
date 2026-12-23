import { useLayoutEffect, useRef, useState } from "react";
import { RowIcon } from "./RowIcon.tsx";
import type { NewRow, PendingEntry } from "./useNewRow.ts";
import "./PendingRow.css";

export interface PendingRowProps {
  entry: PendingEntry;
  submit: NewRow["submit"];
  type: NewRow["type"];
  /** Column widths of a table row; a board card or list line without them. */
  widths?: number[];
  totalWidth?: number;
  /** A list view line. */
  list?: boolean;
}

/** The new row before the server has it: "Untitled" with a focused input that owns the typing. */
export function PendingRow({ entry, submit, type, widths, totalWidth, list }: PendingRowProps) {
  const [text, setText] = useState(entry.typed.text);
  const ref = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (!entry.typed.commit) ref.current?.focus({ preventScroll: true });
  }, [entry]);

  const input = (
    <input
      ref={ref}
      className="row-title-input"
      // Its own name: "Row title" is the real row's input, which takes over.
      aria-label={entry.draft ? "Next page title" : "Title of new page"}
      placeholder={entry.draft ? "Type to add another row" : "Untitled"}
      value={text}
      readOnly={entry.typed.commit}
      onChange={(e) => {
        type(entry, e.target.value);
        setText(e.target.value);
      }}
      onBlur={(e) => {
        // Switching windows blurs without moving the focus.
        if (document.activeElement !== e.currentTarget) submit(entry, "blur");
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing || e.keyCode === 229 || (e.key !== "Enter" && e.key !== "Escape")) return;
        e.preventDefault();
        submit(entry, e.key === "Enter" ? "enter" : "escape");
      }}
    />
  );

  // An unsent draft looks pending: it is not a row yet, so no count includes it.
  const draft = entry.draft && !entry.typed.commit ? " is-draft" : "";

  if (widths === undefined) {
    return (
      <div className={`${list ? "list-pending" : "b-pending"}${draft}`}>
        <RowIcon />
        {input}
      </div>
    );
  }
  return (
    <div className={`t-row t-pending${draft}`} style={{ width: totalWidth }}>
      {widths.map((width, index) => (
        <div key={index} className={index === 0 ? "t-cell t-title" : "t-cell"} style={{ width }}>
          {index === 0 && <RowIcon />}
          {index === 0 && input}
        </div>
      ))}
    </div>
  );
}
