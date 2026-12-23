import { CommentCreatedDiffV1, NotifyActivityV1, Uuid, WorkspaceId } from "@tn/core/contracts";
import type { AfterActivityHook } from "../../../db/withWrite.ts";
import type { Jobs } from "../../../infra/jobs/port.ts";

const NOTIFIABLE_VERBS: ReadonlySet<string> = new Set([
  "comment.created",
  "comment.deleted",
  "row.update",
  "page.trashed",
  "page.restored",
  "page.deleted",
  "team.join_requested",
  "team.request_approved",
  "team.member_added",
  "team.member_role_changed",
  "invitation.accepted",
  "invitation.declined",
]);

export interface AfterActivityHandlerDeps {
  jobs: Pick<Jobs, "enqueue">;
}

/** In-tx `withWrite` hook: enqueues `notify-activity` for `comment.created` (unless imported), `comment.deleted`, `row.update`, page trash, restore and delete, and the team join and access verbs. */
export function createAfterActivityHandler(deps: AfterActivityHandlerDeps): AfterActivityHook {
  return async (tx, activity) => {
    // Imported comments (`diff.imported`) notify nobody.
    if (activity.verb === "comment.created" && CommentCreatedDiffV1.safeParse(activity.diff).success) return;
    if (!NOTIFIABLE_VERBS.has(activity.verb)) return;
    const payload = NotifyActivityV1.parse({
      v: 1,
      workspaceId: WorkspaceId.parse(activity.workspaceId),
      activityId: Uuid.parse(activity.id),
    });
    await deps.jobs.enqueue(tx, "notify-activity", payload);
  };
}
