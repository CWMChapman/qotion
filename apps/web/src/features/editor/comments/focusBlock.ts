import { FOCUS_CLASS, FOCUS_HIGHLIGHT_MS, highlightOverlay } from "./highlightOverlay.ts";

export { FOCUS_CLASS, FOCUS_HIGHLIGHT_MS };
// Same shape the server accepts for block anchors (contracts BlockAnchor).
export const BLOCK_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** The part of the BlockNote editor focusBlock uses. */
export interface FocusableEditor {
  getBlock(blockId: string): unknown;
  setTextCursorPosition(blockId: string, placement: "start"): void;
  readonly domElement: HTMLElement | undefined;
}

// Compares attributes instead of interpolating the id into a selector.
function findBlockElement(root: HTMLElement | undefined, blockId: string): HTMLElement | undefined {
  if (root === undefined) return undefined;
  return Array.from(root.querySelectorAll<HTMLElement>("[data-id]")).find(
    (element) => element.getAttribute("data-id") === blockId,
  );
}

/**
 * Moves the cursor to a block, scrolls it into view and highlights it briefly. Once the block is focused,
 * returns the function that removes the highlight; returns undefined when the block is not in the document yet
 * (or the id is malformed), so callers can retry.
 */
export function focusBlock(editor: FocusableEditor, blockId: string): (() => void) | undefined {
  if (!BLOCK_ID_PATTERN.test(blockId)) return undefined;
  if (editor.getBlock(blockId) === undefined) return undefined;
  editor.setTextCursorPosition(blockId, "start");
  const element = findBlockElement(editor.domElement, blockId);
  if (element === undefined) return undefined;
  element.scrollIntoView({ block: "center" });
  return highlightOverlay(() => findBlockElement(editor.domElement, blockId), { ms: FOCUS_HIGHLIGHT_MS });
}
