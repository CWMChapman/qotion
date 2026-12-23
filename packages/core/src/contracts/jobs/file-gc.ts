import { z } from "zod";

export const FileGcPayload = z
  .object({ v: z.literal(1) })
  .meta({ id: "FileGcPayload", description: "Job file-gc: delete abandoned uploads and unreferenced files", examples: [{ v: 1 }] });
export type FileGcPayload = z.infer<typeof FileGcPayload>;

export const parseFileGcPayload = (raw: unknown): FileGcPayload => FileGcPayload.parse(raw);
