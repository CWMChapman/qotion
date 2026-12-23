import { z } from "zod";

export const NotificationsPurgeOrphansV1 = z
  .object({ v: z.literal(1) })
  .meta({
    id: "NotificationsPurgeOrphansV1",
    description: "Job notifications-purge-orphans (daily 04:15): delete notification rows of pages that no longer exist",
    examples: [{ v: 1 }],
  });
export type NotificationsPurgeOrphansV1 = z.infer<typeof NotificationsPurgeOrphansV1>;

export const parseNotificationsPurgeOrphansV1 = (raw: unknown): NotificationsPurgeOrphansV1 => NotificationsPurgeOrphansV1.parse(raw);
