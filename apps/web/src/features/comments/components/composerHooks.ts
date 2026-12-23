import { useEffect, useLayoutEffect, useRef, useState, type RefObject, type SyntheticEvent } from "react";
import type { UserId } from "@tn/core/contracts";
import { useIsMobile } from "../../../common/layout/useIsMobile.ts";
import type { ComposerStart } from "./composerStart.ts";
import { type Draft, draftFromSpans, emptyDraft, snapCaret } from "./composerText.ts";
import { loadDraft, saveDraft } from "./drafts.ts";

/** The composer's text: restored from the stored draft or spans, saved on every change. */
export function useDraft(start: ComposerStart | undefined, nameOf: (userId: UserId) => string) {
  const { spans, draftKey } = start ?? {};
  const [draft, setDraft] = useState<Draft>(() => {
    const kept = draftKey === undefined ? null : loadDraft(draftKey);
    if (kept !== null) return kept;
    return spans === undefined ? emptyDraft() : draftFromSpans(spans, nameOf);
  });
  useEffect(() => {
    if (draftKey !== undefined) saveDraft(draftKey, draft);
  }, [draftKey, draft]);
  return [draft, setDraft] as const;
}

export function useAutoFocus(autoFocus: boolean) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const box = ref.current;
    if (!autoFocus || box === null) return;
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
  }, [autoFocus]);
  return ref;
}

/** The caret as state, kept out of mention tokens; `moveCaret` also moves it in the box. */
export function useCaret(ref: RefObject<HTMLTextAreaElement | null>, draft: Draft) {
  const [caret, setCaret] = useState(draft.text.length);
  const pending = useRef<number | null>(null);
  // A changed value drops the browser's caret at the end, so it is put back after the render.
  useLayoutEffect(() => {
    if (pending.current === null) return;
    ref.current?.setSelectionRange(pending.current, pending.current);
    pending.current = null;
  });
  function moveCaret(next: number) {
    pending.current = next;
    setCaret(next);
  }
  function onSelect(event: SyntheticEvent<HTMLTextAreaElement>) {
    const box = event.currentTarget;
    const { selectionStart, selectionEnd } = box;
    if (selectionStart !== selectionEnd || box.value !== draft.text) return;
    const snapped = snapCaret(draft, { from: caret, to: selectionStart });
    if (snapped !== selectionStart) box.setSelectionRange(snapped, snapped);
    setCaret(snapped);
  }
  return { caret, setCaret, moveCaret, onSelect };
}

/** The box is as tall as its text; CSS caps it and then it scrolls. */
export function useAutoGrow(ref: RefObject<HTMLTextAreaElement | null>, text: string) {
  useLayoutEffect(() => {
    const box = ref.current;
    if (box === null) return;
    box.style.height = "auto";
    if (box.scrollHeight > 0) box.style.height = `${box.scrollHeight + box.offsetHeight - box.clientHeight}px`;
  }, [ref, text]);
}

/** A phone or any touch screen, where Return has to type a newline. */
export function useTouchInput(): boolean {
  const mobile = useIsMobile();
  return mobile || (typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches);
}
