import { z } from "zod";

export const DailyDigestTickV1 = z
  .object({ v: z.literal(1) })
  .meta({
    id: "DailyDigestTickV1",
    description: "Job daily-digest-tick (hourly cron): enqueue a daily-digest for every user whose local hour is 8",
    examples: [{ v: 1 }],
  });
export type DailyDigestTickV1 = z.infer<typeof DailyDigestTickV1>;

export const parseDailyDigestTickV1 = (raw: unknown): DailyDigestTickV1 => DailyDigestTickV1.parse(raw);
