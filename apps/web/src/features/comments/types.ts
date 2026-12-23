import {
  ThreadAnchor,
  type BlockAnchor,
  type CommentBody,
  type MentionableUser,
  type PageId,
  type Thread,
  type ThreadAnchorInput,
  type ThreadId,
  type UserId,
} from "@tn/core/contracts";

/** Who is reading which page's comments; the server resolves the workspace from the page id. */
export interface CommentsContext {
  account: number;
  userId: UserId;
  pageId: PageId;
  /** Shown on our own comments before the server copy arrives. */
  userName?: string;
}

export interface CommentsError {
  code: string;
  message: string;
}

export interface CommentsState {
  pageId: PageId | null;
  threads: Thread[];
  loading: boolean;
  error: CommentsError | null;
  /** Display names seen so far (from @mention lookups); the API carries ids only. */
  names: Readonly<Record<string, string>>;
  /** Suggestions for the open @ popover of the composer. */
  mentionable: readonly MentionableUser[];
  /** Open threads anchored in the text (range or block), for highlights and margin counts. */
  inlineThreads: readonly InlineThread[];
  /** Threads whose heal the server refused; not re-sent until the doc changes. */
  healRefused: ReadonlySet<ThreadId>;
}

export interface CreateThreadInput {
  blockId?: BlockAnchor;
  anchor?: ThreadAnchorInput;
  body: CommentBody;
}

export type InlineAnchor = Extract<ThreadAnchor, { kind: "block" | "range" }>;
export type InlineThread = Omit<Thread, "anchor"> & { anchor: InlineAnchor };

/**
 * The thread's anchor as this client understands it. One of a newer version or kind shows as a thread on
 * `blockId`, or on the page without one; so it is never resolved as a range and never healed.
 */
export function knownAnchor(thread: Pick<Thread, "anchor" | "blockId">): ThreadAnchor {
  const parsed = ThreadAnchor.safeParse(thread.anchor);
  if (parsed.success) return parsed.data;
  return thread.blockId === null ? { v: 1, kind: "page" } : { v: 1, kind: "block", blockId: thread.blockId };
}
