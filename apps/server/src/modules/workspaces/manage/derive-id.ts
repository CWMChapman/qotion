import { createHash } from "node:crypto";
import { WorkspaceId, type UserId } from "@tn/core/contracts";

/**
 * Deterministically derives a lowercase hyphenated UUID-shaped `WorkspaceId` from
 * `(userId, clientMutationId)` so retried `createWorkspace` requests hit the same idempotency key.
 */
export function deriveWorkspaceId(userId: UserId, clientMutationId: string): WorkspaceId {
  const hex = createHash("sha256").update(`${userId}\0${clientMutationId}`).digest("hex");
  const uuid = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
  return WorkspaceId.parse(uuid);
}
