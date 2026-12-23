import { useEffect, useRef } from "react";
import type { BlockAnchor, PageId, ThreadId, UserId } from "@tn/core/contracts";
import { commentsStore } from "../useStore.ts";
import { Composer, type ComposerProps } from "./Composer.tsx";

export interface ComposeSectionProps {
  target: { pageId: PageId; userId: UserId; blockId: BlockAnchor | undefined };
  /** Focus the page composer on open; the block composer always takes focus. */
  autoFocus: boolean;
  /** The phone sheet keeps the composer at its bottom edge. */
  docked?: boolean;
  nameOf: (id: UserId) => string;
  mentions: ComposerProps["mentions"];
  onDone: () => void;
}

/** A new thread lands at the end of its section, often below the fold of a long drawer. */
function showThread(threadId: ThreadId): void {
  requestAnimationFrame(() => {
    document.querySelector(`.comments-panel [data-thread-id="${threadId}"]`)?.scrollIntoView({ block: "nearest" });
  });
}

/** The open-tab composer: anchored to the chosen block, else page-level. */
export function ComposeSection({ target, autoFocus, docked, nameOf, mentions, onDone }: ComposeSectionProps) {
  const { pageId, userId, blockId } = target;
  const draftKey = `${userId}.${pageId}.${blockId ?? "page"}`;
  const label = blockId === undefined ? "Comment on this page" : "Comment on this block";
  const shownKey = useRef(draftKey);
  useEffect(() => {
    shownKey.current = draftKey;
  }, [draftKey]);
  return (
    <section key={draftKey} className="comments-panel__compose" aria-label={label}>
      <Composer
        placeholder={label}
        submitLabel="Comment"
        start={{ draftKey, docked, autoFocus: blockId !== undefined || autoFocus }}
        nameOf={nameOf}
        mentions={mentions}
        onSubmit={async (body) => {
          const sent = await commentsStore.actions.createThread({ blockId, body, onShown: showThread });
          // The block composer closes only once the comment is saved: a failed one keeps its text.
          if (sent && blockId !== undefined && shownKey.current === draftKey) onDone();
          return sent;
        }}
        onCancel={blockId === undefined ? undefined : onDone}
      />
    </section>
  );
}
