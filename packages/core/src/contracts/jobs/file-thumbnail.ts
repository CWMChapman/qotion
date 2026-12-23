import { z } from "zod";
import { FileId, WorkspaceId } from "../ids.ts";

export const FileThumbnailPayload = z
  .object({ v: z.literal(1), workspaceId: WorkspaceId, fileId: FileId })
  .meta({
    id: "FileThumbnailPayload",
    description: "Job file-thumbnail: strip metadata from a raster image and make its thumbnail",
    examples: [{ v: 1, workspaceId: "01950000-0000-7000-8000-000000000010", fileId: "01950000-0000-7000-8000-000000000040" }],
  });
export type FileThumbnailPayload = z.infer<typeof FileThumbnailPayload>;

export const parseFileThumbnailPayload = (raw: unknown): FileThumbnailPayload => FileThumbnailPayload.parse(raw);
