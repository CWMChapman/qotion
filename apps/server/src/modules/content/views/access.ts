import { PageId, type CollectionId } from "@tn/core/contracts";
import { can, type AccessFacts } from "@tn/core/domain";
import { subjectOf, type ServiceCtx } from "../../../db/ctx.ts";
import { AppError } from "../../../errors.ts";
import type { WorkspaceAccess } from "../../workspaces/index.ts";
import { pageAccessFacts, type PagesPort } from "../pages/access.ts";

export type ViewAccessDeps = {
  access: Pick<WorkspaceAccess, "accessFacts">;
  pagesPort: PagesPort;
};

export type ViewTarget = {
  collectionId: CollectionId;
  hostPageId: PageId | null;
};

async function livePageFacts(
  deps: ViewAccessDeps,
  ctx: ServiceCtx,
  pageId: PageId,
): Promise<AccessFacts> {
  const page = await deps.pagesPort.getFacts(pageId);
  if (page === null || page.workspaceId !== ctx.workspaceId || page.trashedAt !== null) {
    throw new AppError("NOT_FOUND");
  }
  if (ctx.actor.kind === "system") {
    return { workspaceId: ctx.workspaceId, membership: null };
  }
  const teamFacts = await deps.access.accessFacts(subjectOf(ctx), page.teamId);
  const facts = teamFacts.team === undefined ? teamFacts : pageAccessFacts(page, teamFacts.membership, teamFacts.team);
  if (facts.membership === null || !can(ctx.actor, "page.read", facts)) {
    throw new AppError("NOT_FOUND");
  }
  return facts;
}

/**
 * Resolves access facts for a view operation:
 * - own view (`hostPageId === null`): returns DB page facts (`op` checks `page.update` on DB page)
 * - linked view (`hostPageId !== null`): checks `can(page.read)` on DB page (skipped for system actor)
 *   and returns host page facts (`op` checks `page.update` on host page).
 * Missing, foreign, trashed, or unreadable DB/host pages all answer `NOT_FOUND`.
 */
export async function viewFacts(
  deps: ViewAccessDeps,
  ctx: ServiceCtx,
  view: ViewTarget,
): Promise<AccessFacts> {
  const dbFacts = await livePageFacts(deps, ctx, PageId.parse(view.collectionId));
  if (view.hostPageId === null) return dbFacts;
  return livePageFacts(deps, ctx, view.hostPageId);
}
