import { z } from "zod";
import { NotificationId } from "../ids.ts";

export const NotifyEmailV1 = z
  .object({ v: z.literal(1), notificationId: NotificationId })
  .meta({
    id: "NotifyEmailV1",
    description: "Job notify-email: email one notification after re-checking access, prefs and source",
    examples: [{ v: 1, notificationId: "01950000-0000-7000-8000-000000000c01" }],
  });
export type NotifyEmailV1 = z.infer<typeof NotifyEmailV1>;

export const parseNotifyEmailV1 = (raw: unknown): NotifyEmailV1 => NotifyEmailV1.parse(raw);
