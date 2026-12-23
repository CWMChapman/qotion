import { NOTIFY_MENTIONS_MAX, NotifyMentionsV1 } from "@tn/core/contracts";
import type { Jobs } from "../../../infra/jobs/port.ts";
import type { MentionsCreatedHandler } from "./comment-types.ts";

export interface MentionsCreatedHandlerDeps {
  jobs: Pick<Jobs, "enqueue">;
}

/** In-tx `MentionHooks` handler: enqueues `notify-mentions` in chunks of 50. */
export function createMentionsCreatedHandler(deps: MentionsCreatedHandlerDeps): MentionsCreatedHandler {
  return async (tx, event) => {
    if (event.mentionIds.length === 0) return;
    for (let i = 0; i < event.mentionIds.length; i += NOTIFY_MENTIONS_MAX) {
      const chunk = event.mentionIds.slice(i, i + NOTIFY_MENTIONS_MAX);
      const payload = NotifyMentionsV1.parse({
        v: 1,
        workspaceId: event.workspaceId,
        mentionIds: chunk,
      });
      await deps.jobs.enqueue(tx, "notify-mentions", payload);
    }
  };
}
