import { TeamId, type UserId, type WorkspaceId } from "@tn/core/contracts";
import { keyBetween } from "@tn/core/domain";
import { sql } from "drizzle-orm";
import type { ServiceCtx } from "../../db/ctx.ts";
import type { Scoped } from "../../db/scoped.ts";
import { withWrite, type WriteDeps } from "../../db/withWrite.ts";
import { findPersonalTeam, isUniqueViolation, lastTeamPosition, type Conn } from "./repo.ts";
import { teamMembers, teams } from "./tables.ts";

export type PersonalTeamDeps = {
  orm: Conn["orm"];
  write: WriteDeps;
  newId: () => string;
  now: () => Date;
};

const PERSONAL_TEAM_UNIQUE = "teams_personal_uq";
const PERSONAL_TEAM_NAME = "Private";

/**
 * Ensures the user's personal team exists inside an active write transaction.
 * Idempotent: returns the existing personal team id when already present.
 */
export async function ensurePersonalTeamInTx(
  s: Scoped,
  input: { userId: UserId; at: Date; newId: () => string },
): Promise<TeamId> {
  const existing = await findPersonalTeam(s.tx, s.workspaceId, input.userId);
  if (existing !== null) return existing;

  const candidateId = TeamId.parse(input.newId());
  const position = keyBetween(await lastTeamPosition(s), null);
  const inserted = await s.tx.orm
    .insert(teams)
    .values({
      id: candidateId,
      workspaceId: s.workspaceId,
      name: PERSONAL_TEAM_NAME,
      visibility: "private",
      kind: "personal",
      ownerUserId: input.userId,
      isDefault: false,
      position,
      createdBy: input.userId,
      createdAt: input.at,
    })
    .onConflictDoNothing({
      target: [teams.workspaceId, teams.ownerUserId],
      where: sql`${teams.kind} = 'personal'`,
    })
    .returning({ id: teams.id });

  const teamId =
    inserted[0] !== undefined
      ? TeamId.parse(inserted[0].id)
      : await findPersonalTeam(s.tx, s.workspaceId, input.userId);
  if (teamId === null) {
    throw new Error(`failed to ensure personal team for user ${input.userId} in workspace ${s.workspaceId}`);
  }

  await s.tx.orm
    .insert(teamMembers)
    .values({
      workspaceId: s.workspaceId,
      teamId,
      userId: input.userId,
      role: "owner",
      createdAt: input.at,
    })
    .onConflictDoNothing();

  return teamId;
}

/**
 * Idempotently ensures a workspace member has their own personal team (`kind = 'personal'`).
 * Safe under concurrent calls: fast-paths when present, otherwise writes via `withWrite`.
 */
export async function ensurePersonalTeam(
  deps: PersonalTeamDeps,
  workspaceId: WorkspaceId,
  userId: UserId,
): Promise<TeamId> {
  const db = { orm: deps.orm };
  const existing = await findPersonalTeam(db, workspaceId, userId);
  if (existing !== null) return existing;

  const ctx: ServiceCtx = {
    actor: { kind: "user", userId },
    accountIndex: null,
    sessionId: null,
    requestId: deps.newId(),
    clientMutationId: `personal-team:${workspaceId}:${userId}`,
    now: deps.now(),
    workspaceId,
  };

  try {
    return await withWrite(deps.write, ctx, {
      intent: { verb: "team.created", targetType: "team" },
      run: async (_tx, s) => {
        const teamId = await ensurePersonalTeamInTx(s, { userId, at: ctx.now, newId: deps.newId });
        return {
          result: teamId,
          activity: { verb: "team.created", targetType: "team", targetId: teamId, teamId },
        };
      },
      replay: async (tx, s) => {
        const teamId = await findPersonalTeam(tx, s.workspaceId, userId);
        if (teamId === null) {
          return ensurePersonalTeamInTx(s, { userId, at: ctx.now, newId: deps.newId });
        }
        return teamId;
      },
    });
  } catch (err) {
    if (!isUniqueViolation(err, PERSONAL_TEAM_UNIQUE)) throw err;
    const raced = await findPersonalTeam(db, workspaceId, userId);
    if (raced === null) throw err;
    return raced;
  }
}
