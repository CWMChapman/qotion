import { sql } from "drizzle-orm";
import type { WorkspaceId } from "@tn/core/contracts";
import { workspaceCounters } from "./tables.ts";
import type { WriteTx } from "./tx.ts";

/**
 * Next per-workspace activity sequence number (1, 2, …). The upsert takes the counter row's lock, so
 * concurrent writers of one workspace serialise here and the committed seqs have no gaps.
 */
export async function nextSeq(tx: WriteTx, workspaceId: WorkspaceId): Promise<number> {
  const rows = await tx.orm
    .insert(workspaceCounters)
    .values({ workspaceId, seq: 1 })
    .onConflictDoUpdate({
      target: workspaceCounters.workspaceId,
      set: { seq: sql`${workspaceCounters.seq} + 1` },
    })
    .returning({ seq: workspaceCounters.seq });
  const row = rows[0];
  if (row === undefined) throw new Error("nextSeq: counter upsert returned no row");
  return row.seq;
}
