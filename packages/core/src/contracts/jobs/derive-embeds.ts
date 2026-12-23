import { z } from "zod";
import { PageId, WorkspaceId } from "../ids.ts";

export const DeriveEmbedsV1 = z
  .object({ v: z.literal(1), workspaceId: WorkspaceId, pageId: PageId })
  .meta({
    id: "DeriveEmbedsV1",
    description: "Job derive-embeds: rebuild the database-view embeds of one page from its blocks (singleton per page)",
    examples: [{ v: 1, workspaceId: "01950000-0000-7000-8000-000000000010", pageId: "01950000-0000-7000-8000-000000000030" }],
  });
export type DeriveEmbedsV1 = z.infer<typeof DeriveEmbedsV1>;

export const parseDeriveEmbedsV1 = (raw: unknown): DeriveEmbedsV1 => DeriveEmbedsV1.parse(raw);
