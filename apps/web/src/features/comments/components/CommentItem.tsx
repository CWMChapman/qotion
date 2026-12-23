import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import type { Comment, CommentBody, UserId } from "@tn/core/contracts";
import { relativeTime } from "../../../common/time/relativeTime.ts";
import { Composer, type ComposerMentions } from "./Composer.tsx";
import { CommentMenu } from "./CommentMenu.tsx";
import { CommentBodyView } from "./CommentBodyView.tsx";
import "./CommentItem.css";

export interface CommentItemProps {
  comment: Comment;
  nameOf: (userId: UserId) => string;
  own: boolean;
  /** The reader, for mentions of them. */
  self?: { id: UserId; name: string };
  /** Thread controls shown at the end of the header row (first comment only). */
  headerAction?: ReactNode;
  mentions: ComposerMentions;
  /** A promise that resolves `false` reopens the editor with the unsent text. */
  onEdit: (body: CommentBody) => Promise<boolean> | void;
  onDelete: () => void;
  onCopyLink?: () => void;
  /** The thread's state and the reader's rights, for the "…" menu. */
  menu?: { resolved: boolean; readOnly: boolean; canModerate: boolean; onResolve: () => void };
  /** The comment a link points at: scrolled into view and flashed. */
  flash?: boolean;
}

function fullDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function Time({ iso }: { iso: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <time className="comments-item__time" dateTime={iso} title={fullDate(iso)}>
      {relativeTime(iso, now)}
    </time>
  );
}

function Header({ comment, name, action }: { comment: Comment; name: string; action?: ReactNode }) {
  return (
    <header className="comments-item__head">
      <span className="comments-item__avatar" aria-hidden="true">
        {name.slice(0, 1).toUpperCase()}
      </span>
      <span className="comments-item__name">{name}</span>
      <Time iso={comment.createdAt} />
      {comment.editedAt !== null ? <span className="comments-item__edited">(edited)</span> : null}
      {action}
    </header>
  );
}

/** Edit mode, and focus back on the Edit button when it is cancelled. */
function useEditing() {
  const [editing, setEditing] = useState(false);
  const [unsent, setUnsent] = useState<CommentBody["spans"] | null>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  useEffect(() => {
    if (editing || !refocus.current) return;
    refocus.current = false;
    editButton.current?.focus();
  }, [editing]);
  return {
    editing,
    editButton,
    unsent,
    start: () => setEditing(true),
    save: (body: CommentBody, sent: Promise<boolean> | void) => {
      setEditing(false);
      setUnsent(null);
      void sent?.then((ok) => {
        if (ok) return;
        setUnsent(body.spans);
        setEditing(true);
      });
    },
    cancel: () => {
      setUnsent(null);
      refocus.current = true;
      setEditing(false);
    },
  };
}

/** The header's controls: the thread's button, then "…" for the rest. */
function Tools({ item, editButton, onEdit }: { item: CommentItemProps; editButton: RefObject<HTMLButtonElement | null>; onEdit: () => void }) {
  const { menu } = item;
  return (
    <span className="comments-item__tools">
      {item.headerAction}
      <CommentMenu
        buttonRef={editButton}
        context={{
          own: item.own,
          canModerate: menu?.canModerate === true,
          readOnly: menu?.readOnly === true,
          resolved: menu?.resolved === true,
        }}
        actions={{ edit: onEdit, delete: item.onDelete, copy: item.onCopyLink, resolve: menu?.onResolve }}
      />
    </span>
  );
}

function useFlash(flash: boolean) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (flash) ref.current?.scrollIntoView?.({ block: "nearest" });
  }, [flash]);
  return ref;
}

export function CommentItem(props: CommentItemProps) {
  const { comment } = props;
  const { editing, editButton, ...edit } = useEditing();
  const { self } = props;
  const flashed = useFlash(props.flash === true);
  const mentionName = (id: UserId): string => (id === self?.id ? self.name : props.nameOf(id));
  // nameOf answers "You" for the reader; the header wants the real name with "(you)" after it.
  const known = comment.author.name ?? props.nameOf(comment.author.id);
  const name = props.own && known !== "You" ? `${known} (you)` : known;

  if (comment.body === null) {
    return (
      <div className="comments-item comments-item--deleted">
        <div className="comments-item__head">
          <p className="comments-item__deleted">Comment deleted</p>
          {props.headerAction}
        </div>
      </div>
    );
  }
  if (editing) {
    return (
      <div className="comments-item">
        {props.headerAction !== undefined ? <div className="comments-item__head">{props.headerAction}</div> : null}
        <Composer
          placeholder="Edit comment"
          submitLabel="Save"
          start={{ spans: edit.unsent ?? comment.body.spans, autoFocus: true }}
          nameOf={mentionName}
          mentions={props.mentions}
          onSubmit={(body) => {
            edit.save(body, props.onEdit(body));
          }}
          onCancel={edit.cancel}
        />
      </div>
    );
  }
  return (
    <article ref={flashed} className={props.flash === true ? "comments-item comments-item--flash" : "comments-item"} data-comment-id={comment.id}>
      <Header comment={comment} name={name} action={<Tools item={props} editButton={editButton} onEdit={edit.start} />} />
      <CommentBodyView spans={comment.body.spans} nameOf={props.nameOf} self={self} />
    </article>
  );
}
