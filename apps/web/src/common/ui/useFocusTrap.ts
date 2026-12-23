import { useEffect, useRef, useState, type RefObject } from "react";

export interface FocusTrapOptions {
  onEscape: () => void;
  /** Focused on mount; the first focusable element when omitted. */
  initialFocus?: RefObject<HTMLElement | null>;
}

const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  'input:not([disabled]):not([type="hidden"])',
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

// Only the topmost trap acts, so stacked dialogs never fight over focus.
const stack: symbol[] = [];

function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)];
}

/** Wraps Tab at either end of `root`; moves inside it keep the browser's own order. */
function cycleTab(event: KeyboardEvent, root: HTMLElement): void {
  const items = focusables(root);
  const index = items.findIndex((item) => item === document.activeElement);
  const edge = event.shiftKey ? 0 : items.length - 1;
  if (index >= 0 && index !== edge) return;
  event.preventDefault();
  items.at(event.shiftKey ? -1 : 0)?.focus();
}

/** Modal focus: initial focus, Tab cycling, Escape, and focus restored to the opener on unmount. */
export function useFocusTrap(ref: RefObject<HTMLElement | null>, options: FocusTrapOptions): void {
  // Read during the first render, before anything in the dialog takes focus.
  const [returnTo] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null));
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });

  useEffect(() => {
    const id = Symbol("focus-trap");
    stack.push(id);
    const isTop = (): boolean => stack.at(-1) === id;
    const focusFirst = (): void => {
      const root = ref.current;
      if (root !== null) focusables(root)[0]?.focus();
    };
    const initial = latest.current.initialFocus?.current;
    if (initial) initial.focus();
    else if (ref.current?.contains(document.activeElement) !== true) focusFirst();

    const onKey = (event: KeyboardEvent): void => {
      if (!isTop() || event.defaultPrevented) return;
      if (event.key === "Tab" && ref.current !== null) cycleTab(event, ref.current);
      if (event.key !== "Escape") return;
      event.preventDefault();
      latest.current.onEscape();
    };
    const onFocusIn = (event: FocusEvent): void => {
      const target = event.target;
      if (!(target instanceof Node) || ref.current?.contains(target) !== false) return;
      // Deferred: a closing dialog may hand focus to its opener just before it unmounts.
      queueMicrotask(() => {
        if (isTop() && ref.current?.contains(document.activeElement) === false) focusFirst();
      });
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("focusin", onFocusIn);
      stack.splice(stack.indexOf(id), 1);
      if (returnTo?.isConnected === true) returnTo.focus();
    };
  }, [ref, returnTo]);
}
