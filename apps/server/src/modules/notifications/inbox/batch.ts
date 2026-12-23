import {
  NotificationPayload,
  type CommentId,
  type NotificationId,
  type PageId,
  type TeamId,
  type UserId,
} from "@tn/core/contracts";
import type { Db } from "../../../db/client.ts";
import { type BlockRef } from "../../content/index.ts";
import { isInvitePayload } from "./invite-render.ts";
import type { NotificationRow } from "./repo.ts";
import type { InboxRenderDeps, PageMetaRead } from "./render-types.ts";

// The paged side of the inbox: page readability, and the ids one render batch needs. Invite notices are their own
// kind (`invite-render.ts`) and never reach this file's payload type.

type PagedRow = NotificationRow & { pageId: PageId };

export type PagedPayload = Exclude<
  NotificationPayload,
  { teamId: TeamId } | { type: "invite_accepted" | "invite_declined" }
>;

interface BatchIds {
  parsedPayloads: Map<NotificationId, PagedPayload | null>;
  commentIds: CommentId[];
  actorIds: UserId[];
  collectionIds: string[];
  blockRefs: BlockRef[];
}

async function filterReadablePageIds(
  db: Pick<Db, "orm">,
  deps: Pick<InboxRenderDeps, "recipientAccess">,
  opts: { workspaceId: NotificationRow["workspaceId"]; userId: UserId; rows: readonly NotificationRow[] },
): Promise<Set<PageId>> {
  const uniquePages = [...new Set(opts.rows.flatMap((r) => (r.pageId === null ? [] : [r.pageId])))];
  const readable = new Set<PageId>();
  await Promise.all(
    uniquePages.map(async (pageId) => {
      const readers = await deps.recipientAccess.filterReaders(db, {
        workspaceId: opts.workspaceId,
        pageId,
        userIds: [opts.userId],
      });
      if (readers.length > 0) readable.add(pageId);
    }),
  );
  return readable;
}

export { filterReadablePageIds };

/** A comment mention is excerpted from its comment, a body mention from its block. */
function addMentionSource(
  pageId: PageId,
  p: Extract<NotificationPayload, { type: "mention" }>,
  into: { commentIdSet: Set<CommentId>; blockRefs: BlockRef[] },
): void {
  if (p.commentId !== null) into.commentIdSet.add(p.commentId);
  else if (p.blockId !== null) into.blockRefs.push({ pageId, blockId: p.blockId });
}

/** The payload of a paged row, or null for a team or invite payload this version does not write on a page. */
function pagedPayloadOf(row: NotificationRow): PagedPayload | null {
  const parsed = NotificationPayload.safeParse(row.payload);
  if (!parsed.success) return null;
  const payload = parsed.data;
  if ("teamId" in payload || isInvitePayload(payload)) return null;
  return payload;
}

interface PayloadSets {
  pagesMeta: Map<PageId, PageMetaRead>;
  commentIdSet: Set<CommentId>;
  actorIdSet: Set<UserId>;
  collectionIdSet: Set<string>;
  blockRefs: BlockRef[];
}

function collectPayload(row: PagedRow, payload: PagedPayload, sets: PayloadSets): void {
  if (payload.actorId !== null) sets.actorIdSet.add(payload.actorId);
  if (payload.type === "comment") sets.commentIdSet.add(payload.commentId);
  if (payload.type === "mention") addMentionSource(row.pageId, payload, sets);
  if (payload.type === "status_change" || payload.type === "person_assigned") {
    const colId = sets.pagesMeta.get(row.pageId)?.collectionId ?? null;
    if (colId !== null) sets.collectionIdSet.add(colId);
  }
}

export function collectBatchIds(rows: readonly PagedRow[], pagesMeta: Map<PageId, PageMetaRead>): BatchIds {
  const parsedPayloads = new Map<NotificationId, PagedPayload | null>();
  const blockRefs: BlockRef[] = [];
  const sets: PayloadSets = {
    pagesMeta,
    commentIdSet: new Set<CommentId>(),
    actorIdSet: new Set<UserId>(),
    collectionIdSet: new Set<string>(),
    blockRefs,
  };
  for (const row of rows) {
    const payload = pagedPayloadOf(row);
    parsedPayloads.set(row.id, payload);
    if (payload !== null) collectPayload(row, payload, sets);
  }
  return {
    parsedPayloads,
    commentIds: [...sets.commentIdSet],
    actorIds: [...sets.actorIdSet],
    collectionIds: [...sets.collectionIdSet],
    blockRefs: sets.blockRefs,
  };
}
