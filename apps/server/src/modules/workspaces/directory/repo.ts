import { UserId } from "@tn/core/contracts";
import { asc, eq } from "drizzle-orm";
import type { ScopedRead } from "../../../db/scoped.ts";
import { workspaceMembers } from "../tables.ts";

/** User ids of all members in the scoped workspace, oldest join first (ties by user id). */
export async function listMemberUserIds(s: ScopedRead): Promise<UserId[]> {
  const rows = await s.orm
    .select({ userId: workspaceMembers.userId })
    .from(workspaceMembers)
    .where(eq(workspaceMembers.workspaceId, s.workspaceId))
    .orderBy(asc(workspaceMembers.createdAt), asc(workspaceMembers.userId));
  return rows.map((row) => UserId.parse(row.userId));
}
