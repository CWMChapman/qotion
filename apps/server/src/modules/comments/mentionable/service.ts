import {
  MENTIONABLE_MAX,
  TeamId,
  type MentionableQuery,
  type MentionableResponse,
  type MentionableUser,
  type PageId,
  type UserId,
  type WorkspaceId,
} from "@tn/core/contracts";
import { can, type AccessFacts } from "@tn/core/domain";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { ServiceCtx } from "../../../db/ctx.ts";
import { AppError } from "../../../errors.ts";
import type { PagesPort } from "../../content/index.ts";
import { op, type WorkspaceAccess } from "../../workspaces/index.ts";

export type MentionableUserRecord = {
  id: UserId;
  name: string;
  image: string | null;
};

export type MentionableDeps = {
  db: { orm: NodePgDatabase };
  pages: Pick<PagesPort, "getFacts">;
  workspaces: Pick<WorkspaceAccess, "accessFacts">;
  listMemberIds: (db: { orm: NodePgDatabase }, workspaceId: WorkspaceId) => Promise<UserId[]>;
  getUsersByIds: (db: { orm: NodePgDatabase }, ids: UserId[]) => Promise<MentionableUserRecord[]>;
};

async function readablePageFacts(
  deps: MentionableDeps,
  ctx: ServiceCtx,
  pageId: PageId,
): Promise<AccessFacts> {
  if (ctx.actor.kind === "system") throw new AppError("FORBIDDEN");
  const page = await deps.pages.getFacts(pageId);
  if (page === null || page.workspaceId !== ctx.workspaceId || page.trashedAt !== null) {
    throw new AppError("NOT_FOUND");
  }
  const facts = await deps.workspaces.accessFacts(
    { userId: ctx.actor.userId, workspaceId: ctx.workspaceId },
    page.teamId,
  );
  if (facts.membership === null || facts.team === undefined) throw new AppError("NOT_FOUND");
  if (!can({ kind: "user", userId: ctx.actor.userId }, "page.read", facts)) throw new AppError("NOT_FOUND");
  return facts;
}

/** Lists up to 20 workspace members matching `q` (case-insensitive literal substring) who can read `pageId`. */
export function createMentionableService(deps: MentionableDeps) {
  return {
    list: op(
      "page.read",
      (ctx, input: MentionableQuery) => readablePageFacts(deps, ctx, input.pageId),
      async (ctx, input, facts): Promise<MentionableResponse> => {
        if (facts.team === undefined) throw new AppError("NOT_FOUND");
        const teamId = TeamId.parse(facts.team.id);
        const memberIds = await deps.listMemberIds(deps.db, ctx.workspaceId);
        if (memberIds.length === 0) return { users: [] };

        const needle = input.q.toLowerCase();
        const candidates = await deps.getUsersByIds(deps.db, memberIds);
        const matched = candidates.filter((u) => u.name.toLowerCase().includes(needle));

        const users: MentionableUser[] = [];
        for (const candidate of matched) {
          if (users.length >= MENTIONABLE_MAX) break;
          const memberFacts = await deps.workspaces.accessFacts(
            { userId: candidate.id, workspaceId: ctx.workspaceId },
            teamId,
          );
          if (
            memberFacts.membership !== null &&
            memberFacts.team !== undefined &&
            can({ kind: "user", userId: candidate.id }, "page.read", memberFacts)
          ) {
            users.push({ id: candidate.id, name: candidate.name, image: candidate.image });
          }
        }
        return { users };
      },
    ),
  };
}

export type MentionableService = ReturnType<typeof createMentionableService>;
