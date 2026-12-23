import {
  BlockAnchor,
  CommentCreatedDiffV1,
  CommentId,
  OptionId,
  PageId,
  PropertyId,
  StoredCommentCreated,
  StoredCommentUpdated,
  StoredPageDeleted,
  StoredPageRestored,
  StoredPageTrashed,
  StoredRowUpdated,
  UserId,
  Uuid,
  type NotifyActivityV1,
  type WorkspaceId,
} from "@tn/core/contracts";
import { z } from "zod";
import { getActivityById, type ActivityById } from "../../../db/activity-actors.ts";
import type { PropertySchemaRead } from "../../content/index.ts";
import { refreshPageNotifications, removeCommentNotifications } from "../inbox/public.ts";
import { fanoutCandidates, type FanoutCandidate, type FanoutDeps } from "./deliver.ts";
import { fanoutInviteNotice } from "./invite-notices.ts";
import { fanoutTeamAccess } from "./team-access.ts";

async function fanoutCommentCreated(
  deps: FanoutDeps,
  workspaceId: WorkspaceId,
  act: ActivityById,
): Promise<void> {
  // A job enqueued by an older server may still name an imported comment.
  if (CommentCreatedDiffV1.safeParse(act.diff).success) return;
  const commentId = CommentId.safeParse(act.targetId);
  if (!commentId.success) return;
  const event = StoredCommentCreated.safeParse(act.event);
  const anchorKind = event.success ? event.data.anchorKind : undefined;

  const comment = await deps.getCommentForNotification(deps.db, { workspaceId, commentId: commentId.data });
  if (comment === null) return;

  const [threadParticipants, pageParticipants] = await Promise.all([
    deps.listThreadParticipants(deps.db, { workspaceId, threadId: comment.threadId }),
    deps.listPageParticipants(deps.db, { workspaceId, pageId: comment.pageId }),
  ]);
  const watchers = await deps.effectiveWatchers(deps.db, {
    workspaceId,
    pageId: comment.pageId,
    now: deps.now(),
    // Thread participants join here, not afterwards, so an explicit page mute silences them too (mentions still notify).
    extraUserIds: [...threadParticipants, ...pageParticipants],
  });

  const recipients = new Set<UserId>(watchers);
  recipients.delete(comment.authorId);
  for (const mentioned of comment.mentionedUserIds) {
    recipients.delete(mentioned);
  }

  const blockId = comment.blockId === null ? null : BlockAnchor.parse(comment.blockId);
  const candidates: FanoutCandidate[] = [...recipients].map((userId) => ({
    workspaceId,
    userId,
    pageId: comment.pageId,
    type: "comment",
    dedupeKey: `comment:${commentId.data}`,
    payload: {
      v: 1,
      type: "comment",
      pageId: comment.pageId,
      threadId: comment.threadId,
      commentId: commentId.data,
      blockId,
      ...(anchorKind === undefined ? {} : { anchorKind }),
      actorId: comment.authorId,
    },
  }));
  await fanoutCandidates(deps, candidates);
}

async function removeForDeletedComment(
  deps: FanoutDeps,
  workspaceId: WorkspaceId,
  act: ActivityById,
): Promise<void> {
  const event = StoredCommentUpdated.safeParse(act.event);
  const commentId = CommentId.safeParse(act.targetId);
  if (!event.success || !commentId.success) return;
  await removeCommentNotifications(deps, { workspaceId, pageId: event.data.pageId, commentId: commentId.data });
}

const PageVisibilityEvent = z.union([StoredPageTrashed, StoredPageRestored, StoredPageDeleted]);

async function refreshForPages(
  deps: FanoutDeps,
  workspaceId: WorkspaceId,
  act: ActivityById,
): Promise<void> {
  const event = PageVisibilityEvent.safeParse(act.event);
  if (!event.success) return;
  const hidden = act.verb !== "page.restored";
  await refreshPageNotifications(deps, { workspaceId, pageIds: event.data.pageIds, hidden });
}

