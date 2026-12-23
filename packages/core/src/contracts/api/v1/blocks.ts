import { z } from "zod";
import { PageId } from "../../ids.ts";

export const MOVE_BLOCKS_MAX = 200;

const PAGE_ID = "01950000-0000-7000-8000-000000000031";

const MovedBlockId = z.string().min(1).max(64);
const BlockIdList = z.array(MovedBlockId).min(1).max(MOVE_BLOCKS_MAX);

export const MoveBlocksBody = z
  .strictObject({
    blockIds: BlockIdList,
    targetPageId: PageId,
    // Absent = at the end of the target, null = at its start.
    afterBlockId: MovedBlockId.nullable().optional(),
  })
  .meta({
    id: "MoveBlocksBody",
    description: "Move blocks (with their children) to another page, after a block of it (null = start, omitted = end)",
    examples: [{ blockIds: ["block-1"], targetPageId: PAGE_ID }],
  });
export type MoveBlocksBody = z.infer<typeof MoveBlocksBody>;

export const MoveBlocksResponse = z
  .object({ targetPageId: PageId, blockIds: BlockIdList })
  .meta({
    id: "MoveBlocksResponse",
    description: "The target page and the ids the moved blocks have there",
    examples: [{ targetPageId: PAGE_ID, blockIds: ["block-1"] }],
  });
export type MoveBlocksResponse = z.infer<typeof MoveBlocksResponse>;
