import type { PageId, UserId, WorkspaceId } from "@tn/core/contracts";
import { can, type AccessFacts } from "@tn/core/domain";
import type { Db } from "../../../db/client.ts";
import type { AccessSubject } from "../../../db/ctx.ts";
import type { PageFacts } from "../../content/index.ts";

export interface RecipientAccess {
  /** The subset of `userIds` that can currently read the page. */
  filterReaders(
    db: Pick<Db, "orm">,
    opts: { workspaceId: WorkspaceId; pageId: PageId; userIds: readonly UserId[] },
  ): Promise<UserId[]>;
}

export interface RecipientAccessDeps {
  pages: {
    getFacts(pageId: PageId): Promise<PageFacts | null>;
  };
  workspaces: {
    accessFacts(subject: AccessSubject, teamId?: PageFacts["teamId"]): Promise<AccessFacts>;
  };
  /**
   * The same two ports reading through the caller's `db`. Needed when that is an open transaction (the digest):
   * a second pooled connection from there can deadlock the pool.
   */
  on?: (db: Pick<Db, "orm">) => Pick<RecipientAccessDeps, "pages" | "workspaces">;
}

/** Builds the recipient access filter used by watches, fan-out, inbox and delivery. */
export function createRecipientAccess(deps: RecipientAccessDeps): RecipientAccess {
  return {
    async filterReaders(db, opts) {
      if (opts.userIds.length === 0) return [];
      const { pages, workspaces } = deps.on?.(db) ?? deps;
      const page = await pages.getFacts(opts.pageId);
      if (page === null || page.trashedAt !== null || page.workspaceId !== opts.workspaceId) {
        return [];
      }
      const uniqueIds = [...new Set(opts.userIds)];
      const readers: UserId[] = [];
      for (const userId of uniqueIds) {
        const facts = await workspaces.accessFacts(
          { userId, workspaceId: opts.workspaceId },
          page.teamId,
        );
        if (can({ kind: "user", userId }, "page.read", facts)) {
          readers.push(userId);
        }
      }
      return readers;
    },
  };
}
