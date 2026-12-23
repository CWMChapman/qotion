import { z } from "zod";
import { RowId, WorkspaceId } from "../ids.ts";

export const DERIVE_ROW_SEARCH_MAX_ROWS = 1_000;

export const DeriveRowSearchV1 = z
  .object({ v: z.literal(1), workspaceId: WorkspaceId, rowIds: z.array(RowId).min(1).max(DERIVE_ROW_SEARCH_MAX_ROWS) })
  .meta({
    id: "DeriveRowSearchV1",
    description: "Job derive-row-search: rebuild the search text of database rows (1 to 1,000 per job)",
    examples: [{ v: 1, workspaceId: "01950000-0000-7000-8000-000000000010", rowIds: ["01950000-0000-7000-8000-000000000031"] }],
  });
export type DeriveRowSearchV1 = z.infer<typeof DeriveRowSearchV1>;

export const parseDeriveRowSearchV1 = (raw: unknown): DeriveRowSearchV1 => DeriveRowSearchV1.parse(raw);
