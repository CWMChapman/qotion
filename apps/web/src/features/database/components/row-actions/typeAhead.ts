// Keys typed for a new row before it has an input of its own.
import type { RowId } from "@tn/core/contracts";

/** How a title was finished. */
export type DoneHow = "enter" | "escape" | "blur";

export interface TypeAhead {
  text: string;
  /** The title is finished: it is saved as soon as the row exists, and no input opens. */
  commit: boolean;
  how?: DoneHow;
  stop: () => void;
}

const waiting = new Map<RowId, TypeAhead>();

/** What was typed for `rowId` before its title input existed. */
export function typeAheadFor(rowId: RowId): TypeAhead | undefined {
  return waiting.get(rowId);
}

/** The row exists: its title input will pick `typed` up. */
export function holdTypeAhead(rowId: RowId, typed: TypeAhead): void {
  waiting.set(rowId, typed);
}

/** Called once the title input of `rowId` is mounted (it reads the keys itself from now on). */
export function endTypeAhead(rowId: RowId): void {
  waiting.get(rowId)?.stop();
  waiting.delete(rowId);
}

/** Buffers keys pressed with nothing focused, for views that show no pending row. */
export function startTypeAhead(): TypeAhead {
  const onKeyDown = (e: KeyboardEvent) => {
    // Keys aimed at a field or control the user moved to since the click are theirs.
    if (e.target !== document.body || e.metaKey || e.ctrlKey || e.altKey || typed.commit) return;
    if (e.key === "Enter" || e.key === "Escape") typed.commit = true;
    else if (e.key === "Backspace") typed.text = typed.text.slice(0, -1);
    else if (e.key.length === 1) typed.text += e.key;
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const typed: TypeAhead = { text: "", commit: false, stop: () => document.removeEventListener("keydown", onKeyDown, true) };
  document.addEventListener("keydown", onKeyDown, true);
  return typed;
}
