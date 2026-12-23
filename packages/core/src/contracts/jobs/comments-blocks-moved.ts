import { z } from "zod";
import { PageId, WorkspaceId } from "../ids.ts";

export const COMMENTS_BLOCKS_MOVED_MAX = 10_000;

export const CommentsBlocksMovedV1 = z
  .object({
    v: z.literal(1),
    workspaceId: WorkspaceId,
    fromPageId: PageId,
    toPageId: PageId,
    // Every moved block, descendants included.
    blockIds: z.array(z.string().min(1).max(64)).min(1).max(COMMENTS_BLOCKS_MOVED_MAX),
    // Old id -> new id for the moved blocks whose id was already taken in the target.
    renamed: z.record(z.string().min(1).max(64), z.string().min(1).max(64)).optional(),
  })
  .meta({
    id: "CommentsBlocksMovedV1",
    description: "Job comments-blocks-moved: move the comment threads anchored on moved blocks to the target page",
    examples: [
      {
        v: 1,
        workspaceId: "01950000-0000-7000-8000-000000000010",
        fromPageId: "01950000-0000-7000-8000-000000000030",
        toPageId: "01950000-0000-7000-8000-000000000031",
        blockIds: ["block-1"],
      },
    ],
  });
export type CommentsBlocksMovedV1 = z.infer<typeof CommentsBlocksMovedV1>;
