import { and, eq, inArray, isNull, or } from "drizzle-orm";
import { PageId } from "@tn/core/contracts";
import type { ScopedRead } from "../../../db/scoped.ts";
import { collections, pages } from "./tables.ts";

/**
 * The pages whose bodies a duplicate of `rootId` copies, level by level: the root, rows of any database in the
 * set, inline databases, and (with `includeChildren`) child pages. Mirrors the walk in `duplicate.ts`.
 */
export async function listDuplicateSourceIds(s: ScopedRead, o: { rootId: PageId; includeChildren: boolean }): Promise<PageId[]> {
  const seen = new Set<PageId>([o.rootId]);
  let frontier: PageId[] = [o.rootId];
  while (frontier.length > 0) {
    const found = await s.orm
      .select({ id: pages.id, collectionId: pages.collectionId, isInline: collections.isInline })
      .from(pages)
      .leftJoin(collections, and(eq(collections.workspaceId, pages.workspaceId), eq(collections.id, pages.id)))
      .where(
        and(
          eq(pages.workspaceId, s.workspaceId),
          isNull(pages.trashedAt),
          or(inArray(pages.parentPageId, frontier), inArray(pages.collectionId, frontier)),
        ),
      );
    frontier = found
      .filter((p) => o.includeChildren || p.collectionId !== null || p.isInline === true)
      .map((p) => PageId.parse(p.id))
      .filter((id) => !seen.has(id));
    for (const id of frontier) seen.add(id);
  }
  return [...seen];
}
