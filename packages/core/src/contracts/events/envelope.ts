import { z } from "zod";
import { TeamId, UserId, WorkspaceId } from "../ids.ts";
import { Instant } from "../stored/date.ts";

const Seq = z.number().int().min(0);

const Actor = z.object({
  kind: z.enum(["user", "agent", "system"]),
  id: UserId.nullable(),
  clientId: z.string().max(128).optional(),
});

export const ENVELOPE = {
  type: z.literal("event"),
  seq: Seq,
  prev: Seq,
  at: Instant,
  workspaceId: WorkspaceId,
  teamId: TeamId,
  actor: Actor,
  clientMutationId: z.string().min(1).max(128).optional(),
};
