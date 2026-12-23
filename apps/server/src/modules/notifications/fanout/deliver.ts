import {
  NotificationId,
  parseNotificationPayload,
  type BlockAnchor,
  type CommentId,
  type InvitationId,
  type MentionId,
  type NotificationPayload,
  type PageId,
  type TeamId,
  type ThreadId,
  type UserId,
  type WorkspaceId,
} from "@tn/core/contracts";
import type { Db } from "../../../db/client.ts";
import { runInTx, type WriteTx } from "../../../db/tx.ts";
import { noticeCreated } from "../../../infra/bus/notices.ts";
import type { Bus } from "../../../infra/bus/port.ts";
import type { Jobs } from "../../../infra/jobs/port.ts";
import type { CommentForNotification } from "./comment-types.ts";
import type { PropertySchemaRead } from "../../content/index.ts";
import type { RecipientAccess } from "../access/public.ts";
import { insertMany, type InboxRenderDeps, type InsertNotificationRow, type NotificationRow } from "../inbox/public.ts";
import { getEffectivePrefs } from "../prefs/public.ts";
import type { EffectiveWatchersFn } from "../watches/public.ts";
import { shouldSendEmail, shouldSendPush } from "./gates.ts";

export interface MentionForNotification {
  id: MentionId;
  pageId: PageId;
  userId: UserId;
  createdBy: UserId | null;
  commentId: CommentId | null;
  threadId: ThreadId | null;
  blockId: BlockAnchor | null;
}

export interface FanoutLog {
  warn(obj: Record<string, unknown>, msg: string): void;
}

export interface FanoutDeps {
  db: Db;
  jobs: Pick<Jobs, "enqueue">;
  bus: Pick<Bus, "publish">;
  recipientAccess: Pick<RecipientAccess, "filterReaders">;
  effectiveWatchers: EffectiveWatchersFn;
  getCommentForNotification: (
    db: Pick<Db, "orm">,
    opts: { workspaceId: WorkspaceId; commentId: CommentId },
  ) => Promise<CommentForNotification | null>;
  listThreadParticipants: (
    db: Pick<Db, "orm">,
    opts: { workspaceId: WorkspaceId; threadId: ThreadId },
  ) => Promise<UserId[]>;
  listPageParticipants: (
    db: Pick<Db, "orm">,
    opts: { workspaceId: WorkspaceId; pageId: PageId },
  ) => Promise<UserId[]>;
  /** Passed through to inbox clean-up, which recounts badges. */
  inboxRender: InboxRenderDeps;
  getPropertySchemas: (
    db: Pick<Db, "orm">,
    opts: { workspaceId: WorkspaceId; collectionId: string },
  ) => Promise<PropertySchemaRead[]>;
  getMentionsForNotification: (
    db: Pick<Db, "orm">,
    opts: { workspaceId: WorkspaceId; mentionIds: readonly MentionId[] },
  ) => Promise<MentionForNotification[]>;
  /** Who may answer a join request: the team's owners, else the workspace's owners and admins. */
  listTeamApprovers?: (db: Pick<Db, "orm">, opts: { workspaceId: WorkspaceId; teamId: TeamId }) => Promise<UserId[]>;
  /** When the user's still unanswered join request was made; `null` when there is none. */
  getJoinRequestSince?: (
    db: Pick<Db, "orm">,
    opts: { workspaceId: WorkspaceId; teamId: TeamId; userId: UserId },
  ) => Promise<Date | null>;
  /** Who sent an invitation; `null` when the row is gone or its inviter was deleted. */
  getInvitationInviter?: (
    db: Pick<Db, "orm">,
    opts: { workspaceId: WorkspaceId; invitationId: InvitationId },
  ) => Promise<UserId | null>;
  newId: () => string;
  now: () => Date;
  log: FanoutLog;
}

export interface FanoutCandidate {
  workspaceId: WorkspaceId;
  userId: UserId;
  /** Null for a team notice: the producer picked its recipients, there is no page to check. */
  pageId: PageId | null;
  teamId?: TeamId;
  type: InsertNotificationRow["type"];
  payload: NotificationPayload;
  dedupeKey: string;
}

async function filterReadableCandidates(
  deps: Pick<FanoutDeps, "db" | "recipientAccess" | "newId" | "now">,
  candidates: readonly FanoutCandidate[],
): Promise<InsertNotificationRow[]> {
  const byPage = new Map<string, { workspaceId: WorkspaceId; pageId: PageId; items: FanoutCandidate[] }>();
  const rows: InsertNotificationRow[] = [];
  const createdAt = deps.now();
  const toRow = (item: FanoutCandidate): InsertNotificationRow => ({
    id: NotificationId.parse(deps.newId()),
    workspaceId: item.workspaceId,
    userId: item.userId,
    pageId: item.pageId,
    ...(item.teamId === undefined ? {} : { teamId: item.teamId }),
    type: item.type,
    payload: item.payload,
    dedupeKey: item.dedupeKey,
    createdAt,
  });
  for (const item of candidates) {
    if (item.pageId === null) {
      rows.push(toRow(item));
      continue;
    }
    const key = `${item.workspaceId}:${item.pageId}`;
    const group = byPage.get(key) ?? { workspaceId: item.workspaceId, pageId: item.pageId, items: [] };
    group.items.push(item);
    byPage.set(key, group);
  }

  for (const group of byPage.values()) {
    const readers = await deps.recipientAccess.filterReaders(deps.db, {
      workspaceId: group.workspaceId,
      pageId: group.pageId,
      userIds: group.items.map((i) => i.userId),
    });
    const allowed = new Set<UserId>(readers);
    rows.push(...group.items.filter((item) => allowed.has(item.userId)).map(toRow));
  }
  return rows;
}

async function enqueueDeliveries(
  tx: WriteTx,
  deps: Pick<FanoutDeps, "jobs">,
  row: NotificationRow,
): Promise<void> {
  const prefs = await getEffectivePrefs({ orm: tx.orm }, { userId: row.userId, workspaceId: row.workspaceId });
  const kind = parseNotificationPayload(row.payload).type;
  if (shouldSendPush(prefs, kind)) {
    await deps.jobs.enqueue(tx, "notify-push", { v: 1, notificationId: row.id });
  }
  if (shouldSendEmail(prefs, kind)) {
    await deps.jobs.enqueue(tx, "notify-email", { v: 1, notificationId: row.id });
  }
}

/**
 * Pipeline:
 * filterReaders -> plain tx (insertMany with dedupe + enqueue push/email per prefs) -> bus.publish after commit.
 */
export async function fanoutCandidates(
  deps: Pick<FanoutDeps, "db" | "jobs" | "bus" | "recipientAccess" | "newId" | "now">,
  candidates: readonly FanoutCandidate[],
): Promise<void> {
  if (candidates.length === 0) return;
  const rowsToInsert = await filterReadableCandidates(deps, candidates);
  if (rowsToInsert.length === 0) return;

  const inserted = await runInTx(deps.db.pool, async (tx) => {
    const rows = await insertMany(tx, rowsToInsert);
    for (const row of rows) {
      await enqueueDeliveries(tx, deps, row);
    }
    return rows;
  });

  for (const row of inserted) {
    deps.bus.publish(noticeCreated(row));
  }
}
