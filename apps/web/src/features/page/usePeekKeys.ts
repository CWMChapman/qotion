// Row peek keyboard behaviour: row stepping shortcuts, and where focus goes on open, step and close.
import { useEffect, useRef, useState, type RefObject } from "react";
import type { RowId } from "@tn/core/contracts";

const OVERLAYS = '.popover, [role="menu"], [role="dialog"]:not(.peek), [role="alertdialog"], [role="listbox"], .bn-suggestion-menu';

export interface PeekSteps {
  previous?: RowId | undefined;
  next?: RowId | undefined;
  onStep: (rowId: RowId) => void;
  onExpand?: () => void;
}

const STEP_KEYS: Record<string, "previous" | "next"> = { k: "previous", arrowup: "previous", j: "next", arrowdown: "next" };

/** Cmd/Ctrl+Enter, except from a field other than the title (a comment or property editor owns it there). */
function isExpandKey(event: KeyboardEvent): boolean {
  if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return false;
  return !(event.target instanceof Element) || !event.target.matches("input, textarea:not(.peek-title)");
}

/**
 * Which row the key steps to: Cmd/Ctrl+Shift+J/K anywhere; plain J/K with nothing being edited. The arrows step only
 * with nothing focused at all: in the focused panel they scroll it.
 */
function stepFor(event: KeyboardEvent): "previous" | "next" | null {
  const key = event.key.toLowerCase();
  const mod = event.metaKey || event.ctrlKey;
  if (event.altKey || mod !== event.shiftKey) return null;
  if (mod) return key === "j" || key === "k" ? (STEP_KEYS[key] ?? null) : null;
  return isIdle(event.target, key) ? (STEP_KEYS[key] ?? null) : null;
}

/** Nothing is being edited, so a plain key may step rows. */
function isIdle(target: EventTarget | null, key: string): boolean {
  if (target === document.body) return true;
  return !key.startsWith("arrow") && target instanceof Element && target.matches(".peek, .peek-bar button");
}

/** Keyboard in the peek: previous/next row, and Cmd/Ctrl+Enter to open it as a full page. */
export function usePeekKeys(steps: PeekSteps): void {
  const latest = useRef(steps);
  useEffect(() => {
    latest.current = steps;
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || document.querySelector(OVERLAYS) !== null) return;
      if (isExpandKey(event)) {
        event.preventDefault();
        latest.current.onExpand?.();
        return;
      }
      const step = stepFor(event);
      if (step === null) return;
      event.preventDefault();
      const row = latest.current[step];
      if (row !== undefined) latest.current.onStep(row);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

/** The focused element and its fallbacks: a row's OPEN button is hidden again once the pointer leaves. */
function openerCandidates(): HTMLElement[] {
  const opener = document.activeElement;
  if (!(opener instanceof HTMLElement) || opener === document.body) return [];
  const cell = opener.closest(".t-cell")?.querySelector<HTMLElement>("[tabindex], input, button:not(.open-btn)");
  const row = opener.closest(".t-row")?.querySelector<HTMLElement>(".row-handle-btn");
  return [opener, cell, row].filter((el): el is HTMLElement => el !== null && el !== undefined);
}

/**
 * Moves focus into the peek on open (an empty title takes it first; otherwise the panel itself) and gives it
 * back to whatever had it before once the peek closes, unless the user has focused something else.
 */
export function usePeekFocus(rootRef: RefObject<HTMLElement | null>, rowId: RowId): void {
  const [openers] = useState(openerCandidates);

  useEffect(() => {
    const root = rootRef.current;
    if (root !== null && !root.contains(document.activeElement)) root.focus({ preventScroll: true });
    return () => {
      // Still in the document: an effect re-run, not a close.
      if (root === null || root.isConnected) return;
      if (document.activeElement !== null && document.activeElement !== document.body) return;
      for (const el of openers) {
        el.focus({ preventScroll: true });
        if (document.activeElement === el) return;
      }
    };
  }, [rootRef, openers]);

  // Stepping replaces the title and body; focus that was in them stays in the panel.
  useEffect(() => {
    if (document.activeElement === document.body) rootRef.current?.focus({ preventScroll: true });
  }, [rootRef, rowId]);
}
