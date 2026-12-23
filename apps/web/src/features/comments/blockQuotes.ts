// The quote line of an inline thread. A range keeps its own; a block's is read from the rendered page and never
// stored.
import { useEffect, useMemo, useState } from "react";
import type { Thread, ThreadId } from "@tn/core/contracts";
import { quoteForDisplay } from "@tn/core/domain";
import { knownAnchor } from "./types.ts";

const ROOT_SELECTOR = ".page-body .bn-editor";
export interface BlockQuotes {
  /** First line of text of each block that has some. */
  quotes: Readonly<Record<string, string>>;
  /** Ids that are not on the rendered page; empty until an editor shows the page's content. */
  missing: readonly string[];
}

const NONE: BlockQuotes = { quotes: {}, missing: [] };

/**
 * The editor mounts before its document has synced, and then holds only BlockNote's empty placeholder
 * paragraph (id `initialBlockId`). Nothing can be called missing until something else is there.
 */
function hasContent(root: Element): boolean {
  return [...root.querySelectorAll("[data-node-type][data-id]")].some(
    (block) => block.getAttribute("data-id") !== "initialBlockId" || (block.textContent?.trim() ?? "") !== "",
  );
}

/** A block's own inline content; a nested child's is not part of it. */
function inlineContentOf(block: Element, id: string): Element | undefined {
  return [...block.querySelectorAll(".bn-inline-content")].find((el) => el.closest("[data-id]")?.getAttribute("data-id") === id);
}

/** The text as `quoteForDisplay` shows it: mentions as "@…", hard breaks as spaces, no editor widgets. */
function displayText(node: Node): string {
  if (node instanceof Text) return node.data;
  if (!(node instanceof Element) || node.matches(".ProseMirror-widget, .ProseMirror-trailingBreak")) return "";
  if (node.matches('[data-inline-content-type="mention"], [data-inline-content-type="pageMention"], [data-inline-content-type="dateMention"]')) return "@…";
  if (node.tagName === "BR") return " ";
  return [...node.childNodes].map(displayText).join("");
}

function readQuotes(roots: readonly Element[], ids: readonly string[]): BlockQuotes {
  const quotes: Record<string, string> = {};
  const missing: string[] = [];
  const loaded = roots.some(hasContent);
  for (const id of ids) {
    const selector = `[data-node-type][data-id="${CSS.escape(id)}"]`;
    const blocks = roots.map((root) => root.querySelector(selector)).filter((block) => block !== null);
    if (blocks.length === 0 && loaded) missing.push(id);
    for (const block of blocks) {
      const content = inlineContentOf(block, id);
      const text = content === undefined ? "" : displayText(content).trim();
      if (text !== "") quotes[id] = text;
    }
  }
  return { quotes, missing };
}

/** Calls `onChange` at most once a frame while the page editor's content changes. */
function watchEditors(onChange: (roots: readonly Element[]) => void): () => void {
  let roots: Element[] = [];
  let frame = 0;
  const schedule = () => {
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      onChange(roots);
    });
  };
  const content = new MutationObserver(schedule);
  const attach = () => {
    content.disconnect();
    roots = [...document.querySelectorAll(ROOT_SELECTOR)];
    for (const root of roots) content.observe(root, { subtree: true, childList: true, characterData: true });
    onChange(roots);
  };
  // The editor may mount (or remount) after the threads load; this check costs nothing while it is in place.
  const mounts = new MutationObserver(() => {
    if (roots.length === 0 || roots.some((root) => !root.isConnected)) attach();
  });
  mounts.observe(document.body, { subtree: true, childList: true });
  attach();
  return () => {
    mounts.disconnect();
    content.disconnect();
    cancelAnimationFrame(frame);
  };
}

function useRenderedBlocks(ids: readonly string[]): BlockQuotes {
  const [found, setFound] = useState(NONE);
  const key = ids.join(" ");
  useEffect(() => {
    if (key === "") return undefined;
    const wanted = key.split(" ");
    return watchEditors((roots) => {
      const next = readQuotes(roots, wanted);
      setFound((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next));
    });
  }, [key]);
  return found;
}

export interface ThreadQuotes {
  /** Display quote by thread id; page threads, deleted blocks and blocks without text have none. */
  quotes: Readonly<Partial<Record<ThreadId, string>>>;
  /** Block threads whose block is no longer on the page. */
  blockDeleted: ReadonlySet<ThreadId>;
}

export function threadQuotes(threads: readonly Thread[], blocks: BlockQuotes): ThreadQuotes {
  const quotes: Partial<Record<ThreadId, string>> = {};
  const blockDeleted = new Set<ThreadId>();
  for (const thread of threads) {
    const anchor = knownAnchor(thread);
    if (anchor.kind === "range") quotes[thread.id] = quoteForDisplay(anchor.quote);
    if (anchor.kind !== "block") continue;
    if (blocks.missing.includes(anchor.blockId)) blockDeleted.add(thread.id);
    else if (blocks.quotes[anchor.blockId] !== undefined) quotes[thread.id] = blocks.quotes[anchor.blockId];
  }
  return { quotes, blockDeleted };
}

export function useThreadQuotes(threads: readonly Thread[]): ThreadQuotes {
  const ids = threads.flatMap((thread) => {
    const anchor = knownAnchor(thread);
    return anchor.kind === "block" ? [anchor.blockId] : [];
  });
  const blocks = useRenderedBlocks([...new Set(ids)]);
  return useMemo(() => threadQuotes(threads, blocks), [threads, blocks]);
}
