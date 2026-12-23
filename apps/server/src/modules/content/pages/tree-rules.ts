import type { PageId, TeamId } from "@tn/core/contracts";
import { AppError } from "../../../errors.ts";
import type { PageParentType } from "./access.ts";
import type { Sibling } from "./position.ts";

export type DestinationInput = { teamId: TeamId; parentPageId: PageId | null; afterId: PageId | null };
export type DestinationParent = { id: PageId; teamId: TeamId; trashedAt: Date | null; parentType?: PageParentType };
export type Destination = { teamId: TeamId; parentType: "team" | "page"; parentPageId: PageId | null };

/**
 * Where a created or moved page lands: under a parent page the team is the parent's, so an
 * input team that differs, a trashed parent, or a parent inside the moving subtree (a cycle) is
 * `INVALID_PARENT`. `afterId` must be one of the destination's non-trashed `siblings` (never the moving
 * page itself), else 404. The caller loads `parent` (404 when it is not in the workspace).
 */
export function resolveDestination(o: {
  input: DestinationInput;
  parent: DestinationParent | null;
  movingIds: ReadonlySet<PageId>;
  siblings: readonly Sibling[];
}): Destination {
  const { input, parent } = o;
  if (input.afterId !== null && !o.siblings.some((sibling) => sibling.id === input.afterId)) {
    throw new AppError("NOT_FOUND");
  }
  if (input.parentPageId === null) return { teamId: input.teamId, parentType: "team", parentPageId: null };
  if (parent === null || parent.id !== input.parentPageId) throw new AppError("NOT_FOUND");
  if (o.movingIds.has(parent.id) || parent.trashedAt !== null || parent.teamId !== input.teamId || parent.parentType === "collection") {
    throw new AppError("INVALID_PARENT");
  }
  return { teamId: parent.teamId, parentType: "page", parentPageId: parent.id };
}
