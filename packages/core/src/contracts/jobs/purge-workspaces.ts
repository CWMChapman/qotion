import { z } from "zod";

export const PurgeWorkspacesV1 = z
  .object({ v: z.literal(1) })
  .meta({
    id: "PurgeWorkspacesV1",
    description: "Job purge-workspaces (daily 04:15): hard-delete workspaces soft-deleted 30+ days ago",
    examples: [{ v: 1 }],
  });
export type PurgeWorkspacesV1 = z.infer<typeof PurgeWorkspacesV1>;

export const parsePurgeWorkspacesV1 = (raw: unknown): PurgeWorkspacesV1 => PurgeWorkspacesV1.parse(raw);
