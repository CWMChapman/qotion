import {
  DeclineInvitationRequest,
  InvitationDeclinedDiffV1,
  MyInvitation,
  MyInvitationList,
  type AcceptInvitationResponse,
  type InvitationId,
  type UserId,
} from "@tn/core/contracts";
import type { Db } from "../../../db/client.ts";
import type { ActorCtx, ServiceCtx } from "../../../db/ctx.ts";
import type { WriteTx } from "../../../db/tx.ts";
import { withWrite, type WriteDeps } from "../../../db/withWrite.ts";
import { AppError } from "../../../errors.ts";
import { selfOp, type SelfOp } from "../op.ts";
import { membership } from "../repo.ts";
import {
  acceptFound,
  computeStatus,
  throwInactiveStatus,
  type InvitationUserRecord,
} from "./accept.ts";
import {
  MY_INVITATIONS_LIMIT,
  declineInvitation,
  findByIdUnscoped,
  findInvitationByTokenHash,
  listPendingForEmail,
  lockInvitation,
  type InvitationRow,
} from "./repo.ts";
import { hashInviteToken } from "./token.ts";

export type InvitationInboxDeps = {
  db: Db;
  write: WriteDeps;
  identity: { getUsersByIds: (db: Db | WriteTx, ids: UserId[]) => Promise<InvitationUserRecord[]> };
  newId: () => string;
  now: () => Date;
};

export type InvitationInboxService = {
  listMine: SelfOp<undefined, MyInvitationList>;
  acceptById: SelfOp<{ invitationId: InvitationId }, AcceptInvitationResponse>;
  declineById: SelfOp<{ invitationId: InvitationId }, void>;
  declineByToken: SelfOp<DeclineInvitationRequest, void>;
};

type UserCtx = ActorCtx & { actor: { kind: "user" } };

/** The signed-in user's verified, lower-cased email, or `null` when unverified/unknown. */
async function verifiedEmail(deps: InvitationInboxDeps, userId: UserId): Promise<string | null> {
  const [user] = await deps.identity.getUsersByIds(deps.db, [userId]);
  if (user === undefined || !user.emailVerified) return null;
  return user.email.trim().toLowerCase();
}

/** An invitation addressed to the caller's verified email; unknown ids and link-only rows are invalid. */
async function ownInvitation(
  deps: InvitationInboxDeps,
  ctx: UserCtx,
  invitationId: InvitationId,
): Promise<InvitationRow> {
  const email = await verifiedEmail(deps, ctx.actor.userId);
  if (email === null) throw new AppError("INVITE_EMAIL_MISMATCH");
  const inv = await findByIdUnscoped(deps.db, invitationId);
  if (inv === null || inv.email === null) throw new AppError("INVITE_INVALID");
  if (inv.email !== email) throw new AppError("INVITE_EMAIL_MISMATCH");
  return inv;
}

async function declineInvitationFor(
  deps: InvitationInboxDeps,
  ctx: UserCtx,
  inv: InvitationRow,
): Promise<void> {
  const writeCtx: ServiceCtx = { ...ctx, workspaceId: inv.workspaceId };
  await withWrite(deps.write, writeCtx, {
    intent: { verb: "invitation.declined", targetType: "invitation", targetId: inv.id },
    run: async (tx) => {
      const locked = await lockInvitation(tx, inv.id);
      if (locked === null) throw new AppError("INVITE_INVALID");
      if (computeStatus(locked, writeCtx.now) !== "pending") throwInactiveStatus(locked, writeCtx.now);
      const declined = await declineInvitation(tx, {
        id: locked.id,
        userId: ctx.actor.userId,
        now: writeCtx.now,
      });
      if (declined === null) throwInactiveStatus(locked, writeCtx.now);
      const diff = InvitationDeclinedDiffV1.parse({
        v: 1,
        invitationId: locked.id,
        userId: ctx.actor.userId,
      });
      return {
        result: undefined,
        activity: { verb: "invitation.declined", targetType: "invitation", targetId: locked.id, diff },
      };
    },
    replay: async () => undefined,
  });
}

/** In-app invitations: list the caller's pending invites, accept/decline by id, decline by link token. */
export function createInvitationInbox(deps: InvitationInboxDeps): InvitationInboxService {
  return {
    listMine: selfOp<undefined, MyInvitationList>(async (ctx) => {
      const email = await verifiedEmail(deps, ctx.actor.userId);
      if (email === null) return { items: [] };
      const rows = await listPendingForEmail(deps.db, { email, now: deps.now() });
      const inviterIds = [...new Set(rows.flatMap((row) => (row.invitedBy === null ? [] : [row.invitedBy])))];
      const inviters = inviterIds.length === 0 ? [] : await deps.identity.getUsersByIds(deps.db, inviterIds);
      const nameById = new Map(inviters.map((user) => [user.id, user.name]));
      const items: MyInvitation[] = [];
      for (const row of rows) {
        // An invitation to a workspace the user already joined is moot.
        if ((await membership(deps.db, row.workspaceId, ctx.actor.userId)) !== null) continue;
        items.push(
          MyInvitation.parse({
            id: row.id,
            workspaceName: row.workspaceName,
            workspaceIcon: row.workspaceIcon,
            role: row.role,
            inviterName: row.invitedBy === null ? null : (nameById.get(row.invitedBy) ?? null),
            expiresAt: row.expiresAt.toISOString(),
          }),
        );
      }
      return { items: items.slice(0, MY_INVITATIONS_LIMIT) };
    }),

    acceptById: selfOp<{ invitationId: InvitationId }, AcceptInvitationResponse>(async (ctx, input) => {
      const inv = await ownInvitation(deps, ctx, input.invitationId);
      return acceptFound(deps, ctx, inv);
    }),

    declineById: selfOp<{ invitationId: InvitationId }, void>(async (ctx, input) => {
      const inv = await ownInvitation(deps, ctx, input.invitationId);
      await declineInvitationFor(deps, ctx, inv);
    }),

    declineByToken: selfOp<DeclineInvitationRequest, void>(async (ctx, input) => {
      const { token } = DeclineInvitationRequest.parse(input);
      const inv = await findInvitationByTokenHash(deps.db, hashInviteToken(token));
      if (inv === null) throw new AppError("INVITE_INVALID");
      // A forwarded link cannot decline for someone else, and a link-only invite has nobody to match.
      if (inv.email === null) throw new AppError("FORBIDDEN");
      const email = await verifiedEmail(deps, ctx.actor.userId);
      if (email === null || email !== inv.email) throw new AppError("INVITE_EMAIL_MISMATCH");
      await declineInvitationFor(deps, ctx, inv);
    }),
  };
}
