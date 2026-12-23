import { z } from "zod";
import { Uuid, WorkspaceId } from "../ids.ts";

export const NotifyActivityV1 = z
  .object({ v: z.literal(1), workspaceId: WorkspaceId, activityId: Uuid })
  .meta({
    id: "NotifyActivityV1",
    description: "Job notify-activity: fan one activity row (comment or status change) out to its recipients' inboxes",
    examples: [{ v: 1, workspaceId: "01950000-0000-7000-8000-000000000010", activityId: "01950000-0000-7000-8000-000000000b01" }],
  });
export type NotifyActivityV1 = z.infer<typeof NotifyActivityV1>;

export const parseNotifyActivityV1 = (raw: unknown): NotifyActivityV1 => NotifyActivityV1.parse(raw);
