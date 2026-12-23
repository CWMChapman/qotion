import { Fragment, type MouseEvent, useState } from "react";
import type { CommentBody, CommentId, Thread, ThreadId, UserId } from "@tn/core/contracts";
import { useIsMobile } from "../../../common/layout/useIsMobile.ts";
import { CheckMark, IconReset } from "../../../common/ui/index.ts";
import { useOfflineStore } from "../../offline/index.ts";
import { clientKey } from "../clientKeys.ts";
import { CommentItem } from "./CommentItem.tsx";
import { Composer, type ComposerMentions } from "./Composer.tsx";
import { loadDraft } from "./drafts.ts";
import "./ThreadView.css";

export interface ThreadActions {
  /** Resolves `false` when the send failed. */
  reply(threadId: ThreadId, body: CommentBody): Promise<boolean>;
  edit(commentId: CommentId, body: CommentBody): Promise<boolean>;
  remove(commentId: CommentId): void;
  resolve(threadId: ThreadId, resolved: boolean): void;
  copyLink(threadId: ThreadId, commentId: CommentId): void;
}

/** What the thread hangs on, shown above it. */
export type ThreadContext =
  | { kind: "page" }
  | {
      kind: "inline";
      quote?: string;
      /** "text": the stored quote is gone from the page; "block": the whole block is. */
      orphan: "text" | "block" | null;
      /** Shows the place in the page. */
      onSelect?: () => void;
    };

export interface ThreadViewProps {
  thread: Thread;
  userId: UserId;
  nameOf: (userId: UserId) => string;
  mentions: ComposerMentions;
  self?: { id: UserId; name: string };
  actions: ThreadActions;
  context?: ThreadContext;
  /** A page in Trash. */
  readOnly?: boolean;
  /** A workspace admin or owner may delete other people's comments. */
  canModerate?: boolean;
  highlighted?: boolean;
  /** A tap on the card's surface opens it on its own (the phone's comments sheet). */
  onOpen?: () => void;
  /** The comment of a `?comment=` link. */
  flashCommentId?: CommentId;
  /** The page discussion's layout: long threads fold to the first and last comment, the reply box opens from "Reply". */
  discussion?: boolean;
}

const INTERACTIVE = "button, a, input, textarea, [contenteditable=true], [role=listbox]";

/** A click on the card's own surface, not on a control in it and not the end of a text selection. */
function isCardClick(event: MouseEvent<HTMLElement>): boolean {
  const target = event.target;
  if (!(target instanceof Element) || !event.currentTarget.contains(target)) return false;
  return target.closest(INTERACTIVE) === null && window.getSelection()?.isCollapsed !== false;
}

function ContextLine({ context }: { context: ThreadContext }) {
  if (context.kind === "page") return <span className="comments-thread__chip">Page</span>;
  const { quote, orphan, onSelect } = context;
  if (orphan === "block") return <span className="comments-thread__chip">Block deleted</span>;
  if (orphan === "text") {
    return (
      <>
        {quote !== undefined ? <p className="comments-thread__quote comments-thread__quote--lost">{quote}</p> : null}
        <span className="comments-thread__chip">Text deleted</span>
      </>
    );
  }
  // Already in the thread's own view: there is nothing to go to.
  if (onSelect === undefined) return quote === undefined ? null : <p className="comments-thread__quote">{quote}</p>;
  return (
    <button type="button" className="comments-thread__quote" onClick={onSelect}>
      {quote ?? "Show in page"}
    </button>
  );
}

function ResolveButton({ resolved, onClick }: { resolved: boolean; onClick: () => void }) {
  const mobile = useIsMobile();
  const online = useOfflineStore((s) => s.online);
  const text = resolved ? "Reopen" : "Resolve";
  const icon = resolved ? <IconReset size={18} /> : <CheckMark size={18} />;
  return (
    <button
      type="button"
      className="comments-thread__resolve"
      aria-label={resolved ? "Reopen thread" : "Resolve thread"}
      aria-pressed={resolved}
      disabled={!online}
      title={online ? undefined : "You're offline"}
      onClick={onClick}
    >
      {mobile ? icon : text}
    </button>
  );
}

/** The reply box; in the page discussion it waits behind "Reply" unless unsent text is kept. */
function ReplyArea({ view }: { view: ThreadViewProps }) {
  const { thread, userId, nameOf, mentions, actions } = view;
  const draftKey = `${userId}.${thread.pageId}.${thread.id}`;
  const [opened, setOpened] = useState(false);
  if (view.discussion === true && !opened && loadDraft(draftKey) === null) {
    return (
      <button type="button" className="comments-thread__more" onClick={() => setOpened(true)}>
        Reply
      </button>
    );
  }
  return (
    <Composer
      placeholder="Reply"
      submitLabel="Reply"
      start={{ draftKey, compact: true, autoFocus: opened }}
      nameOf={nameOf}
      mentions={mentions}
      onSubmit={(body) => actions.reply(thread.id, body)}
    />
  );
}

/** More than three comments fold in the page discussion, unless a link points into the thread. */
function useFold(view: ThreadViewProps) {
  const [expanded, setExpanded] = useState(false);
  const { comments } = view.thread;
  const folded = view.discussion === true && !expanded && view.flashCommentId === undefined && comments.length > 3;
  const shown = folded ? [...comments.slice(0, 1), ...comments.slice(-1)] : comments;
  return { shown, hidden: comments.length - shown.length, expand: () => setExpanded(true) };
}

export function ThreadView(props: ThreadViewProps) {
  const { thread, userId, nameOf, mentions, self, actions, context, readOnly = false } = props;
  const fold = useFold(props);
  const resolved = thread.resolvedAt !== null;
  const toggle = () => actions.resolve(thread.id, !resolved);
  const select = props.onOpen ?? (context?.kind === "inline" ? context.onSelect : undefined);
  const classes = ["comments-thread"];
  if (props.highlighted === true) classes.push("comments-thread--highlighted");
  if (select !== undefined) classes.push("comments-thread--selectable");
  return (
    <section
      className={classes.join(" ")}
      aria-label="Comment thread"
      data-thread-id={thread.id}
      // The quote is a button for the keyboard; the rest of the card answers the pointer.
      onClick={(event) => {
        if (isCardClick(event)) select?.();
      }}
    >
      {context !== undefined ? <ContextLine context={context} /> : null}
      {fold.shown.map((comment, index) => (
        <Fragment key={clientKey(comment.id)}>
          <CommentItem
            comment={comment}
            nameOf={nameOf}
            own={comment.author.id === userId}
            self={self}
            headerAction={index === 0 && !readOnly ? <ResolveButton resolved={resolved} onClick={toggle} /> : undefined}
            mentions={mentions}
            onEdit={(body) => actions.edit(comment.id, body)}
            onDelete={() => actions.remove(comment.id)}
            menu={{ resolved, readOnly, canModerate: props.canModerate === true, onResolve: toggle }}
            onCopyLink={() => actions.copyLink(thread.id, comment.id)}
            flash={props.flashCommentId === comment.id}
          />
          {index === 0 && fold.hidden > 0 ? (
            <button type="button" className="comments-thread__more" onClick={fold.expand}>
              {fold.hidden} more replies
            </button>
          ) : null}
        </Fragment>
      ))}
      {readOnly ? (
        <p className="comments-thread__label">This page is in Trash</p>
      ) : (
        <ReplyArea view={props} />
      )}
    </section>
  );
}
