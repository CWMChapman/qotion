import { z } from "zod";
import { CollectionId, PageId, ViewId, WorkspaceId } from "../ids.ts";
import { Instant } from "../stored/date.ts";

const Orphaned = <T extends z.ZodType>(id: T) => z.object({ id, orphanedAt: Instant }).array().max(1_000);

export const SweepOrphanInlineV1 = z
  .object({
    v: z.literal(1),
    workspaceId: WorkspaceId,
    hostPageId: PageId,
    collections: Orphaned(CollectionId),
    views: Orphaned(ViewId),
  })
  .meta({
    id: "SweepOrphanInlineV1",
    description: "Job sweep-orphan-inline: trash inline databases and linked views of a host page that stayed orphaned since `orphanedAt`",
    examples: [
      {
        v: 1,
        workspaceId: "01950000-0000-7000-8000-000000000010",
        hostPageId: "01950000-0000-7000-8000-000000000030",
        collections: [{ id: "01950000-0000-7000-8000-000000000050", orphanedAt: "2026-12-09T11:00:00.000Z" }],
        views: [{ id: "01950000-0000-7000-8000-000000000080", orphanedAt: "2026-12-09T11:00:00.000Z" }],
      },
    ],
  });
export type SweepOrphanInlineV1 = z.infer<typeof SweepOrphanInlineV1>;

export const parseSweepOrphanInlineV1 = (raw: unknown): SweepOrphanInlineV1 => SweepOrphanInlineV1.parse(raw);
