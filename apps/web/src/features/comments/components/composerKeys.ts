import type { KeyboardEvent } from "react";

export interface ComposerKeys {
  /** The mention list, while it is open. */
  popover: { count: number; move(step: 1 | -1): void; pick(): void; dismiss(): void } | null;
  editing: boolean;
  hasText: boolean;
  /** A touch keyboard has no Shift+Enter: Return is a newline there and only the button submits. */
  enterIsNewline: boolean;
  submit(): void;
  cancel(): void;
  /** Absent for composers that cannot be cancelled. */
  onCancel: (() => void) | undefined;
}

type Key = KeyboardEvent<HTMLTextAreaElement>;

// Escape peels one layer at a time: mention list, edit, focus. Only an empty box lets it reach the panel.
function handleEscape(event: Key, keys: ComposerKeys) {
  if (keys.popover === null && !keys.editing && !keys.hasText) {
    keys.onCancel?.();
    if (keys.onCancel === undefined) return;
  }
  event.preventDefault();
  event.stopPropagation();
  if (keys.popover !== null) keys.popover.dismiss();
  else if (keys.editing) keys.cancel();
  else if (keys.hasText) event.currentTarget.blur();
}

export function handleComposerKey(event: Key, keys: ComposerKeys): void {
  // An input method owns these keys while it composes; Enter only accepts its candidate.
  // 229 is how some browsers still report a key the input method is handling.
  if (event.nativeEvent.isComposing || event.keyCode === 229) return;
  const { popover } = keys;
  if (popover !== null) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      popover.move(event.key === "ArrowDown" ? 1 : -1);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      popover.pick();
      return;
    }
  }
  if (event.key === "Escape") {
    handleEscape(event, keys);
    return;
  }
  if (event.key === "Enter" && !event.shiftKey && !keys.enterIsNewline) {
    event.preventDefault();
    keys.submit();
  }
}
