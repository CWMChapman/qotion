import { z } from "zod";

export const PurgeTrashPayload = z
  .object({ v: z.literal(1) })
  .meta({ id: "PurgeTrashPayload", description: "Job purge-trash: delete page trash groups older than 30 days", examples: [{ v: 1 }] });
export type PurgeTrashPayload = z.infer<typeof PurgeTrashPayload>;

export const parsePurgeTrashPayload = (raw: unknown): PurgeTrashPayload => PurgeTrashPayload.parse(raw);
