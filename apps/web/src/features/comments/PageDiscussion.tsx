import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { CommentId, PageId, Thread, ThreadId } from "@tn/core/contracts";
import { useIsMobile } from "../../common/layout/useIsMobile.ts";
import { Sheet } from "../../common/ui/Sheet.tsx";
import { Composer } from "./components/Composer.tsx";
import { ThreadView } from "./components/ThreadView.tsx";
import { clientKey } from "./clientKeys.ts";
import { clearPageCommentRequest, requestedPageComment, subscribePageCommentRequest } from "./discussionRequest.ts";
import { type SharedThreadProps, useThreadData } from "./threadProps.ts";
import { knownAnchor } from "./types.ts";
import { commentsStore, useCommentsStore } from "./useStore.ts";
import "./PageDiscussion.css";

export interface PageDiscussionProps {
  pageId: PageId;
  /** A row page shows the section even with no discussion; other pages wait for "Add comment". */
  always: boolean;
  /** A page in Trash. */
  readOnly: boolean;
  /** A phone starts with the new-comment sheet up: its folded row was tapped. */
  compose?: boolean;
  /** The thread (and comment) a link points at. */
  linked?: { threadId: ThreadId; commentId?: CommentId | undefined; flash: boolean } | null;
}

const LABEL = "Add a comment";

/** Open page-level discussions that still have text, oldest first. */
function pageThreads(threads: readonly Thread[]): Thread[] {
  return threads
    .filter((t) => t.resolvedAt === null && knownAnchor(t).kind === "page" && t.comments.some((c) => c.deletedAt === null))
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}

/** Non-zero once "Add comment" was used on this page. */
function useAddRequest(pageId: PageId): number {
  const requested = useSyncExternalStore(subscribePageCommentRequest, requestedPageComment);
  useEffect(() => () => clearPageCommentRequest(pageId), [pageId]);
  return requested?.pageId === pageId ? requested.seq : 0;
}

interface NewDiscussionProps {
  pageId: PageId;
  shared: SharedThreadProps;
  /** Non-zero once the title's "Add comment" asked for the box. */
  asked: number;
  track: Track;
  compose?: boolean | undefined;
}

/** The "Add a comment…" row: each post starts a new discussion. A phone types in a sheet. */
function NewDiscussion({ pageId, shared, asked, track, compose = false }: NewDiscussionProps) {
  const mobile = useIsMobile();
  const [tapped, setTapped] = useState(compose);
  const [closed, setClosed] = useState(0);
  const sheet = tapped || asked > closed;
  const closeSheet = () => {
    setTapped(false);
    setClosed(asked);
  };
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (asked === 0 || mobile) return;
    const box = row.current?.querySelector("textarea");
    box?.focus();
    box?.scrollIntoView?.({ block: "nearest" });
  }, [asked, mobile]);
  const composer = (inSheet: boolean) => (
    <Composer
      placeholder={LABEL}
      submitLabel="Comment"
      start={{ draftKey: `${shared.userId}.${pageId}.discussion`, compact: !inSheet, docked: inSheet, autoFocus: inSheet }}
      nameOf={shared.nameOf}
      mentions={shared.mentions}
      onSubmit={(body) => {
        closeSheet();
        return track(commentsStore.actions.createThread({ body }));
      }}
    />
  );
  return (
    <div className="page-discussion__new" ref={row}>
      <span className="comments-item__avatar" aria-hidden="true">
        {(shared.self?.name ?? "?").slice(0, 1).toUpperCase()}
      </span>
      {mobile ? (
        <button type="button" className="page-discussion__open" onClick={() => setTapped(true)}>
          {LABEL}…
        </button>
      ) : (
        composer(false)
      )}
      {mobile ? (
        <Sheet open={sheet} onClose={closeSheet} variant="bottom" title={LABEL}>
          <div className="page-discussion__sheet">{composer(true)}</div>
        </Sheet>
      ) : null}
    </div>
  );
}

type Track = (sent: Promise<boolean>) => Promise<boolean>;

/**
 * The error of a write made here. The store has one error for the whole page, so a failed load or a
 * popover's failed reply must not show under the title.
 */
function useOwnError() {
  const error = useCommentsStore((s) => s.error);
  const [own, setOwn] = useState<typeof error>(null);
  const track: Track = async (sent) => {
    const ok = await sent;
    if (!ok) setOwn(commentsStore.getState().error);
    return ok;
  };
  return { error: error === own ? error : null, track };
}

function ErrorRow({ message }: { message: string }) {
  return (
    <p className="page-discussion__error" role="alert">
      {message}
      <button type="button" onClick={() => commentsStore.actions.clearError()}>
        Dismiss
      </button>
    </p>
  );
}

/** The page's own discussions, under its properties or title. Mount with `key={pageId}`. */
export function PageDiscussion({ pageId, always, readOnly, linked, compose }: PageDiscussionProps) {
  // The host's useCommentSummary loads the page and keeps it live.
  const { threads, shared } = useThreadData(pageId, { live: false });
  const { error, track } = useOwnError();
  const asked = useAddRequest(pageId);
  const open = pageThreads(threads);
  const actions: SharedThreadProps["actions"] = {
    ...shared.actions,
    reply: (threadId, body) => track(shared.actions.reply(threadId, body)),
    edit: (commentId, body) => track(shared.actions.edit(commentId, body)),
  };
  if (open.length === 0 && (readOnly || !(always || asked > 0))) return null;
  return (
    <section className="page-discussion" aria-label="Discussions">
      <h2 className="page-discussion__label">Discussions</h2>
      {error === null ? null : <ErrorRow message={error.message} />}
      {open.map((thread) => (
        <ThreadView
          key={clientKey(thread.id)}
          {...shared}
          actions={actions}
          thread={thread}
          readOnly={readOnly}
          highlighted={linked?.threadId === thread.id && linked.flash}
          flashCommentId={linked?.threadId === thread.id ? linked.commentId : undefined}
          discussion
        />
      ))}
      {readOnly ? null : <NewDiscussion pageId={pageId} shared={shared} asked={asked} track={track} compose={compose} />}
      {always ? null : <div className="page-discussion__divider" />}
    </section>
  );
}
