import type { WorkspaceId } from "@tn/core/contracts";
import { eq } from "drizzle-orm";
import type { Db } from "../../db/client.ts";
import { digestRuns, notificationPrefs, notifications, pageWatches } from "./tables.ts";

/** Purge step (workspace delete, 30 days on): removes every notification-owned row of the workspace. */
export async function purgeWorkspaceNotifications(
  db: Pick<Db, "orm">,
  workspaceId: WorkspaceId,
): Promise<void> {
  await db.orm.delete(notifications).where(eq(notifications.workspaceId, workspaceId));
  await db.orm.delete(notificationPrefs).where(eq(notificationPrefs.workspaceId, workspaceId));
  await db.orm.delete(pageWatches).where(eq(pageWatches.workspaceId, workspaceId));
  await db.orm.delete(digestRuns).where(eq(digestRuns.workspaceId, workspaceId));
}
