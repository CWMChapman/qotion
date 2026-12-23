import { createHash } from "node:crypto";
import { Uuid, type UserId } from "@tn/core/contracts";

/**
 * Deterministically derives a UUID-shaped `clientMutationId` from the caller, the client, the item's idempotency
 * key and the write step, so a retried MCP batch replays through `withWrite` instead of writing twice (ADR 0013).
 */
export function deriveMutationId(input: {
  userId: UserId;
  clientId: string;
  key: string;
  step: "create" | "look" | "content";
}): string {
  const hex = createHash("sha256").update(`${input.userId}\0${input.clientId}\0${input.key}\0${input.step}`).digest("hex");
  const uuid = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
  return Uuid.parse(uuid);
}
