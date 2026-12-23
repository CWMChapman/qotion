import { useBlockNoteEditor } from "@blocknote/react";
import { useEffect } from "react";
import { editorSchema } from "../schema.ts";
import { BLOCK_ID_PATTERN, focusBlock } from "./focusBlock.ts";

/** Retry cadence and budget while a commented block is still loading (the doc syncs after mount). */
export const FOCUS_RETRY_MS = 100;
export const FOCUS_RETRY_LIMIT = 50;

export interface BlockFocusProps {
  blockId: string | undefined;
}

/**
 * Focuses a block once it exists in the document, e.g. when opened from a comment. The doc may load after
 * mount, so this retries on a bounded timer that stops on success, on the budget, or on unmount.
 * Must render inside BlockNoteView.
 */
export function BlockFocus({ blockId }: BlockFocusProps): null {
  const editor = useBlockNoteEditor(editorSchema);
  useEffect(() => {
    if (blockId === undefined || !BLOCK_ID_PATTERN.test(blockId)) return undefined;
    let attempts = 0;
    let done = false;
    let removeHighlight: (() => void) | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    const stop = (): void => {
      done = true;
      if (timer !== undefined) clearInterval(timer);
      timer = undefined;
    };
    const attempt = (): void => {
      attempts += 1;
      removeHighlight = focusBlock(editor, blockId);
      if (removeHighlight !== undefined || attempts >= FOCUS_RETRY_LIMIT) stop();
    };
    attempt();
    if (!done) timer = setInterval(attempt, FOCUS_RETRY_MS);
    return () => {
      stop();
      removeHighlight?.();
    };
  }, [editor, blockId]);
  return null;
}
