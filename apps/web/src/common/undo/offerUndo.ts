// One way to offer an undo: the entry goes on the stack and one toast offers the same entry.
import { toastStore } from "../ui/index.ts";
import { undoStack, type UndoEntry } from "./undoStack.ts";

const UNDO_TOAST_MS = 8_000;

export interface OfferUndoInput {
  pageId: string;
  message: string;
  run: () => void | Promise<void>;
  /** A restore of the page elsewhere leaves this entry valid (a move, not a trash). */
  keepOnRestore?: boolean;
  /**
   * For a write still in flight: the entry is pushed now, so Cmd+Z means this action, and the toast waits
   * for the answer. `false` drops the entry.
   */
  settled?: Promise<boolean>;
}

export function trashMessage(title: string): string {
  return `Moved “${title === "" ? "Untitled" : title}” to Trash`;
}

export function offerUndo({ pageId, message, run, keepOnRestore, settled }: OfferUndoInput): UndoEntry {
  const entry: UndoEntry = { label: message, pageId, run, ...(keepOnRestore === true ? { keepOnRestore } : {}) };
  const undo = undoStack.push(entry);
  const show = (): void => {
    // One toast at a time, as Notion shows it.
    toastStore.clear();
    entry.toastId = toastStore.show({ message, action: { label: "Undo", onAction: undo }, durationMs: UNDO_TOAST_MS });
  };
  if (settled === undefined) show();
  else {
    void settled.then((ok) => {
      if (!ok) undoStack.remove(entry);
      // Already undone or dropped while in flight: nothing left to offer.
      else if (undoStack.has(entry)) show();
    });
  }
  return entry;
}
