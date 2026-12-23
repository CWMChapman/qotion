import {
  InvitationAcceptedDiffV1,
  type AcceptInvitationResponse,
  type InvitationStatus,
  type UserId,
  type WorkspaceId,
} from "@tn/core/contracts";
import { assignableInviteRoles, can } from "@tn/core/domain";
import { findByMutation } from "../../../db/activity.ts";
import type { Db } from "../../../db/client.ts";
import { actorId, type ActorCtx, type ServiceCtx } from "../../../db/ctx.ts";
import { scopedRead } from "../../../db/scoped.ts";
import type { WriteTx } from "../../../db/tx.ts";
import { withWrite, type WriteDeps } from "../../../db/withWrite.ts";
import { AppError } from "../../../errors.ts";
import { createWorkspaceAccess } from "../access.ts";
import { ensurePersonalTeamInTx } from "../personal-team.ts";
import { findById, findLiveById, insertMember, insertTeamMember, membership } from "../repo.ts";
import { settleSameEmail } from "./invite-guard.ts";
import {
  consumeInvitation,
  getInvitationTeamIds,
  lockInvitation,
  type InvitationRow,
} from "./repo.ts";

/** Structural copy of the identity user fields an accept/decline reads. */
export type InvitationUserRecord = {
  id: UserId;
  email: string;
  name: string;
  image: string | null;
  emailVerified: boolean;
};

export type AcceptDeps = {
  db: Db;
  write: WriteDeps;
  identity: { getUsersByIds: (db: Db | WriteTx, ids: UserId[]) => Promise<InvitationUserRecord[]> };
  newId: () => string;
};

/** User ctx accepted by `selfOp` (the only ctx these ops run under). */
export type InvitationSelfCtx = ActorCtx & { actor: { kind: "user" } };

export function computeStatus(row: InvitationRow, now: Date): InvitationStatus {
  if (row.acceptedAt !== null) return "used";
  if (row.revokedAt !== null) return "revoked";
  if (row.expiresAt <= now) return "expired";
  return "pending";
}

export function throwInactiveStatus(row: InvitationRow, now: Date): never {
  const status = computeStatus(row, now);
  if (status === "used") throw new AppError("INVITE_USED");
  if (status === "expired") throw new AppError("INVITE_EXPIRED");
  throw new AppError("INVITE_REVOKED");
}

/** A personal workspace has exactly one member, its owner: it is never invited into. */
export async function assertNotPersonal(conn: Db | WriteTx, workspaceId: WorkspaceId): Promise<void> {
  const workspace = await findById(conn, workspaceId);
  if (workspace === null) throw new AppError("NOT_FOUND");
  if (workspace.kind === "personal") throw new AppError("FORBIDDEN");
}

async function addAcceptedTeams(input: { tx: WriteTx; inv: InvitationRow; userId: UserId; at: Date }): Promise<void> {
  const { tx, inv, userId, at } = input;
  if (inv.invitedBy === null) return;
  const s = { tx, workspaceId: inv.workspaceId };
  const teamIds = await getInvitationTeamIds(scopedRead(tx.orm, inv.workspaceId), inv.id);
  const inviterActor = { kind: "user" as const, userId: inv.invitedBy };
  // On the open transaction: a second pooled connection from here can deadlock the pool.
  const access = createWorkspaceAccess({ orm: tx.orm });
  for (const teamId of teamIds) {
    const tf = await access.accessFacts({ userId: inv.invitedBy, workspaceId: inv.workspaceId }, teamId);
    if (tf.team !== undefined && tf.team.kind !== "personal" && can(inviterActor, "team.read", tf) && can(inviterActor, "team.manage", tf)) {
      await insertTeamMember(s, { teamId, userId, role: "member", at });
    }
  }
}

async function verifyAcceptPreconditions(
  deps: AcceptDeps,
  input: { tx: WriteTx; inv: InvitationRow; userId: UserId },
): Promise<void> {
  const { tx, inv, userId } = input;
  if (inv.mode === "strict") {
    const [user] = await deps.identity.getUsersByIds(tx, [userId]);
    if (user === undefined || !user.emailVerified || inv.email === null || user.email.trim().toLowerCase() !== inv.email) {
      throw new AppError("INVITE_EMAIL_MISMATCH");
    }
  }
  if (inv.invitedBy === null) throw new AppError("INVITE_REVOKED");
  const inviterMem = await membership(tx, inv.workspaceId, inv.invitedBy);
  if (inviterMem === null || !assignableInviteRoles(inviterMem.role).includes(inv.role)) {
    throw new AppError("INVITE_REVOKED");
  }
}

/**
 * The shared accept pipeline after an invitation row was found by token (or by id, after the inbox
 * email check): lock, inviter-still-member check, consume, insert member, personal team, teams.
 */
export async function acceptFound(
  deps: AcceptDeps,
  ctx: InvitationSelfCtx,
  found: InvitationRow,
): Promise<AcceptInvitationResponse> {
  const ws = await findLiveById(deps.db, found.workspaceId);
  if (ws === null) throw new AppError("INVITE_INVALID");
  if ((await membership(deps.db, found.workspaceId, ctx.actor.userId)) !== null) {
    return { workspaceId: ws.id, workspaceSlug: ws.slug, alreadyMember: true };
  }
  const writeCtx: ServiceCtx = { ...ctx, workspaceId: found.workspaceId };
  return withWrite(deps.write, writeCtx, {
    intent: { verb: "invitation.accepted", targetType: "invitation", targetId: found.id },
    run: async (tx, s) => {
      const inv = await lockInvitation(tx, found.id);
      if (inv === null) throw new AppError("INVITE_INVALID");
      // Rows created before the create-time guard must not be redeemable into a personal workspace.
      await assertNotPersonal(tx, inv.workspaceId);
      await verifyAcceptPreconditions(deps, { tx, inv, userId: ctx.actor.userId });
      const consumed = await consumeInvitation(tx, { id: inv.id, userId: ctx.actor.userId, now: ctx.now });
      if (consumed === null) {
        if (inv.acceptedAt !== null && (await findByMutation(tx, inv.workspaceId, actorId(ctx.actor), ctx.clientMutationId)) !== null) {
          const diff = InvitationAcceptedDiffV1.parse({ v: 1, invitationId: inv.id, userId: ctx.actor.userId, role: inv.role });
          return {
            result: { workspaceId: ws.id, workspaceSlug: ws.slug, alreadyMember: false },
            activity: { verb: "invitation.accepted", targetType: "invitation", targetId: inv.id, diff },
          };
        }
        throwInactiveStatus(inv, ctx.now);
      }
      await settleSameEmail(s, { getUsersByIds: deps.identity.getUsersByIds, inviteEmail: inv.email, userId: ctx.actor.userId, now: ctx.now });
      await insertMember(s, { userId: ctx.actor.userId, role: inv.role, at: ctx.now });
      await ensurePersonalTeamInTx(s, { userId: ctx.actor.userId, at: ctx.now, newId: deps.newId });
      await addAcceptedTeams({ tx, inv, userId: ctx.actor.userId, at: ctx.now });
      const diff = InvitationAcceptedDiffV1.parse({ v: 1, invitationId: inv.id, userId: ctx.actor.userId, role: inv.role });
      return {
        result: { workspaceId: ws.id, workspaceSlug: ws.slug, alreadyMember: false },
        activity: { verb: "invitation.accepted", targetType: "invitation", targetId: inv.id, diff },
      };
    },
    replay: async () => ({ workspaceId: ws.id, workspaceSlug: ws.slug, alreadyMember: false }),
  });
}
