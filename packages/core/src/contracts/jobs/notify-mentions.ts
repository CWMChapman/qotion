import { z } from "zod";
import { MentionId, WorkspaceId } from "../ids.ts";

export const NOTIFY_MENTIONS_MAX = 50;

export const NotifyMentionsV1 = z
  .object({ v: z.literal(1), workspaceId: WorkspaceId, mentionIds: z.array(MentionId).min(1).max(NOTIFY_MENTIONS_MAX) })
  .meta({
    id: "NotifyMentionsV1",
    description: "Job notify-mentions: notify the users of up to 50 newly created mentions",
    examples: [{ v: 1, workspaceId: "01950000-0000-7000-8000-000000000010", mentionIds: ["01950000-0000-7000-8000-000000000a03"] }],
  });
export type NotifyMentionsV1 = z.infer<typeof NotifyMentionsV1>;

export const parseNotifyMentionsV1 = (raw: unknown): NotifyMentionsV1 => NotifyMentionsV1.parse(raw);
