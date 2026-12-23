import { PageId, type PropertyId, type TeamId } from "@tn/core/contracts";
import { can, type AccessFacts, type Actor } from "@tn/core/domain";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { ServiceCtx } from "../../../db/ctx.ts";
import { scopedRead, type ScopedRead } from "../../../db/scoped.ts";
import type { WriteDeps } from "../../../db/withWrite.ts";
import { AppError } from "../../../errors.ts";
import type { WorkspaceAccess } from "../../workspaces/index.ts";
import { pageAccessFacts, type PagesPort } from "../pages/access.ts";
import { getProperty } from "./repo.ts";

export type PropertyServiceDeps = {
  write: WriteDeps;
  db: { orm: NodePgDatabase };
  access: WorkspaceAccess;
  pagesPort: PagesPort;
  now: () => Date;
  newId: () => string;
};

export type OpSupport = {
  deps: PropertyServiceDeps;
  read(ctx: ServiceCtx): ScopedRead;
  pageFacts(ctx: ServiceCtx, pageId: PageId): Promise<AccessFacts>;
  propertyFacts(ctx: ServiceCtx, propertyId: PropertyId): Promise<AccessFacts>;
};

export function userActor(ctx: ServiceCtx): Actor {
  if (ctx.actor.kind === "system") throw new AppError("FORBIDDEN");
  return ctx.actor;
}

export function userOnly<I, O>(
  run: (ctx: ServiceCtx, input: I, facts: AccessFacts) => Promise<O>,
): (ctx: ServiceCtx, input: I, facts: AccessFacts) => Promise<O> {
  return async (ctx, input, facts) => {
    userActor(ctx);
    return run(ctx, input, facts);
  };
}

export function createOpSupport(deps: PropertyServiceDeps): OpSupport {
  const teamFacts = async (ctx: ServiceCtx, teamId: TeamId): Promise<AccessFacts> => {
    const actor = userActor(ctx);
    const facts = await deps.access.accessFacts({ userId: actor.userId, workspaceId: ctx.workspaceId }, teamId);
    if (facts.membership !== null && !can(actor, "page.read", facts)) throw new AppError("NOT_FOUND");
    return facts;
  };
  const pageFacts = async (ctx: ServiceCtx, pageId: PageId): Promise<AccessFacts> => {
    const page = await deps.pagesPort.getFacts(pageId);
    if (page === null || page.workspaceId !== ctx.workspaceId) throw new AppError("NOT_FOUND");
    const facts = await teamFacts(ctx, page.teamId);
    return facts.team === undefined ? facts : pageAccessFacts(page, facts.membership, facts.team);
  };
  return {
    deps,
    read: (ctx) => scopedRead(deps.db.orm, ctx.workspaceId),
    pageFacts,
    async propertyFacts(ctx, propertyId) {
      const prop = await getProperty(scopedRead(deps.db.orm, ctx.workspaceId), propertyId);
      if (prop === null) throw new AppError("NOT_FOUND");
      return pageFacts(ctx, PageId.parse(prop.collectionId));
    },
  };
}
