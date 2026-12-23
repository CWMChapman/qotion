import { PageId } from "@tn/core/contracts";
import { redactActivityTitles } from "../../../db/activity.ts";
import type { Scoped } from "../../../db/scoped.ts";
import { AppError } from "../../../errors.ts";
import { redactRowActivity } from "../schema/redact.ts";
import { positionLast } from "./position.ts";
import {
  deleteSubtree,
  descendantIds,
  detachNestedGroups,
  getPage,
  listChildrenPositions,
  restoreGroup,
  trashGroup,
  type PageRow,
  type Placement,
} from "./repo.ts";

export type RestoredTo = "original" | "team-root";
export type RestoreResult = { page: PageRow; restoredIds: PageId[]; restoredTo: RestoredTo };

/** Trash X: X and every non-trashed descendant become one group rooted at X. */
export async function trashSubtree(s: Scoped, page: PageRow, o: { by: string | null; at: Date }): Promise<PageId[]> {
  if (page.trashedAt !== null) throw new AppError("PAGE_TRASHED");
  const ids = await descendantIds(s, page.id);
  return trashGroup(s, { rootId: page.id, ids, by: o.by, at: o.at });
}

/**
 * Restore X: a group root restores its whole group, a child of another group only its own
 * subtree. It returns to its original parent while that parent exists, is live and in the same team;
 * otherwise it lands after the last page at the root of its team.
 */
export async function restoreSubtree(s: Scoped, page: PageRow, o: { updatedBy: string; at: Date }): Promise<RestoreResult> {
  if (page.trashedAt === null || page.trashedRootId === null) throw new AppError("NOT_TRASHED");
  const ids = await descendantIds(s, page.id, page.trashedRootId);
  const target = await restoreTarget(s, page);
  const restoredIds = await restoreGroup(s, {
    ids,
    root: target.placement === null ? null : { id: page.id, placement: target.placement },
    updatedBy: o.updatedBy,
    at: o.at,
  });
  const restored = await getPage(s, page.id);
  if (restored === null) throw new Error("restoreSubtree: page vanished inside its transaction");
  return { page: restored, restoredIds, restoredTo: target.to };
}

/** `placement` is `null` when the page keeps the parent and position it has. */
async function restoreTarget(s: Scoped, page: PageRow): Promise<{ to: RestoredTo; placement: Placement | null }> {
  if (page.parentType === "collection") {
    const dbPage = page.collectionId === null ? null : await getPage(s, PageId.parse(page.collectionId));
    if (dbPage === null || dbPage.trashedAt !== null) {
      throw new AppError("PAGE_TRASHED", "Collection page is trashed", { reason: "PARENT_TRASHED" });
    }
    return { to: "original", placement: null };
  }
  if (page.parentType !== "page" || page.parentPageId === null) return { to: "original", placement: null };
  const parent = await getPage(s, page.parentPageId);
  if (parent !== null && parent.trashedAt === null && parent.teamId === page.teamId) return { to: "original", placement: null };
  const siblings = await listChildrenPositions(s, { teamId: page.teamId, parentPageId: null });
  return { to: "team-root", placement: { parentType: "team", parentPageId: null, position: positionLast(siblings) } };
}

/** Delete forever X: the whole descendant subtree in one statement, then the title tombstone. */
export async function deleteTrashedSubtree(s: Scoped, page: PageRow): Promise<PageId[]> {
  if (page.trashedAt === null) throw new AppError("NOT_TRASHED");
  const ids = await descendantIds(s, page.id);
  await deleteSubtree(s, ids);
  await redactActivityTitles(s.tx, s.workspaceId, ids);
  await redactRowActivity(s, { workspaceId: s.workspaceId, targetIds: ids });
  return ids;
}

/**
 * Purge one expired group: nested group roots that are not yet expired are first detached to
 * their team root (kept, still trashed), then the rest of the subtree is deleted and redacted.
 */
export async function purgeGroup(s: Scoped, root: PageRow, cutoff: Date): Promise<PageId[]> {
  const subtree = await descendantIds(s, root.id);
  await detachNestedGroups(s, { ids: subtree, exceptRoot: root.id, keepNewerThan: cutoff });
  const ids = await descendantIds(s, root.id);
  await deleteSubtree(s, ids);
  await redactActivityTitles(s.tx, s.workspaceId, ids);
  await redactRowActivity(s, { workspaceId: s.workspaceId, targetIds: ids });
  return ids;
}
