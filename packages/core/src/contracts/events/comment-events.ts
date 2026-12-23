import { z } from "zod";
import { CollectionId, CommentId, NotificationId, PageId, ThreadId, WorkspaceId } from "../ids.ts";
import { BlockAnchor } from "../stored/comment-body.ts";
import { ENVELOPE } from "./envelope.ts";
import { EXAMPLE_ENVELOPE, EX } from "./examples.ts";

// Comment events: ids only, never comment text (a reader fetches the thread after an access check).
export const COMMENT_CHANGES = ["edited", "deleted", "resolved", "reopened"] as const;

/** Most threads one `comment.anchors_healed` event names (a heal call is capped the same). */
export const ANCHORS_HEALED_MAX = 100;

/** The comment events' own fields; the /ws envelope (below) and the stored event (stored.ts) both build from it. */
export const COMMENT_EVENT_FIELDS = {
  "comment.created": {
    pageId: PageId,
    threadId: ThreadId,
    commentId: CommentId,
    blockId: BlockAnchor.nullable(),
    // A plain string, never an enum: a newer kind must not make the whole message unreadable.
    anchorKind: z.string().optional().meta({ description: "Known values: \"page\", \"block\", \"range\"" }),
  },
  "comment.updated": {
    pageId: PageId,
    threadId: ThreadId,
    commentId: CommentId.nullable(),
    change: z.enum(COMMENT_CHANGES),
  },
  // Its own event rather than a new `change`: older clients read that enum strictly.
  "comment.anchors_healed": { pageId: PageId, threadIds: z.array(ThreadId).min(1).max(ANCHORS_HEALED_MAX) },
} as const;

export type CommentEventName = keyof typeof COMMENT_EVENT_FIELDS;

const COMMENT_ID = "01950000-0000-7000-8000-000000000a02";
const THREAD_ID = "01950000-0000-7000-8000-000000000a01";
export const COMMENT_EVENT_EXAMPLE_FIELDS = {
  "comment.created": { pageId: EX.pageId, threadId: THREAD_ID, commentId: COMMENT_ID, blockId: "block-1", anchorKind: "block" },
  "comment.updated": { pageId: EX.pageId, threadId: THREAD_ID, commentId: COMMENT_ID, change: "edited" },
  "comment.anchors_healed": { pageId: EX.pageId, threadIds: [THREAD_ID] },
} as const;

function commentExample<N extends CommentEventName>(event: N) {
  return { ...EXAMPLE_ENVELOPE, event, ...COMMENT_EVENT_EXAMPLE_FIELDS[event] };
}

const C = COMMENT_EVENT_FIELDS;
export const WsCommentCreated = z
  .object({ ...ENVELOPE, event: z.literal("comment.created"), ...C["comment.created"] })
  .meta({
    id: "WsCommentCreated",
    description: "A comment started a thread or replied in one on a page the recipient can read; ids only, never the text",
    examples: [commentExample("comment.created")],
  });
export const WsCommentUpdated = z
  .object({ ...ENVELOPE, event: z.literal("comment.updated"), ...C["comment.updated"] })
  .meta({
    id: "WsCommentUpdated",
    description: "A comment was edited or deleted, or its thread resolved or reopened (`commentId` is null for resolve/reopen); ids only",
    examples: [commentExample("comment.updated"), { ...commentExample("comment.updated"), commentId: null, change: "resolved" }],
  });

export const WsCommentAnchorsHealed = z
  .object({ ...ENVELOPE, event: z.literal("comment.anchors_healed"), ...C["comment.anchors_healed"] })
  .meta({
    id: "WsCommentAnchorsHealed",
    description: "Text anchors of these threads on one page were repaired; refetch them. Ids only",
    examples: [commentExample("comment.anchors_healed")],
  });

export const CommentEvent = z
  .discriminatedUnion("event", [WsCommentCreated, WsCommentUpdated, WsCommentAnchorsHealed])
  .meta({ id: "WsCommentEvent", description: "Every comment event as delivered on /ws, discriminated by `event`", examples: [commentExample("comment.created")] });
export type CommentEvent = z.infer<typeof CommentEvent>;

