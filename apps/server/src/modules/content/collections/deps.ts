// What the collection service and its template ops are built from.
import type { PageId } from "@tn/core/contracts";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { WriteDeps } from "../../../db/withWrite.ts";
import type { WorkspaceAccess } from "../../workspaces/index.ts";
import type { PagesPort } from "../pages/access.ts";
import type { PagesHooks } from "../pages/hooks.ts";

export type CollectionServiceDeps = {
  write: WriteDeps;
  db: { orm: NodePgDatabase };
  access: WorkspaceAccess;
  pagesPort: PagesPort;
  now: () => Date;
  newId: () => string;
  inlineDbUnclaimedSeconds: number;
  /** Stores a template's live (not yet saved) edits before it is copied; unset where no collab server runs. */
  flushDocs?: (pageIds: readonly PageId[]) => Promise<void>;
  /** Told after a template delete, so open editors of it are closed; unset where no collab server runs. */
  hooks?: Pick<PagesHooks, "emitPagesAccessChanged">;
};
