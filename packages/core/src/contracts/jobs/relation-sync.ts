import { z } from "zod";
import { PropertyId, RowId, WorkspaceId } from "../ids.ts";
import { MAX_RELATED } from "../stored/relation.ts";

export const RelationSyncV1 = z
  .object({
    v: z.literal(1),
    workspaceId: WorkspaceId,
    /** The two-way property that was written (the other side is its pair). */
    propertyId: PropertyId,
    rowId: RowId,
    added: z.array(RowId).max(MAX_RELATED),
    removed: z.array(RowId).max(MAX_RELATED),
  })
  .meta({
    id: "RelationSyncV1",
    description: "Job relation-sync: mirror a change of a two-way relation onto the paired property of each target row",
    examples: [
      {
        v: 1,
        workspaceId: "01950000-0000-7000-8000-000000000010",
        propertyId: "01950000-0000-7000-8000-000000000070",
        rowId: "01950000-0000-7000-8000-000000000030",
        added: ["01950000-0000-7000-8000-000000000031"],
        removed: [],
      },
    ],
  });
export type RelationSyncV1 = z.infer<typeof RelationSyncV1>;

export const parseRelationSyncV1 = (raw: unknown): RelationSyncV1 => RelationSyncV1.parse(raw);
