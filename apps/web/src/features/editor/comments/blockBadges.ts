import type { ThreadId } from "@tn/core/contracts";
import { firstLineBox } from "./firstLine.ts";
import type { Placement } from "./RangeHighlights.tsx";

export const COMMENT_COUNT_ATTR = "data-comment-count";

// One per block: BlockNote's outer wrapper repeats the id under another node type.
export const BLOCK_ELEMENT_SELECTOR = '[data-node-type="blockContainer"][data-id]';

/** The badge's button box; its centre goes on the first line's centre. */
export const BADGE_HEIGHT = 24;

// Room kept for a margin icon inside the root, so it never adds a horizontal scrollbar to a narrow page or peek.
const BADGE_ROOM = 44;

/** Left edge of a margin icon (count or hover), in viewport coordinates, so both sit in one column. */
export const marginLeft = (rootRight: number, blockRight: number): number => Math.min(blockRight, rootRight - BADGE_ROOM);

export interface BadgePosition {
  blockId: string;
  threadIds: ThreadId[];
  /** A closed toggle whose hidden blocks hold some of the threads. */
  holdsHidden: boolean;
  /** Viewport coordinates: top of the badge box, and the block's right edge. */
  top: number;
  right: number;
}

/** blockId of each resolved start -> its threads, ordered by start position, then age. */
export function threadsByBlock(
  placements: ReadonlyMap<ThreadId, Placement>,
  threads: readonly { id: ThreadId; createdAt: string }[],
): ReadonlyMap<string, ThreadId[]> {
  const placed = threads.flatMap(({ id, createdAt }) => {
    const placement = placements.get(id);
    return placement ? [{ id, createdAt, ...placement }] : [];
  });
  placed.sort((a, b) => a.from - b.from || a.createdAt.localeCompare(b.createdAt));
  const blocks = new Map<string, ThreadId[]>();
  for (const { blockId, id } of placed) blocks.set(blockId, [...(blocks.get(blockId) ?? []), id]);
  return blocks;
}

/** Whether two block -> threads maps list the same threads in the same order. */
export function sameBlocks(a: ReadonlyMap<string, ThreadId[]>, b: ReadonlyMap<string, ThreadId[]>): boolean {
  return a.size === b.size && JSON.stringify([...a]) === JSON.stringify([...b]);
}

/** Whether any rendered block has open threads; reads no layout. */
export function hasCommentedBlock(root: ParentNode, blocks: ReadonlyMap<string, ThreadId[]>): boolean {
  for (const element of root.querySelectorAll(BLOCK_ELEMENT_SELECTOR)) {
    if (blocks.has(element.getAttribute("data-id") ?? "")) return true;
  }
  return false;
}

/** The block itself, or the outermost closed toggle that hides it. */
export function visibleBlock(element: HTMLElement): HTMLElement {
  let visible = element;
  for (let group = element.closest(".bn-block-group"); group; group = group.parentElement?.closest(".bn-block-group") ?? null) {
    const frame = group.parentElement?.classList.contains("bn-toggle-slot") ? group.closest(".bn-toggle-frame") : null;
    if (frame?.querySelector(":scope > .bn-toggle-button")?.getAttribute("aria-expanded") !== "false") continue;
    visible = frame.closest<HTMLElement>(BLOCK_ELEMENT_SELECTOR) ?? visible;
  }
  return visible;
}

/** Ids of the blocks whose badge would sit on this one: itself and, for a closed toggle, those it hides. */
export function hostedIds(block: HTMLElement): string[] {
  return [block, ...block.querySelectorAll<HTMLElement>(BLOCK_ELEMENT_SELECTOR)]
    .filter((element) => visibleBlock(element) === block)
    .map((element) => element.getAttribute("data-id") ?? "");
}

/**
 * Where to draw the comment badge of each rendered block that has open threads. The badges live outside the
 * editor DOM: ProseMirror redraws a node whose attributes are changed from outside, so the blocks themselves
 * are never touched. Ids in `blocks` that no rendered block carries are ignored.
 */
export function badgePositions(root: ParentNode, blocks: ReadonlyMap<string, ThreadId[]>): BadgePosition[] {
  const positions = new Map<HTMLElement, BadgePosition>();
  for (const element of root.querySelectorAll<HTMLElement>(BLOCK_ELEMENT_SELECTOR)) {
    const threadIds = blocks.get(element.getAttribute("data-id") ?? "");
    if (!threadIds) continue;
    const host = visibleBlock(element);
    const found = positions.get(host);
    if (found) {
      found.threadIds.push(...threadIds);
      found.holdsHidden ||= host !== element;
      continue;
    }
    positions.set(host, {
      blockId: host.getAttribute("data-id") ?? "",
      threadIds: [...threadIds],
      holdsHidden: host !== element,
      top: firstLineBox(host).centerY - BADGE_HEIGHT / 2,
      right: host.getBoundingClientRect().right,
    });
  }
  return [...positions.values()];
}