// Notices go to one user's sockets only: no seq, no replay (the inbox refetches its unread count on caught_up/reset).
const NOTICE_EXAMPLE = { type: "notice", workspaceId: EX.workspaceId } as const;
const NOTIFICATION_ID = "01950000-0000-7000-8000-000000000c01";
export const NOTICE_READ_IDS_MAX = 100;

export const WsNoticeCreated = z
  .object({
    type: z.literal("notice"),
    notice: z.literal("notification.created"),
    workspaceId: WorkspaceId,
    notificationId: NotificationId,
  })
  .meta({
    id: "WsNoticeCreated",
    description: "A new notification for the connected user in this workspace; only that user's sockets receive it",
    examples: [{ ...NOTICE_EXAMPLE, notice: "notification.created", notificationId: NOTIFICATION_ID }],
  });
export const WsNoticeRead = z
  .object({
    type: z.literal("notice"),
    notice: z.literal("notification.read"),
    workspaceId: WorkspaceId,
    ids: z.union([z.array(NotificationId).max(NOTICE_READ_IDS_MAX), z.literal("all")]),
    unreadCount: z.number().int().min(0),
  })
  .meta({
    id: "WsNoticeRead",
    description: "Notifications were marked read (on another device); `ids` lists up to 100 or is \"all\"",
    examples: [
      { ...NOTICE_EXAMPLE, notice: "notification.read", ids: [NOTIFICATION_ID], unreadCount: 2 },
      { ...NOTICE_EXAMPLE, notice: "notification.read", ids: "all", unreadCount: 0 },
    ],
  });
export const WsFavoritesChanged = z
  .object({
    type: z.literal("notice"),
    notice: z.literal("favorites.changed"),
    workspaceId: WorkspaceId,
  })
  .meta({
    id: "WsFavoritesChanged",
    description: "The connected user's favorites list changed in this workspace (on another device)",
    examples: [{ ...NOTICE_EXAMPLE, notice: "favorites.changed" }],
  });
export const WsWorkspaceUpdated = z
  .object({
    type: z.literal("notice"),
    notice: z.literal("workspace.updated"),
    workspaceId: WorkspaceId,
  })
  .meta({
    id: "WsWorkspaceUpdated",
    description: "The workspace was renamed or its icon changed; every member's socket receives it, re-read the workspace",
    examples: [{ ...NOTICE_EXAMPLE, notice: "workspace.updated" }],
  });
export const WsNoticeRemoved = z
  .object({
    type: z.literal("notice"),
    notice: z.literal("notification.removed"),
    workspaceId: WorkspaceId,
    ids: z.array(NotificationId).max(NOTICE_READ_IDS_MAX),
    unreadCount: z.number().int().min(0),
  })
  .meta({
    id: "WsNoticeRemoved",
    description:
      "Notifications left or may have rejoined the inbox (comment deleted, archived, or their page trashed, restored or deleted for good); set the unread count. Drop `ids`; an empty `ids` means fetch the list again",
    examples: [{ ...NOTICE_EXAMPLE, notice: "notification.removed", ids: [NOTIFICATION_ID], unreadCount: 0 }],
  });
export const WsRowDerived = z
  .object({
    type: z.literal("notice"),
    notice: z.literal("row.derived"),
    workspaceId: WorkspaceId,
    collectionId: CollectionId,
    rowId: PageId,
  })
  .meta({
    id: "WsRowDerived",
    description: "A database row's card preview changed when it was rebuilt from its body; re-read the row",
    examples: [{ ...NOTICE_EXAMPLE, notice: "row.derived", collectionId: "01950000-0000-7000-8000-0000000000c0", rowId: EX.pageId }],
  });
export const WsNotice = z
  .discriminatedUnion("notice", [WsNoticeCreated, WsNoticeRead, WsFavoritesChanged, WsNoticeRemoved, WsRowDerived, WsWorkspaceUpdated])
  .meta({ id: "WsNotice", description: "A message outside the event sequence (lossy, never replayed), discriminated by `notice`", examples: [{ ...NOTICE_EXAMPLE, notice: "notification.created", notificationId: NOTIFICATION_ID }] });
export type WsNotice = z.infer<typeof WsNotice>;
