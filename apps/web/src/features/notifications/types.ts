import type { NotificationItem, PageId, UserId, WatchState, WorkspaceId } from "@tn/core/contracts";

export interface NotificationsContext {
  account: number;
  userId: UserId;
  workspaceId: WorkspaceId;
}

export interface PushContext {
  account: number;
  userId: UserId;
}

export interface WatchEntry {
  state: WatchState;
  saving: boolean;
  error: string | null;
}

export interface NotificationsState {
  workspaceId: WorkspaceId | null;
  items: readonly NotificationItem[];
  nextCursor: string | null;
  unreadCount: number;
  unreadOnly: boolean;
  /** The list shows the archived notifications instead of the inbox. */
  archived: boolean;
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
  toast: string | null;
  watches: Readonly<Record<PageId, WatchEntry>>;
}