function extractStatusChanges(
  changedIds: readonly PropertyId[],
  changed: Readonly<Record<string, unknown>>,
  schemas: readonly PropertySchemaRead[],
): { propertyId: PropertyId; toOptionId: OptionId | null }[] {
  const allowedProps = new Set<PropertyId>();
  for (const prop of schemas) {
    if (prop.type === "status" || prop.type === "select") {
      allowedProps.add(prop.id);
    }
  }

  const out: { propertyId: PropertyId; toOptionId: OptionId | null }[] = [];
  for (const propertyId of changedIds) {
    if (!allowedProps.has(propertyId)) continue;
    const rawVal = changed[propertyId];
    if (rawVal === undefined) continue;
    if (rawVal === null) {
      out.push({ propertyId, toOptionId: null });
      continue;
    }
    const parsedOpt = OptionId.safeParse(rawVal);
    if (parsedOpt.success) {
      out.push({ propertyId, toOptionId: parsedOpt.data });
    }
  }
  return out;
}

async function fanoutRowUpdated(
  deps: FanoutDeps,
  workspaceId: WorkspaceId,
  act: ActivityById,
): Promise<void> {
  const parsedEvent = StoredRowUpdated.safeParse(act.event);
  if (!parsedEvent.success) return;
  const event = parsedEvent.data;
  if (event.changed === undefined) {
    deps.log.warn({ workspaceId, activityId: act.id }, "notify-activity: row.updated event missing changed map");
    return;
  }

  const actor = UserId.safeParse(act.actorId);
  if (!actor.success) return;

  const schemas = await deps.getPropertySchemas(deps.db, { workspaceId, collectionId: event.collectionId });
  const changes = extractStatusChanges(event.changedIds, event.changed, schemas);
  if (changes.length === 0) return;

  const pageId = PageId.parse(event.rowId);
  const watchers = await deps.effectiveWatchers(deps.db, { workspaceId, pageId, now: deps.now() });
  const recipients = watchers.filter((uid) => uid !== actor.data);

  const activityUuid = Uuid.parse(act.id);
  const candidates: FanoutCandidate[] = [];
  for (const userId of recipients) {
    for (const change of changes) {
      candidates.push({
        workspaceId,
        userId,
        pageId,
        type: "status_change",
        dedupeKey: `status:${act.id}:${change.propertyId}`,
        payload: {
          v: 1,
          type: "status_change",
          pageId,
          propertyId: change.propertyId,
          fromOptionId: null,
          toOptionId: change.toOptionId,
          activityId: activityUuid,
          actorId: actor.data,
        },
      });
    }
  }
  await fanoutCandidates(deps, candidates);
}

/** `notify-activity` job handler: fans out comment, row and team activities; recounts after page trash/restore/delete. */
export async function handleNotifyActivity(deps: FanoutDeps, payload: NotifyActivityV1): Promise<void> {
  const act = await getActivityById(deps.db, { workspaceId: payload.workspaceId, activityId: payload.activityId });
  if (act === null) return;
  if (act.verb === "comment.created") {
    await fanoutCommentCreated(deps, payload.workspaceId, act);
    return;
  }
  if (act.verb === "comment.deleted") {
    await removeForDeletedComment(deps, payload.workspaceId, act);
    return;
  }
  if (act.verb === "row.update") {
    await fanoutRowUpdated(deps, payload.workspaceId, act);
    return;
  }
  if (act.verb === "page.trashed" || act.verb === "page.restored" || act.verb === "page.deleted") {
    await refreshForPages(deps, payload.workspaceId, act);
    return;
  }
  if (act.verb === "invitation.accepted" || act.verb === "invitation.declined") {
    await fanoutInviteNotice(deps, payload.workspaceId, act);
    return;
  }
  await fanoutTeamAccess(deps, payload.workspaceId, act);
}
