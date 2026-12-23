import type { PageId, TeamId } from "@tn/core/contracts";
import { can, type AccessFacts, type Actor } from "@tn/core/domain";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { ServiceCtx } from "../../../db/ctx.ts";
import { scopedRead, type ScopedRead } from "../../../db/scoped.ts";
import type { WriteDeps } from "../../../db/withWrite.ts";
import { AppError } from "../../../errors.ts";
import type { WorkspaceAccess } from "../../workspaces/index.ts";
import type { PagesPort } from "./access.ts";
import { pageAccessFacts } from "./access.ts";
import type { PagesHooks } from "./hooks.ts";

export type PageServiceDeps = {
  write: WriteDeps;
  db: { orm: NodePgDatabase };
  access: WorkspaceAccess;
  pagesPort: PagesPort;
  now: () => Date;
  newId: () => string;
  hooks: Pick<PagesHooks, "emitPagesAccessChanged" | "emitPageRestored">;
  /** Stores the live (not yet saved) edits of these pages; unset where no collab server runs. */
  flushDocs?: (pageIds: readonly PageId[]) => Promise<void>;
};

/** What every op of the pages service shares; built once per service. */
export type OpSupport = {
  deps: PageServiceDeps;
  read(ctx: ServiceCtx): ScopedRead;
  /** Access facts of the page's own team; unknown, foreign or invisible pages are 404. */
  pageFacts(ctx: ServiceCtx, pageId: PageId): Promise<AccessFacts>;
  /** Access facts of a team; an unknown or invisible team is 404. */
  teamFacts(ctx: ServiceCtx, teamId: TeamId): Promise<AccessFacts>;
};

export function userActor(ctx: ServiceCtx): Actor {
  if (ctx.actor.kind === "system") throw new AppError("FORBIDDEN");
  return ctx.actor;
}

/** A user/agent `run` only: a system ctx is refused before any read or write (Permission map, system ctx). */
export function userOnly<I, O>(
  run: (ctx: ServiceCtx, input: I, facts: AccessFacts) => Promise<O>,
): (ctx: ServiceCtx, input: I, facts: AccessFacts) => Promise<O> {
  return async (ctx, input, facts) => {
    userActor(ctx);
    return run(ctx, input, facts);
  };
}

export function createOpSupport(deps: PageServiceDeps): OpSupport {
  const teamFacts = async (ctx: ServiceCtx, teamId: TeamId): Promise<AccessFacts> => {
    const actor = userActor(ctx);
    const facts = await deps.access.accessFacts({ userId: actor.userId, workspaceId: ctx.workspaceId }, teamId);
    // A non-member falls through to the op's own NOT_FOUND; a team the viewer cannot see does not exist for them.
    if (facts.membership !== null && !can(actor, "page.read", facts)) throw new AppError("NOT_FOUND");
    return facts;
  };
  return {
    deps,
    read: (ctx) => scopedRead(deps.db.orm, ctx.workspaceId),
    teamFacts,
    async pageFacts(ctx, pageId) {
      const page = await deps.pagesPort.getFacts(pageId);
      if (page === null || page.workspaceId !== ctx.workspaceId) throw new AppError("NOT_FOUND");
      const facts = await teamFacts(ctx, page.teamId);
      return facts.team === undefined ? facts : pageAccessFacts(page, facts.membership, facts.team);
    },
  };
}
