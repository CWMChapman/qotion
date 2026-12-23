import { and, eq, sql } from "drizzle-orm";
import type { CollectionId } from "@tn/core/contracts";
import type { Scoped } from "../../../db/scoped.ts";
import { AppError } from "../../../errors.ts";
import { collections } from "./tables.ts";

/** Every template write bumps the collection's version, which `collection.templates_changed` carries. */
export async function bumpCollectionVersion(s: Scoped, id: CollectionId, at: Date): Promise<number> {
  const [row] = await s.tx.orm
    .update(collections)
    .set({ version: sql`${collections.version} + 1`, updatedAt: at })
    .where(and(eq(collections.workspaceId, s.workspaceId), eq(collections.id, id)))
    .returning({ version: collections.version });
  if (row === undefined) throw new AppError("NOT_FOUND");
  return row.version;
}
