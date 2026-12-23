// What a finger selected, held on to while the browser or ProseMirror tries to drop it.
import { useEditorChange, useEditorSelectionChange } from "@blocknote/react";
import { useCallback, useEffect, useRef } from "react";
import type { InlineAnchor } from "./comments/anchors/resolve.ts";
import { selectedRange } from "./comments/startComment.ts";
import type { editorSchema } from "./schema.ts";

type Editor = typeof editorSchema.BlockNoteEditor;

/** ProseMirror's DOM reader, not in its types; `flush` takes the browser's selection into the state now. */
function flushSelection(view: object | undefined): void {
  const reader: unknown = view && Reflect.get(view, "domObserver");
  if (typeof reader !== "object" || reader === null) return;
  const flush: unknown = Reflect.get(reader, "flush");
  if (typeof flush === "function") Reflect.apply(flush, reader, []);
}

/** A focus this long after a touch comes from that touch. */
const TOUCH_MS = 1500;

/**
 * A long press on a blurred editor focuses it and selects a word, and 20 ms later ProseMirror's focus handler puts
 * its old caret back over the word. Reading the selection as the focus arrives makes that handler find nothing to do.
 */
export function useKeepTouchSelection(editor: Editor): void {
  useEffect(() => {
    let touched = 0;
    const own = (target: EventTarget | null): boolean => target instanceof Node && editor.domElement?.contains(target) === true;
    const onTouch = (event: Event): void => {
      if (own(event.target)) touched = Date.now();
    };
    const onFocus = (event: FocusEvent): void => {
      const selection = window.getSelection();
      if (!own(event.target) || Date.now() - touched > TOUCH_MS || selection === null || selection.isCollapsed) return;
      if (own(selection.anchorNode)) flushSelection(editor.prosemirrorView);
    };
    document.addEventListener("touchstart", onTouch, true);
    document.addEventListener("touchend", onTouch, true);
    // Bubbling to the document, so ProseMirror's own focus handler has run.
    document.addEventListener("focusin", onFocus);
    return () => {
      document.removeEventListener("touchstart", onTouch, true);
      document.removeEventListener("touchend", onTouch, true);
      document.removeEventListener("focusin", onFocus);
    };
  }, [editor]);
}

/**
 * The selected words as a range anchor. A selection the browser dropped on its own (the caret left at one of its
 * ends) still counts; a touch or key in the editor, or an edit, forgets it.
 */
export function useLastRange(editor: Editor): () => InlineAnchor | null {
  const last = useRef<{ anchor: InlineAnchor; from: number; to: number } | null>(null);
  const forget = useCallback(() => {
    last.current = null;
  }, []);
  useEditorChange(forget, editor);
  useEditorSelectionChange(() => {
    const { selection } = editor.prosemirrorState;
    if (selection.empty) return;
    const anchor = selectedRange(editor);
    last.current = anchor && { anchor, from: selection.from, to: selection.to };
  }, editor);
  useEffect(() => {
    const onInput = (event: Event): void => {
      if (event.target instanceof Node && editor.domElement?.contains(event.target)) forget();
    };
    document.addEventListener("touchstart", onInput, true);
    document.addEventListener("mousedown", onInput, true);
    document.addEventListener("keydown", onInput, true);
    return () => {
      document.removeEventListener("touchstart", onInput, true);
      document.removeEventListener("mousedown", onInput, true);
      document.removeEventListener("keydown", onInput, true);
    };
  }, [editor, forget]);
  return useCallback(() => {
    const now = selectedRange(editor);
    const { selection } = editor.prosemirrorState;
    const held = last.current;
    if (now !== null || held === null || !selection.empty) return now;
    return selection.from === held.from || selection.from === held.to ? held.anchor : null;
  }, [editor]);
}
