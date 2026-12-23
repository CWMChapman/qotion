import type { CollectionId, NotificationId, PageId, TeamId, UserId, WorkspaceId } from "@tn/core/contracts";

export type ActivityBusMessage = {
  kind?: "activity";
  workspaceId: WorkspaceId;
  teamId: TeamId | null;
  seq: number;
  activityId: string;
  verb: string;
  targetType: string;
  targetId: string | null;
  actorId: string;
  actorKind: "user" | "agent" | "system";
  clientMutationId: string;
  at: string;
  event: Record<string, unknown> | null;
};

/** A row's derived fields changed. No recipient: every socket that can see the team gets it. */
export type RowDerivedBusMessage = {
  kind: "notice";
  workspaceId: WorkspaceId;
  teamId: TeamId;
  notice: "row.derived";
  collectionId: CollectionId;
  rowId: PageId;
};

export type NoticeBusMessage =
  | {
      kind: "notice";
      workspaceId: WorkspaceId;
      recipientUserId: UserId;
      notice: "notification.created";
      notificationId: NotificationId;
    }
  | {
      kind: "notice";
      workspaceId: WorkspaceId;
      recipientUserId: UserId;
      notice: "notification.read";
      ids: readonly NotificationId[] | "all";
      unreadCount: number;
    }
  | {
      kind: "notice";
      workspaceId: WorkspaceId;
      recipientUserId: UserId;
      notice: "favorites.changed";
    }
  | {
      kind: "notice";
      workspaceId: WorkspaceId;
      recipientUserId: UserId;
      notice: "notification.removed";
      ids: readonly NotificationId[];
      unreadCount: number;
    }
  | {
      kind: "notice";
      workspaceId: WorkspaceId;
      /** To every member's socket: no recipient. */
      notice: "workspace.updated";
    }
  | RowDerivedBusMessage;

/** Ids + small fields, < 8 KB; never drives business logic (lossy). */
export type BusMessage = ActivityBusMessage | NoticeBusMessage;

export function isNoticeMessage(msg: BusMessage): msg is NoticeBusMessage {
  return msg.kind === "notice";
}

export interface Bus {
  publish(msg: BusMessage): void;
  subscribe(workspaceId: WorkspaceId, fn: (msg: BusMessage) => void): () => void;
  close(): Promise<void>;
}
