import type { ThreadId } from "@tn/core/contracts";
import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import {
  badgePositions,
  BLOCK_ELEMENT_SELECTOR,
  COMMENT_COUNT_ATTR,
  hasCommentedBlock,
  marginLeft,
  type BadgePosition,
} from "./blockBadges.ts";
import { firstLineBox } from "./firstLine.ts";
import type { OpenThreads } from "./rangeChannel.ts";
import "./BlockComments.css";

export interface CommentBadgesProps {
  /** blockId -> its open inline threads. */
  blocks: ReadonlyMap<string, ThreadId[]>;
  onOpenThreads: OpenThreads;
}

/** Badge positions relative to the layer itself, so they scroll with the page body. */
function measure(layer: HTMLElement, root: Element, blocks: CommentBadgesProps["blocks"]): BadgePosition[] {
  // No commented block rendered: skip the layout reads, this runs on every editor mutation.
  if (!hasCommentedBlock(root, blocks)) return [];
  const origin = layer.getBoundingClientRect();
  const rootRight = root.getBoundingClientRect().right;
  return badgePositions(root, blocks).map((p) => ({
    ...p,
    top: p.top - origin.top,
    right: marginLeft(rootRight, p.right) - origin.left,
  }));
}

function blockElement(layer: HTMLElement | null, blockId: string): Element | undefined {
  const blocks = layer?.closest(".collab-editor")?.querySelectorAll(BLOCK_ELEMENT_SELECTOR) ?? [];
  return [...blocks].find((element) => element.getAttribute("data-id") === blockId);
}

/** Right-margin speech-bubble badges on commented blocks; a click opens the block's threads. */
export function CommentBadges({ blocks, onOpenThreads }: CommentBadgesProps): ReactElement {
  const layerRef = useRef<HTMLDivElement>(null);
  const [badges, setBadges] = useState<BadgePosition[]>([]);

  useEffect(() => {
    const layer = layerRef.current;
    const root = layer?.closest(".collab-editor") ?? layer?.parentElement;
    if (!layer || !root) return undefined;
    // Nothing to place: no observers, so pages without comments pay nothing per keystroke.
    if (blocks.size === 0) return undefined;
    let live = true;
    const update = (): void => {
      if (!live) return;
      const next = measure(layer, root, blocks);
      // Unchanged positions keep the old array, so our own re-render cannot loop through the observer.
      setBadges((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    };
    update();
    // The doc syncs and the editor redraws after mount, so follow the DOM and its size.
    const mutations = new MutationObserver(update);
    mutations.observe(root, { childList: true, subtree: true, characterData: true, attributeFilter: ["aria-expanded"] });
    const resize = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(update);
    resize?.observe(root);
    // Heading fonts change the line boxes.
    void document.fonts?.ready.then(update);
    return () => {
      live = false;
      mutations.disconnect();
      resize?.disconnect();
    };
  }, [blocks]);

  const open = ({ blockId, threadIds, holdsHidden }: BadgePosition): void => {
    const element = blockElement(layerRef.current, blockId);
    if (holdsHidden) element?.querySelector<HTMLElement>(".bn-toggle-button")?.click();
    onOpenThreads(threadIds, () => {
      const current = blockElement(layerRef.current, blockId);
      return current ? firstLineBox(current) : null;
    });
  };

  return (
    <div ref={layerRef} className="comment-badges" contentEditable={false}>
      {(blocks.size === 0 ? [] : badges).map((badge) => (
        <button
          key={badge.blockId}
          type="button"
          className="comment-badges__badge"
          style={{ top: badge.top, left: badge.right }}
          aria-label={`Open comments (${badge.threadIds.length})`}
          data-block-id={badge.blockId}
          {...{ [COMMENT_COUNT_ATTR]: badge.threadIds.length }}
          onClick={() => open(badge)}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
            <path d="M2.5 3.5h11v8h-6l-3 2.5v-2.5h-2z" strokeLinejoin="round" />
          </svg>
          {badge.threadIds.length}
        </button>
      ))}
    </div>
  );
}
