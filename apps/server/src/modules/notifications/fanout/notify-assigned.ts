import type { NotifyAssignedV1 } from "@tn/core/contracts";
import { fanoutCandidates, type FanoutDeps } from "./deliver.ts";

/** `notify-assigned` job handler: tells the newly assigned people; access is re-checked by the fan-out. */
export async function handleNotifyAssigned(deps: FanoutDeps, payload: NotifyAssignedV1): Promise<void> {
  const { workspaceId, rowId, propertyId, actorId, mutationKey } = payload;
  const candidates = payload.userIds
    .filter((userId) => userId !== actorId)
    .map((userId) => ({
      workspaceId,
      userId,
      pageId: rowId,
      type: "person_assigned" as const,
      dedupeKey: `assigned:${rowId}:${propertyId}:${userId}:${mutationKey}`,
      payload: { v: 1 as const, type: "person_assigned" as const, pageId: rowId, propertyId, actorId },
    }));
  await fanoutCandidates(deps, candidates);
}
