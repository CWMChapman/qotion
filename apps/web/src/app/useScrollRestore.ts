// Scroll position per history entry: Back/Forward restores it, a new page starts at the top.
import { useEffect, useLayoutEffect, useRef } from "react";
import type { RefObject } from "react";
import { onBeforeNavigate, useLocation } from "../common/routing/index.ts";
import type { NavigationAction } from "../common/routing/index.ts";

const RESTORE_MS = 1000;
const USER_INPUT = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

interface Entry {
  pathname: string;
  key: string;
  action: NavigationAction;
}

export type ScrollPlan = { kind: "keep" } | { kind: "top" } | { kind: "restore"; top: number };

/** Only a change of page moves the scroller; `?peek` / `?v` keep the position. */
export function scrollPlan(previous: Entry | null, next: Entry, saved: ReadonlyMap<string, number>): ScrollPlan {
  if (previous === null || previous.pathname === next.pathname) return { kind: "keep" };
  const top = next.action === "pop" ? saved.get(next.key) : undefined;
  return top === undefined ? { kind: "top" } : { kind: "restore", top };
}

/** Sets `scrollTop` each frame until the content is tall enough for it, the user acts, or 1s passes. */
export function restoreScroll(el: HTMLElement, top: number, onDone: () => void): () => void {
  const deadline = performance.now() + RESTORE_MS;
  let frame = 0;
  const stop = (): void => {
    cancelAnimationFrame(frame);
    for (const type of USER_INPUT) window.removeEventListener(type, stop, true);
    onDone();
  };
  const step = (): void => {
    el.scrollTop = top;
    if (el.scrollHeight - el.clientHeight >= top || performance.now() >= deadline) stop();
    else frame = requestAnimationFrame(step);
  };
  for (const type of USER_INPUT) window.addEventListener(type, stop, true);
  step();
  return stop;
}

/** Keeps the scroll position of `scrollerRef` per history entry. */
export function useScrollRestore(scrollerRef: RefObject<HTMLElement | null>): void {
  const { pathname, key, action } = useLocation();
  const saved = useRef(new Map<string, number>());
  const entry = useRef<Entry | null>(null);
  const restoring = useRef(false);

  useEffect(() => {
    const el = scrollerRef.current;
    if (el === null) return;
    let frame = 0;
    const save = (): void => {
      // While restoring, the clamped position is not the user's.
      if (entry.current !== null && !restoring.current) saved.current.set(entry.current.key, el.scrollTop);
    };
    const onScroll = (): void => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(save);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    const unsubscribe = onBeforeNavigate(save);
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("scroll", onScroll);
      unsubscribe();
    };
  }, [scrollerRef]);

  const stopRestore = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    const el = scrollerRef.current;
    const next = { pathname, key, action };
    const plan = scrollPlan(entry.current, next, saved.current);
    entry.current = next;
    if (el === null) return;
    if (plan.kind === "keep") {
      saved.current.set(key, el.scrollTop);
      return;
    }
    stopRestore.current?.();
    if (plan.kind === "top") {
      el.scrollTop = 0;
      return;
    }
    restoring.current = true;
    stopRestore.current = restoreScroll(el, plan.top, () => {
      restoring.current = false;
    });
  }, [scrollerRef, pathname, key, action]);

  useEffect(() => () => stopRestore.current?.(), []);
}
