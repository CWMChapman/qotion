import { useEffect, useRef } from "react";

interface Header {
  el: HTMLElement;
  /** The translation currently applied to `el`. */
  offset: number;
  /** Ancestors that can scroll vertically, nearest first. `.table-scroll` only scrolls sideways. */
  scrollers: HTMLElement[];
  /** Selector of the sideways-only scroller around the header, which is not a vertical one. */
  skip: string;
}

// Shared by all mounted headers (one per group), so a frame does every layout read before any write.
const headers = new Set<Header>();
let frame = 0;

function scrollAncestors(el: HTMLElement, skip: string): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (let p = el.parentElement; p !== null; p = p.parentElement) {
    if (p.matches(skip)) continue;
    const overflow = getComputedStyle(p).overflowY;
    if (overflow === "auto" || overflow === "scroll") out.push(p);
  }
  return out;
}

/** How far down `header` must move to stay under the page scroller's top edge without leaving its table (or board column). */
function offsetFor({ el, offset, scrollers }: Header): number {
  const table = el.parentElement;
  if (table === null) return 0;
  const box = el.getBoundingClientRect();
  const natural = box.top - offset;
  const room = table.getBoundingClientRect().bottom - box.height - natural;
  const edge = scrollers.find((p) => p.scrollHeight > p.clientHeight)?.getBoundingClientRect().top ?? 0;
  return Math.max(0, Math.min(edge - natural, room));
}

function placeAll(): void {
  frame = 0;
  const next = [...headers].map((header) => ({ header, offset: offsetFor(header) }));
  for (const { header, offset } of next) {
    header.offset = offset;
    header.el.style.transform = offset === 0 ? "" : `translateY(${offset}px)`;
  }
}

function schedule(): void {
  if (frame === 0) frame = requestAnimationFrame(placeAll);
}

function onWindowResize(): void {
  for (const header of headers) header.scrollers = scrollAncestors(header.el, header.skip);
  schedule();
}

function register(header: Header): () => void {
  if (headers.size === 0) {
    document.addEventListener("scroll", schedule, { capture: true, passive: true });
    window.addEventListener("resize", onWindowResize);
  }
  headers.add(header);
  schedule();
  return () => {
    headers.delete(header);
    if (headers.size > 0) return;
    document.removeEventListener("scroll", schedule, { capture: true });
    window.removeEventListener("resize", onWindowResize);
    cancelAnimationFrame(frame);
    frame = 0;
  };
}

/**
 * Keeps a header on screen while the page scrolls, until its parent ends. CSS `position: sticky` cannot: the
 * horizontal scroller (`skip`) is itself a scroll container, so sticky would stick to it and never move.
 */
export function stickHeader(el: HTMLElement, skip: string): () => void {
  const unregister = register({ el, offset: 0, scrollers: scrollAncestors(el, skip), skip });
  // The parent can shrink without any scroll (filter, delete, collapse), which must pull the header back.
  const observer = typeof ResizeObserver === "undefined" || el.parentElement === null ? null : new ResizeObserver(schedule);
  if (el.parentElement !== null) observer?.observe(el.parentElement);
  return () => {
    observer?.disconnect();
    unregister();
    el.style.transform = "";
  };
}

/** `stickHeader` for a table header. */
export function useStickyHeader() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => (ref.current === null ? undefined : stickHeader(ref.current, ".table-scroll")), []);
  return ref;
}
