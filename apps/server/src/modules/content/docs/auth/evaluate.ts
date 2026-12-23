import type { PageId, UserId } from "@tn/core/contracts";
import { can, type AccessFacts } from "@tn/core/domain";
import type { PageFacts } from "../../pages/access.ts";
import type { CollabDeps, FixedReasons, ReadOnlyReason } from "../collab/types.ts";

export type PageRights = { canRead: boolean; canUpdate: boolean };

export const NO_RIGHTS: PageRights = { canRead: false, canUpdate: false };

/** The two `can()` answers a collab connection depends on, from tenancy facts that already include the page's team. */
export function rightsFromFacts(userId: UserId, facts: AccessFacts): PageRights {
  const actor = { kind: "user", userId } as const;
  return { canRead: can(actor, "page.read", facts), canUpdate: can(actor, "page.update", facts) };
}

/** Rights of one user on one page, read fresh from the database (membership + the page's own team). */
export async function pageRights(
  deps: Pick<CollabDeps, "access">,
  userId: UserId,
  page: PageFacts,
): Promise<PageRights> {
  const facts = await deps.access.accessFacts({ userId, workspaceId: page.workspaceId }, page.teamId);
  return rightsFromFacts(userId, facts);
}

/**
 * Rights for many (user, page) pairs: tenancy is read once per distinct (user, team), not once per page or socket.
 * Pages missing from `pages` get no rights.
 */
export async function batchRights(
  deps: Pick<CollabDeps, "access">,
  pairs: ReadonlyArray<{ userId: UserId; pageId: PageId }>,
  pages: ReadonlyMap<PageId, PageFacts>,
): Promise<Map<string, PageRights>> {
  const distinct = new Map<string, { userId: UserId; page: PageFacts }>();
  for (const { userId, pageId } of pairs) {
    const page = pages.get(pageId);
    if (page !== undefined) distinct.set(`${userId}:${page.workspaceId}:${page.teamId}`, { userId, page });
  }
  const resolved = new Map<string, PageRights>();
  await Promise.all(
    [...distinct].map(async ([key, { userId, page }]) => {
      resolved.set(key, await pageRights(deps, userId, page));
    }),
  );
  const out = new Map<string, PageRights>();
  for (const { userId, pageId } of pairs) {
    const page = pages.get(pageId);
    const rights = page === undefined ? undefined : resolved.get(`${userId}:${page.workspaceId}:${page.teamId}`);
    out.set(rightsKey(userId, pageId), rights ?? NO_RIGHTS);
  }
  return out;
}

export const rightsKey = (userId: UserId, pageId: PageId): string => `${userId}:${pageId}`;

/** Why a connection must be read-only now, or null when it may write. The first matching reason wins. */
export function readOnlyReason(page: PageFacts, rights: PageRights, fixed: FixedReasons): ReadOnlyReason | null {
  if (!rights.canUpdate) return "permission";
  if (page.trashedAt !== null) return "trashed";
  if (fixed.editorOutdated) return "editor-outdated";
  if (fixed.tooLarge) return "too-large";
  return null;
}
