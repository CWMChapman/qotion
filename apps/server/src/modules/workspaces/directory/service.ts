import type { UserId } from "@tn/core/contracts";
import type { Db } from "../../../db/client.ts";
import { subjectOf, type ServiceCtx } from "../../../db/ctx.ts";
import { scopedRead } from "../../../db/scoped.ts";
import type { WorkspaceAccess } from "../access.ts";
import { op } from "../op.ts";
import { listMemberUserIds } from "./repo.ts";

export type MemberNameEntry = { userId: UserId; name: string };

export type MemberDirectoryDeps = {
  db: Pick<Db, "orm">;
  access: Pick<WorkspaceAccess, "accessFacts">;
  getUsersByIds: (ids: UserId[]) => Promise<Array<{ id: UserId; name: string }>>;
};

/** Member directory service for MCP `list_users`: returns `{ userId, name }` only (never email or role). */
export function createMemberDirectory(deps: MemberDirectoryDeps) {
  const facts = async (ctx: ServiceCtx) => deps.access.accessFacts(subjectOf(ctx));

  const names = op<undefined, MemberNameEntry[]>("workspace.list_member_names", facts, async (ctx) => {
    const ids = await listMemberUserIds(scopedRead(deps.db.orm, ctx.workspaceId));
    const users = await deps.getUsersByIds(ids);
    return users.map((u) => ({ userId: u.id, name: u.name }));
  });

  return { names };
}

export type MemberDirectory = ReturnType<typeof createMemberDirectory>;
