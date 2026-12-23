import type { PageId } from "@tn/core/contracts";
import { and, eq, isNull } from "drizzle-orm";
import type { TeamDeletingHandler } from "../../workspaces/index.ts";
import { notifications } from "../tables.ts";

/**
 * Teamspace delete handler: removes the team's notices (`page_id` null). Page notices survive because
 * their pages are moved or trashed, not deleted.
 */
export function deleteTeamNotices(): TeamDeletingHandler {
  return async ({ s, teamId }) => {
    await s.tx.orm
      .delete(notifications)
      .where(
        and(
          eq(notifications.workspaceId, s.workspaceId),
          eq(notifications.teamId, teamId),
          isNull(notifications.pageId),
        ),
      );
    return [] satisfies PageId[];
  };
}
