import {
  InvitationRevokedDiffV1,
  Member,
  MemberRemovedDiffV1,
  MemberRoleChangedDiffV1,
  type InvitationId,
  type ListMembersResponse,
  type UpdateMemberRoleResponse,
  type UserId,
  type WorkspaceRole,
} from "@tn/core/contracts";
import { can, canSetRole } from "@tn/core/domain";
import { insertActivity } from "../../../db/activity.ts";
import { nextSeq } from "../../../db/counters.ts";
import { actorId, type ServiceCtx } from "../../../db/ctx.ts";
import { scopedRead, type Scoped } from "../../../db/scoped.ts";
import type { WriteTx } from "../../../db/tx.ts";
import { withWrite, type WriteDeps } from "../../../db/withWrite.ts";
import { AppError } from "../../../errors.ts";
import type { WorkspaceAccess } from "../access.ts";
import type { WorkspaceHooks } from "../hooks.ts";
import { op, type Op } from "../op.ts";
import { createTeamGate } from "../team-gate.ts";
import {
  countOwnersForUpdate,
  deleteMember,
  findMember,
  listMembers,
  revokePendingInvitesBy,
  setRole,
  type WorkspaceMemberRow,
} from "./repo.ts";
import type { Conn } from "../repo.ts";

export type MemberServiceDeps = {
  orm: Conn["orm"];
  write: WriteDeps;
  newId: () => string;
  /** Inside a write pass its transaction as `on`: a second pooled connection there can deadlock the pool. */
  users: { getUsersByIds(ids: UserId[], on?: Scoped["tx"]): Promise<UserRecord[]> };
  hooks: Pick<WorkspaceHooks, "emitAccessChanged">;
  access: Pick<WorkspaceAccess, "accessFacts">;
  log: { error(obj: unknown, msg: string): void };
};

/** Structural copy of the identity user record fields this service reads (avoids a circular inferred type). */
interface UserRecord {
  id: UserId;
  email: string;
  name: string;
  image: string | null;
  emailVerified: boolean;
}

export type SetMemberRoleInput = { userId: UserId; role: WorkspaceRole };
export type RemoveMemberInput = { userId: UserId };

export type MemberService = {
  list: Op<undefined, ListMembersResponse>;
  setRole: Op<SetMemberRoleInput, UpdateMemberRoleResponse>;
  remove: Op<RemoveMemberInput, void>;
};

function toMember(row: WorkspaceMemberRow, user: UserRecord | undefined): Member {
  if (user === undefined) throw new AppError("NOT_FOUND", "Member user record not found");
  return Member.parse({
    userId: row.userId,
    name: user.name,
    email: user.email,
    image: user.image,
    role: row.role,
    joinedAt: row.joinedAt.toISOString(),
  });
}

async function recordRevokedInvites(
  tx: WriteTx,
  ctx: ServiceCtx,
  opts: { invitationIds: InvitationId[]; reason: "inviter_removed" | "inviter_demoted"; newId: () => string },
): Promise<void> {
  const actor = actorId(ctx.actor);
  const actorClientId = ctx.actor.kind === "agent" ? ctx.actor.clientId : null;
  for (const invitationId of opts.invitationIds) {
    const seq = await nextSeq(tx, ctx.workspaceId);
    const diff = InvitationRevokedDiffV1.parse({ v: 1, invitationId, reason: opts.reason });
    await insertActivity(tx, {
      id: opts.newId(),
      seq,
      workspaceId: ctx.workspaceId,
      actorId: actor,
      actorKind: ctx.actor.kind,
      actorClientId,
      clientMutationId: `${ctx.clientMutationId}:revoke:${invitationId}`,
      requestId: ctx.requestId,
      at: ctx.now,
      verb: "invitation.revoked",
      targetType: "invitation",
      targetId: invitationId,
      diff,
    });
  }
}

async function emitAccessChangedSafe(deps: MemberServiceDeps, userId: UserId, ctx: ServiceCtx): Promise<void> {
  await deps.hooks
    .emitAccessChanged(userId, ctx.workspaceId)
    .catch((err) => deps.log.error({ err, userId, workspaceId: ctx.workspaceId }, "onAccessChanged failed"));
}

