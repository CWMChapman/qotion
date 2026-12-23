import type { MentionId, WorkspaceId } from "@tn/core/contracts";
import type { WriteTx } from "../../../db/tx.ts";

export type MentionsCreated = { workspaceId: WorkspaceId; mentionIds: MentionId[] };
export type MentionsCreatedHandler = (tx: WriteTx, event: MentionsCreated) => Promise<void>;

export interface MentionHooks {
  onMentionsCreated(handler: MentionsCreatedHandler): void;
  emit(tx: WriteTx, event: MentionsCreated): Promise<void>;
}

/** In-tx hook registry for newly created mentions; `app.ts` wires notifications fan-out here. */
export function createMentionHooks(): MentionHooks {
  const handlers: MentionsCreatedHandler[] = [];
  return {
    onMentionsCreated(handler) {
      handlers.push(handler);
    },
    async emit(tx, event) {
      if (event.mentionIds.length === 0) return;
      for (const handler of handlers) await handler(tx, event);
    },
  };
}
