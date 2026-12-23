import { z } from "zod";
import { InvitationId } from "../ids.ts";

// Id only, never the token: the handler recomputes the token from the invitation row + INVITE_SECRET.
export const SendInviteEmailV1 = z
  .object({ v: z.literal(1), invitationId: InvitationId })
  .meta({
    id: "SendInviteEmailV1",
    description: "Job send-invite-email: email the invite link of one invitation (the token is recomputed, never queued)",
    examples: [{ v: 1, invitationId: "01950000-0000-7000-8000-000000000050" }],
  });
export type SendInviteEmailV1 = z.infer<typeof SendInviteEmailV1>;

export const parseSendInviteEmailV1 = (raw: unknown): SendInviteEmailV1 => SendInviteEmailV1.parse(raw);
