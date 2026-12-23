import type { KeyboardEvent } from "react";

export interface KeyboardList {
  items: Array<() => void>;
  highlighted: number;
  setActive: (index: number) => void;
}

/** Arrow keys move the highlight through a picker's list and Enter acts on it. */
export function onListKey(e: KeyboardEvent, { items, highlighted, setActive }: KeyboardList): void {
  // Keys pressed while an IME is composing belong to the IME.
  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
  if (e.key === "ArrowDown") setActive(Math.max(Math.min(highlighted + 1, items.length - 1), 0));
  if (e.key === "ArrowUp") setActive(Math.max(highlighted - 1, 0));
  if (e.key === "Enter") items[highlighted]?.();
}
