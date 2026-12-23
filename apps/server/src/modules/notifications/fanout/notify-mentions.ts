import type { NotifyMentionsV1 } from "@tn/core/contracts";
import { fanoutCandidates, type FanoutCandidate, type FanoutDeps } from "./deliver.ts";

/** `notify-mentions` job handler: fans out live, non-self mentions to recipients' inboxes. */
export async function handleNotifyMentions(deps: FanoutDeps, payload: NotifyMentionsV1): Promise<void> {
  const rows = await deps.getMentionsForNotification(deps.db, {
    workspaceId: payload.workspaceId,
    mentionIds: payload.mentionIds,
  });

  const candidates: FanoutCandidate[] = [];
  for (const m of rows) {
    if (m.createdBy !== null && m.userId === m.createdBy) continue;
    candidates.push({
      workspaceId: payload.workspaceId,
      userId: m.userId,
      pageId: m.pageId,
      type: "mention",
      dedupeKey: `mention:${m.id}`,
      payload: {
        v: 1,
        type: "mention",
        pageId: m.pageId,
        blockId: m.blockId,
        commentId: m.commentId,
        threadId: m.threadId,
        mentionId: m.id,
        actorId: m.createdBy,
      },
    });
  }
  await fanoutCandidates(deps, candidates);
}
