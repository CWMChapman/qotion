import { z } from "zod";
import { NotificationId } from "../ids.ts";

export const NotifyPushV1 = z
  .object({ v: z.literal(1), notificationId: NotificationId })
  .meta({
    id: "NotifyPushV1",
    description: "Job notify-push: send the Web Push of one notification after re-checking access, prefs and source",
    examples: [{ v: 1, notificationId: "01950000-0000-7000-8000-000000000c01" }],
  });
export type NotifyPushV1 = z.infer<typeof NotifyPushV1>;

export const parseNotifyPushV1 = (raw: unknown): NotifyPushV1 => NotifyPushV1.parse(raw);
