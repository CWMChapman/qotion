// The comment surfaces of one page body (full page or peek): the page-wide panel, the popover of an inline
// thread, the draft of a new inline comment, and what a `?thread=` link opens.
import { useCallback, useEffect, useRef, useState } from "react";
import { BlockAnchor, CommentId, type PageId, type ThreadId } from "@tn/core/contracts";
import { navigate, useLocation, withQuery } from "../../common/routing/index.ts";
import { toastStore } from "../../common/ui/index.ts";
import type { InlineAnchor, ThreadPopoverProps } from "../comments/index.ts";
import { followThreadLink, type LinkOutcome, type LinkScope } from "./threadLink.ts";

export interface CommentPopover {
  threadIds: readonly ThreadId[];
  getAnchorRect: ThreadPopoverProps["getAnchorRect"];
  commentId?: CommentId | undefined;
}

/** The page discussion thread a link points at. */
export interface LinkedThread {
  threadId: ThreadId;
  commentId?: CommentId | undefined;
  flash: boolean;
}

export interface CommentsPanelState {
  open: boolean;
  /** The block to move to in the editor: the last panel card chosen. */
  selectedBlockId: string | undefined;
  /** The highlight drawn darker. */
  activeThreadId: ThreadId | null;
  popover: CommentPopover | null;
  draft: InlineAnchor | null;
  linked: LinkedThread | null;
  toggle: () => void;
  close: () => void;
  selectBlock: (blockId: BlockAnchor) => void;
  selectThread: (threadId: ThreadId) => void;
  openThreads: (threadIds: ThreadId[], getAnchorRect: CommentPopover["getAnchorRect"]) => void;
  closePopover: () => void;
  commentBlock: (blockId: string) => void;
  commentRange: (anchor: InlineAnchor) => void;
  closeDraft: () => void;
}

type Surfaces = Pick<CommentsPanelState, "open" | "selectedBlockId" | "popover" | "draft" | "linked"> & {
  pageId: PageId;
  selectedThreadId: ThreadId | null;
};

const closed = (pageId: PageId): Surfaces => ({
  pageId,
  open: false,
  selectedBlockId: undefined,
  selectedThreadId: null,
  popover: null,
  draft: null,
  linked: null,
});

const FLASH_MS = 2000;

/** A link that has been dealt with is forgotten, so a reload or a later navigation does not follow it again. */
function dropLinkParams(): void {
  const query = new URLSearchParams(window.location.search);
  if (!query.has("thread") && !query.has("comment")) return;
  navigate(withQuery(window.location.pathname + window.location.search, { thread: undefined, comment: undefined }), {
    replace: true,
  });
}

type Update = (patch: Partial<Surfaces>) => void;

/** Surfaces of the page shown; another page's are gone. Every callback is stable per page. */
function useSurfaces(pageId: PageId): [Surfaces, Update] {
  const [held, setHeld] = useState(() => closed(pageId));
  const update = useCallback<Update>(
    (patch) => setHeld((current) => ({ ...(current.pageId === pageId ? current : closed(pageId)), ...patch })),
    [pageId],
  );
  return [held.pageId === pageId ? held : closed(pageId), update];
}

/** Opens what the `?thread=` of the URL points at. Each navigation, also to the same URL, asks again. */
function useThreadLink(pageId: PageId, links: LinkScope | null, update: Update): void {
  const location = useLocation();
  useEffect(() => {
    if (links === null) return undefined;
    const query = new URLSearchParams(location.search);
    const threadId = query.get("thread");
    if (threadId === null || threadId === "") return undefined;
    const commentId = CommentId.safeParse(query.get("comment")).data;
    const outcome: LinkOutcome = {
      popover: (id, getAnchorRect) =>
        update({ popover: { threadIds: [id], getAnchorRect, commentId }, draft: null, open: false }),
      discussion: (id) => update({ linked: { threadId: id, commentId, flash: true }, open: false }),
      panel: () => update({ open: true, popover: null }),
      missing: () => {
        toastStore.show({ message: "This comment no longer exists" });
        dropLinkParams();
      },
    };
    return followThreadLink({ pageId, threadId, scope: links }, outcome);
  }, [location, pageId, links, update]);
}

function useUnflash(linked: LinkedThread | null, update: Update): void {
  useEffect(() => {
    if (linked?.flash !== true) return undefined;
    const timer = setTimeout(() => {
      update({ linked: { ...linked, flash: false } });
      dropLinkParams();
    }, FLASH_MS);
    return () => clearTimeout(timer);
  }, [linked, update]);
}

/**
 * A row opened over the page keeps the page's query. The `?thread=` this body was following is not the peek's, which
 * would report it as gone, so it leaves the URL. A link that arrives together with the peek stays.
 */
function useLinkHandover(links: LinkScope | null): void {
  const location = useLocation();
  const followed = useRef<string | null>(null);
  useEffect(() => {
    const threadId = new URLSearchParams(location.search).get("thread");
    if (links !== null) {
      followed.current = threadId;
      return;
    }
    if (threadId !== null && threadId === followed.current) dropLinkParams();
    // Handed over once: a later link, followed from the peek, is the peek's.
    followed.current = null;
  }, [location, links]);
}

/** `links` is null while another body owns the URL's `?thread=`. */
export function useCommentsPanel(pageId: PageId, links: LinkScope | null): CommentsPanelState {
  const [surfaces, update] = useSurfaces(pageId);
  useLinkHandover(links);
  useThreadLink(pageId, links, update);
  useUnflash(surfaces.linked, update);

  const toggle = useCallback(() => update({ open: !surfaces.open, selectedThreadId: null }), [surfaces.open, update]);
  const close = useCallback(() => update({ open: false, selectedThreadId: null }), [update]);
  const selectBlock = useCallback((blockId: BlockAnchor) => update({ selectedBlockId: blockId }), [update]);
  const selectThread = useCallback((threadId: ThreadId) => update({ selectedThreadId: threadId }), [update]);
  const openThreads = useCallback<CommentsPanelState["openThreads"]>(
    (threadIds, getAnchorRect) => update({ popover: { threadIds, getAnchorRect }, draft: null }),
    [update],
  );
  const closePopover = useCallback(() => {
    update({ popover: null });
    dropLinkParams();
  }, [update]);
  const commentRange = useCallback((draft: InlineAnchor) => update({ draft, popover: null }), [update]);
  const commentBlock = useCallback(
    (blockId: string) => {
      const parsed = BlockAnchor.safeParse(blockId);
      if (parsed.success) commentRange({ v: 1, kind: "block", blockId: parsed.data });
    },
    [commentRange],
  );
  const closeDraft = useCallback(() => update({ draft: null }), [update]);

  const { open, selectedBlockId, selectedThreadId, popover, draft, linked } = surfaces;
  const activeThreadId = popover?.threadIds[0] ?? selectedThreadId;
  return {
    ...{ open, selectedBlockId, activeThreadId, popover, draft, linked },
    ...{ toggle, close, selectBlock, selectThread, openThreads, closePopover, commentBlock, commentRange, closeDraft },
  };
}
