import { z } from "zod";
import { PageId, WorkspaceId } from "../ids.ts";

export const DeriveBlocksPayload = z
  .object({ v: z.literal(1), workspaceId: WorkspaceId, pageId: PageId })
  .meta({
    id: "DeriveBlocksPayload",
    description: "Job derive-blocks: rebuild a page's blocks, body text and file references from its Yjs doc",
    examples: [{ v: 1, workspaceId: "01950000-0000-7000-8000-000000000010", pageId: "01950000-0000-7000-8000-000000000030" }],
  });
export type DeriveBlocksPayload = z.infer<typeof DeriveBlocksPayload>;

export const parseDeriveBlocksPayload = (raw: unknown): DeriveBlocksPayload => DeriveBlocksPayload.parse(raw);
