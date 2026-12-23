import { DeriveEmbedsV1, type PageId, type WorkspaceId } from "@tn/core/contracts";
import { scoped } from "../../../db/scoped.ts";
import type { WriteTx } from "../../../db/tx.ts";
import type { Jobs } from "../../../infra/jobs/port.ts";
import { saveHostAnchors } from "./repo.ts";

export type EmbedsBodyDerivedDeps = {
  jobs: Pick<Jobs, "enqueue">;
};

/**
 * Handler for `docs.onBodyDerived`: enqueues `derive-embeds` inside the derive transaction,
 * keyed by `pageId` so rapid body saves coalesce to one job. Inline database positions are saved here,
 * not in the job: a queued job may only run after the block is gone.
 */
export function embedsOnBodyDerived(
  deps: EmbedsBodyDerivedDeps,
): (tx: WriteTx, input: { workspaceId: WorkspaceId; pageId: PageId }) => Promise<void> {
  return async (tx, input) => {
    await saveHostAnchors(scoped(tx, input.workspaceId), input.pageId);
    const payload = DeriveEmbedsV1.parse({
      v: 1,
      workspaceId: input.workspaceId,
      pageId: input.pageId,
    });
    await deps.jobs.enqueue(tx, "derive-embeds", payload, { singletonKey: input.pageId });
  };
}
