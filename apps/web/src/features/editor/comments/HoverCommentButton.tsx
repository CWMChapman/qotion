// The hover "Comment" icon in the right margin of the block under the pointer. Desktop only.
import type { ThreadId } from "@tn/core/contracts";
import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { BADGE_HEIGHT, BLOCK_ELEMENT_SELECTOR, hostedIds, marginLeft, visibleBlock } from "./blockBadges.ts";
import { firstLineBox } from "./firstLine.ts";
import "./BlockComments.css";

const DESKTOP = "(min-width: 1024px) and (hover: hover)";

interface Spot {
  blockId: string;
  /** Any of these having threads means a count badge is already here. */
  hosted: string[];
  top: number;
  left: number;
}

/** The innermost visible block on the pointer's row; the margin beside it counts. */
function blockAt(root: Element, clientY: number): HTMLElement | undefined {
  return [...root.querySelectorAll<HTMLElement>(BLOCK_ELEMENT_SELECTOR)].reverse().find((block) => {
    const { top, bottom } = (block.querySelector(".bn-block-content") ?? block).getBoundingClientRect();
    return clientY >= top && clientY < bottom && visibleBlock(block) === block;
  });
}

function spotAt(layer: HTMLElement, root: Element, clientY: number): Spot | null {
  const block = blockAt(root, clientY);
  if (!block) return null;
  const origin = layer.getBoundingClientRect();
  return {
    blockId: block.getAttribute("data-id") ?? "",
    hosted: hostedIds(block),
    top: firstLineBox(block).centerY - BADGE_HEIGHT / 2 - origin.top,
    left: marginLeft(root.getBoundingClientRect().right, block.getBoundingClientRect().right) - origin.left,
  };
}

export interface HoverCommentButtonProps {
  /** blockId -> open threads; a block already showing a count gets no second icon. */
  commented: ReadonlyMap<string, ThreadId[]>;
  onComment: (blockId: string) => void;
}

export function HoverCommentButton({ commented, onComment }: HoverCommentButtonProps): ReactElement {
  const layerRef = useRef<HTMLDivElement>(null);
  const [spot, setSpot] = useState<Spot | null>(null);

  useEffect(() => {
    const layer = layerRef.current;
    const root = layer?.closest(".collab-editor");
    if (!layer || !root) return undefined;
    const move = (event: Event): void => {
      if (!(event instanceof MouseEvent) || (event.target instanceof Node && layer.contains(event.target))) return;
      const desktop = typeof window.matchMedia === "function" && window.matchMedia(DESKTOP).matches;
      const next = desktop ? spotAt(layer, root, event.clientY) : null;
      setSpot((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    };
    const hide = (): void => setSpot(null);
    root.addEventListener("mousemove", move);
    root.addEventListener("mouseleave", hide);
    root.addEventListener("keydown", hide);
    return () => {
      root.removeEventListener("mousemove", move);
      root.removeEventListener("mouseleave", hide);
      root.removeEventListener("keydown", hide);
    };
  }, []);

  return (
    <div ref={layerRef} className="comment-badges" contentEditable={false}>
      {spot && !spot.hosted.some((id) => commented.has(id)) && (
        <button
          type="button"
          className="comment-badges__badge comment-badges__badge--hover"
          style={{ top: spot.top, left: spot.left }}
          aria-label="Comment on block"
          title="Comment"
          // The press must not drop the selected words it is about to quote.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onComment(spot.blockId)}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
            <path d="M2.5 3.5h11v8h-6l-3 2.5v-2.5h-2z" strokeLinejoin="round" />
          </svg>
        </button>
      )}
    </div>
  );
}
