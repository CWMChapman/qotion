// The inline comments of one page body: highlights, margin counts and the hover icon.
import type { ThreadId } from "@tn/core/contracts";
import { useBlockNoteEditor } from "@blocknote/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { ReactElement } from "react";
import type { Awareness } from "y-protocols/awareness";
import type * as Y from "yjs";
import type { InlineThread } from "../../comments/index.ts";
import { editorSchema } from "../schema.ts";
import type { InlineAnchor } from "./anchors/resolve.ts";
import { sameBlocks, threadsByBlock } from "./blockBadges.ts";
import { CommentBadges } from "./CommentBadges.tsx";
import { HoverCommentButton } from "./HoverCommentButton.tsx";
import type { OpenThreads } from "./rangeChannel.ts";
import { RangeHighlights, type Placement } from "./RangeHighlights.tsx";
import { selectedRange } from "./startComment.ts";

export interface CommentLayerProps {
  doc: Y.Doc;
  awareness: Awareness;
  threads: readonly InlineThread[];
  /** Left out, a clicked thread stays marked until the next press elsewhere. */
  activeThreadId?: ThreadId | null | undefined;
  draftAnchor?: InlineAnchor | null | undefined;
  onOpenThreads?: OpenThreads | undefined;
  onCommentBlock?: ((blockId: string) => void) | undefined;
  onCommentRange?: ((anchor: InlineAnchor) => void) | undefined;
}

function useClickedThread(onOpenThreads: OpenThreads | undefined): [ThreadId | null, OpenThreads] {
  const [clicked, setClicked] = useState<ThreadId | null>(null);
  useEffect(() => {
    if (clicked === null) return undefined;
    const clear = (event: PointerEvent): void => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target?.closest("[data-thread-ids], .comment-badges")) setClicked(null);
    };
    window.addEventListener("pointerdown", clear, true);
    return () => window.removeEventListener("pointerdown", clear, true);
  }, [clicked]);
  const open = useCallback<OpenThreads>(
    (ids, getAnchorRect) => {
      setClicked(ids[0] ?? null);
      onOpenThreads?.(ids, getAnchorRect);
    },
    [onOpenThreads],
  );
  return [clicked, open];
}

/** Keeps the previous map while its content is unchanged: typing moves placements, and each new map re-observes. */
function useStableBlocks(next: ReadonlyMap<string, ThreadId[]>): ReadonlyMap<string, ThreadId[]> {
  const [kept, setKept] = useState(next);
  if (sameBlocks(kept, next)) return kept;
  setKept(next);
  return next;
}

/** Must render inside BlockNoteView. */
export function CommentLayer(props: CommentLayerProps): ReactElement {
  const { doc, awareness, threads, draftAnchor, onCommentBlock } = props;
  const editor = useBlockNoteEditor(editorSchema);
  /** The hover icon comments on the words selected in its block, else on the block. */
  const commentAt = (blockId: string): void => {
    const range = props.onCommentRange === undefined ? null : selectedRange(editor);
    if (range?.blockId === blockId) props.onCommentRange?.(range);
    else onCommentBlock?.(blockId);
  };
  const [clicked, open] = useClickedThread(props.onOpenThreads);
  const [placements, setPlacements] = useState<ReadonlyMap<ThreadId, Placement>>(new Map());
  const placed = useMemo(() => threadsByBlock(placements, threads), [placements, threads]);
  const blocks = useStableBlocks(placed);
  return (
    <>
      <RangeHighlights
        doc={doc}
        awareness={awareness}
        threads={threads}
        activeThreadId={props.activeThreadId === undefined ? clicked : props.activeThreadId}
        draftAnchor={draftAnchor}
        onOpenThreads={open}
        onPlaced={setPlacements}
      />
      <CommentBadges blocks={blocks} onOpenThreads={open} />
      {onCommentBlock && <HoverCommentButton commented={blocks} onComment={commentAt} />}
    </>
  );
}
