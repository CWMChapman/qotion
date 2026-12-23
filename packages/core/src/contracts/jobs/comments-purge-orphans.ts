import { z } from "zod";

export const CommentsPurgeOrphansV1 = z
  .object({ v: z.literal(1) })
  .meta({
    id: "CommentsPurgeOrphansV1",
    description: "Job comments-purge-orphans (daily 04:00): delete comment rows of pages that no longer exist and old mention tombstones",
    examples: [{ v: 1 }],
  });
export type CommentsPurgeOrphansV1 = z.infer<typeof CommentsPurgeOrphansV1>;

export const parseCommentsPurgeOrphansV1 = (raw: unknown): CommentsPurgeOrphansV1 => CommentsPurgeOrphansV1.parse(raw);