async function setRoleTx(
  deps: MemberServiceDeps,
  s: Scoped,
  opts: { ctx: ServiceCtx; input: SetMemberRoleInput; actorRole: WorkspaceRole },
) {
  const { ctx, input, actorRole } = opts;
  // Owner rows first (fixed order), then the target: two concurrent owner changes must not lock in opposite orders.
  const ownerCount = await countOwnersForUpdate(s);
  const target = await findMember(s, input.userId, { forUpdate: true });
  if (target === null) throw new AppError("NOT_FOUND");
  if (!canSetRole(actorRole, target.role, input.role)) throw new AppError("ROLE_NOT_ALLOWED");
  if (target.role === "owner" && input.role !== "owner" && ownerCount <= 1) throw new AppError("LAST_OWNER");
  if (target.role !== input.role) await setRole(s, input.userId, input.role);
  if (target.role !== "member" && input.role === "member") {
    const invitationIds = await revokePendingInvitesBy(s.tx, ctx.workspaceId, input.userId, ctx.now);
    await recordRevokedInvites(s.tx, ctx, { invitationIds, reason: "inviter_demoted", newId: deps.newId });
  }
  const [user] = await deps.users.getUsersByIds([input.userId], s.tx);
  const member = toMember({ ...target, role: input.role }, user);
  const diff = MemberRoleChangedDiffV1.parse({ v: 1, userId: input.userId, from: target.role, to: input.role });
  return {
    result: { member },
    activity: { verb: "member.role_changed", targetType: "member", targetId: input.userId, diff },
  };
}

async function removeMemberTx(
  deps: MemberServiceDeps,
  s: Scoped,
  opts: { ctx: ServiceCtx; input: RemoveMemberInput; actorRole: WorkspaceRole; isSelf: boolean },
) {
  const { ctx, input, actorRole, isSelf } = opts;
  // Owner rows first (fixed order), then the target; see setRoleTx.
  const ownerCount = await countOwnersForUpdate(s);
  const target = await findMember(s, input.userId, { forUpdate: true });
  if (target === null) throw new AppError("NOT_FOUND");
  if (!isSelf && actorRole === "admin" && target.role === "owner") throw new AppError("ROLE_NOT_ALLOWED");
  if (target.role === "owner" && ownerCount <= 1) throw new AppError("LAST_OWNER");
  await deleteMember(s, input.userId);
  const invitationIds = await revokePendingInvitesBy(s.tx, ctx.workspaceId, input.userId, ctx.now);
  await recordRevokedInvites(s.tx, ctx, { invitationIds, reason: "inviter_removed", newId: deps.newId });
  const diff = MemberRemovedDiffV1.parse({ v: 1, userId: input.userId });
  return {
    result: undefined,
    activity: {
      verb: isSelf ? "member.left" : "member.removed",
      targetType: "member",
      targetId: input.userId,
      diff,
    },
  };
}

export function createMemberService(deps: MemberServiceDeps): MemberService {
  const { workspaceFacts } = createTeamGate(deps.access);

  return {
    list: op("workspace.list_members", workspaceFacts, async (ctx) => {
      const rows = await listMembers(scopedRead(deps.orm, ctx.workspaceId));
      const users = await deps.users.getUsersByIds(rows.map((r) => r.userId));
      const byId = new Map(users.map((u) => [u.id, u]));
      return { members: rows.map((r) => toMember(r, byId.get(r.userId))) };
    }),

    setRole: op("workspace.manage_members", workspaceFacts, async (ctx, input, facts) => {
      const actorRole: WorkspaceRole = facts.membership?.role ?? "owner";
      const result = await withWrite(deps.write, ctx, {
        intent: { verb: "member.role_changed", targetType: "member", targetId: input.userId },
        run: (_tx, s) => setRoleTx(deps, s, { ctx, input, actorRole }),
        replay: async (_tx, s) => {
          const row = await findMember(s, input.userId);
          if (row === null) throw new AppError("NOT_FOUND");
          const [user] = await deps.users.getUsersByIds([input.userId], s.tx);
          return { member: toMember(row, user) };
        },
      });
      await emitAccessChangedSafe(deps, input.userId, ctx);
      return result;
    }),

    remove: op("workspace.read", workspaceFacts, async (ctx, input, facts) => {
      const isSelf = ctx.actor.kind !== "system" && ctx.actor.userId === input.userId;
      if (!isSelf && ctx.actor.kind !== "system" && !can(ctx.actor, "workspace.manage_members", facts)) {
        throw new AppError("FORBIDDEN");
      }
      const actorRole: WorkspaceRole = facts.membership?.role ?? "owner";
      const verb = isSelf ? "member.left" : "member.removed";
      await withWrite(deps.write, ctx, {
        intent: { verb, targetType: "member", targetId: input.userId },
        run: (_tx, s) => removeMemberTx(deps, s, { ctx, input, actorRole, isSelf }),
        replay: async () => undefined,
      });
      await emitAccessChangedSafe(deps, input.userId, ctx);
    }),
  };
}
