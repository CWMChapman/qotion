import type { PageId } from "@tn/core/contracts";
import type { TeamDeletingEvent } from "../../workspaces/index.ts";
import { positionLast } from "./position.ts";
import {
  listChildrenPositions,
  listTeamRootPages,
  lockTree,
  placeTeamRoot,
  restampTeam,
} from "./repo.ts";
import { trashSubtree } from "./trash.ts";

/**
 * Content side of a teamspace delete: `trash` sends every live root's subtree to the actor's Trash
 * (one group each), `move` appends the roots to the target team; then one UPDATE re-stamps the team
 * on every page (live, trashed, rows, templates). Returns the affected page ids.
 */
export function createTeamDeleteHandler(): (e: TeamDeletingEvent) => Promise<PageId[]> {
  return async ({ s, teamId, targetTeamId, trash, actorUserId, at }) => {
    await lockTree(s);
    const roots = await listTeamRootPages(s, teamId);
    if (trash) {
      for (const root of roots) await trashSubtree(s, root, { by: actorUserId, at });
    } else {
      let siblings = await listChildrenPositions(s, { teamId: targetTeamId, parentPageId: null });
      for (const root of roots) {
        const position = positionLast(siblings);
        await placeTeamRoot(s, { rootId: root.id, position, updatedBy: actorUserId, at });
        siblings = [...siblings, { id: root.id, position }];
      }
    }
    return restampTeam(s, { fromTeamId: teamId, toTeamId: targetTeamId });
  };
}
