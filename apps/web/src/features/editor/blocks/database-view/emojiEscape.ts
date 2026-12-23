// "/emoji" types a ":" to open BlockNote's emoji picker. Escape closes the picker but leaves that text in
// the block, so remove it here.
import type { DefaultReactSuggestionItem } from "@blocknote/react";
import { itemKey } from "./slashItems.ts";

interface TextBeforeCursor {
  parentOffset: number;
  parent: { textBetween(from: number, to: number): string };
}

export interface EmojiEditor {
  focus(): void;
  transact<T>(run: (tr: { selection: { from: number; $from: TextBeforeCursor }; delete(from: number, to: number): unknown }) => T): T;
}

function removeTrigger(editor: EmojiEditor): void {
  editor.transact((tr) => {
    const { from, $from } = tr.selection;
    const before = $from.parent.textBetween(0, $from.parentOffset);
    const trigger = /:[^\s:]*$/.exec(before);
    if (trigger !== null) tr.delete(from - trigger[0].length, from);
  });
}

/** Watches keys until the picker is closed: by Escape (clean up) or by anything else (stop watching). */
function watchEscape(editor: EmojiEditor): void {
  let seen = false;
  const stop = (): void => {
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("mousedown", stop, true);
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    const open = document.querySelector(".bn-suggestion-decorator") !== null;
    seen ||= open;
    // Once the picker has closed, Escape belongs to someone else and must not remove text.
    if (!open) {
      if (seen) stop();
      return;
    }
    if (event.key === "Escape") {
      stop();
      removeTrigger(editor);
      // The picker holds the focus; hand it back once it has closed.
      setTimeout(() => editor.focus(), 0);
    }
  };
  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("mousedown", stop, true);
}

export function withEmojiCleanup(items: DefaultReactSuggestionItem[], editor: EmojiEditor): DefaultReactSuggestionItem[] {
  return items.map((item) => {
    if (itemKey(item) !== "emoji") return item;
    return {
      ...item,
      onItemClick: () => {
        item.onItemClick();
        watchEscape(editor);
      },
    };
  });
}
