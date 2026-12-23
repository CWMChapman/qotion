// One undo stack for the whole app (trash-edge-02): whoever does something undoable pushes it here, and
// Cmd/Ctrl+Z (or the entry's toast) takes it back. No framework code.
import { toastStore } from "../ui/index.ts";

export const UNDO_LIMIT = 20;

export interface UndoEntry {
  label: string;
  pageId: string;
  run: () => void | Promise<void>;
  /** The toast offering this undo; dismissed once the entry is used or dropped. */
  toastId?: number;
  /** A restore of the page elsewhere leaves this entry valid (a move, not a trash). */
  keepOnRestore?: boolean;
}

export interface UndoStack {
  /** Returns the undo of this entry alone, for its toast's Undo; a no-op once used or dropped. */
  push(entry: UndoEntry): () => Promise<void>;
  /** False once the entry has been used, dropped or evicted. */
  has(entry: UndoEntry): boolean;
  /** Forgets this one entry without running it (its action failed); other entries for the page stay. */
  remove(entry: UndoEntry): void;
  /** Undoes the newest entry; null when there is none. */
  undoLast(): Promise<void> | null;
  /** The page changed elsewhere: its entries are stale. `restored` spares `keepOnRestore` entries. */
  dropFor(pageId: string, cause?: "restored" | "deleted"): void;
  clear(): void;
}

export function createUndoStack(dismissToast: (id: number) => void): UndoStack {
  let entries: UndoEntry[] = [];
  // Undos run one at a time: a second one must see the tree the first one reloaded.
  let running: Promise<void> | null = null;

  const dismiss = (entry: UndoEntry): void => {
    if (entry.toastId !== undefined) dismissToast(entry.toastId);
  };

  const run = (entry: UndoEntry): Promise<void> => {
    entries = entries.filter((other) => other !== entry);
    dismiss(entry);
    const start = async (): Promise<void> => entry.run();
    const next: Promise<void> = (running === null ? start() : running.then(start, start)).finally(() => {
      if (running === next) running = null;
    });
    running = next;
    return next;
  };

  return {
    push(entry) {
      entries = [...entries, entry].slice(-UNDO_LIMIT);
      return () => (entries.includes(entry) ? run(entry) : Promise.resolve());
    },
    has: (entry) => entries.includes(entry),
    remove(entry) {
      entries = entries.filter((other) => other !== entry);
      dismiss(entry);
    },
    undoLast() {
      const entry = entries.at(-1);
      return entry === undefined ? null : run(entry);
    },
    dropFor(pageId, cause = "deleted") {
      const stale = entries.filter(
        (entry) => entry.pageId === pageId && !(cause === "restored" && entry.keepOnRestore === true),
      );
      entries = entries.filter((entry) => !stale.includes(entry));
      stale.forEach(dismiss);
    },
    clear() {
      const dropped = entries;
      entries = [];
      dropped.forEach(dismiss);
    },
  };
}

export const undoStack = createUndoStack((id) => toastStore.dismiss(id));
