import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { WorkspaceId } from "@tn/core/contracts";
import type { WriteTx } from "./tx.ts";

/** The write handle tenant repo functions take: the open transaction plus the one workspace it may touch. */
export type Scoped = { tx: WriteTx; workspaceId: WorkspaceId };

/** The read handle: the shared ORM plus the one workspace a read may touch. */
export type ScopedRead = { orm: NodePgDatabase; workspaceId: WorkspaceId };

export function scoped(tx: WriteTx, workspaceId: WorkspaceId): Scoped {
  return { tx, workspaceId };
}

export function scopedRead(orm: NodePgDatabase, workspaceId: WorkspaceId): ScopedRead {
  return { orm, workspaceId };
}
