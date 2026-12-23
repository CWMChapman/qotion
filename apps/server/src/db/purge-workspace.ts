import type { WorkspaceId } from "@tn/core/contracts";
import { eq } from "drizzle-orm";
import type { Db } from "./client.ts";
import { activity, workspaceCounters } from "./tables.ts";

/** Purge step (workspace delete, 30 days on): the workspace's history and its seq counter. */
export async function purgeWorkspaceActivity(
  db: Pick<Db, "orm">,
  workspaceId: WorkspaceId,
): Promise<void> {
  await db.orm.delete(activity).where(eq(activity.workspaceId, workspaceId));
  await db.orm.delete(workspaceCounters).where(eq(workspaceCounters.workspaceId, workspaceId));
}
