import { z } from "zod";
import { UserId, WorkspaceId } from "../ids.ts";
import { DayKey } from "../stored/date.ts";

export const DailyDigestV1 = z
  .object({ v: z.literal(1), workspaceId: WorkspaceId, userId: UserId, day: DayKey })
  .meta({
    id: "DailyDigestV1",
    description: "Job daily-digest: email one user's last 24 hours of notifications in one workspace (once per day)",
    examples: [
      {
        v: 1,
        workspaceId: "01950000-0000-7000-8000-000000000010",
        userId: "01950000-0000-7000-8000-000000000001",
        day: "2026-12-09",
      },
    ],
  });
export type DailyDigestV1 = z.infer<typeof DailyDigestV1>;

export const parseDailyDigestV1 = (raw: unknown): DailyDigestV1 => DailyDigestV1.parse(raw);
