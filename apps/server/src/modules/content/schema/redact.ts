import type { WorkspaceId } from "@tn/core/contracts";
import type { Scoped } from "../../../db/scoped.ts";

/**
 * Strips `changed` and `row` from stored `row.created` / `row.updated` activity events for deleted
 * rows (keeps `changedIds`, ids, verb, and `diff` keys). Runs inside the caller's delete/purge tx.
 */
export async function redactRowActivity(
  s: Scoped,
  o: { workspaceId: WorkspaceId; targetIds: readonly string[] },
): Promise<void> {
  if (o.targetIds.length === 0) return;
  await s.tx.client.query(
    `UPDATE activity
        SET event = (event - 'changed' - 'row')
      WHERE workspace_id = $1
        AND event IS NOT NULL
        AND target_id = ANY($2::text[])
        AND event->>'event' IN ('row.created', 'row.updated')`,
    [o.workspaceId, o.targetIds],
  );
}
