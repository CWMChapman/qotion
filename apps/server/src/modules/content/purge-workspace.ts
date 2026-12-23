import type { WorkspaceId } from "@tn/core/contracts";
import { eq } from "drizzle-orm";
import type { Db } from "../../db/client.ts";
import { favorites } from "./favorites/tables.ts";
import { pages } from "./pages/tables.ts";
import { externalRefs } from "./tables.ts";

/**
 * Purge step (workspace delete, 30 days on): favorites, external refs, then every page in ONE statement.
 * `pages_parent_fk`/`pages_collection_fk` are NO ACTION, checked at statement end, so the whole tree
 * (rows, collections, views, embeds, docs, blocks, editors) goes in one DELETE.
 */
export async function purgeWorkspaceContent(
  db: Pick<Db, "orm">,
  workspaceId: WorkspaceId,
): Promise<void> {
  await db.orm.delete(favorites).where(eq(favorites.workspaceId, workspaceId));
  await db.orm.delete(externalRefs).where(eq(externalRefs.workspaceId, workspaceId));
  await db.orm.delete(pages).where(eq(pages.workspaceId, workspaceId));
}
