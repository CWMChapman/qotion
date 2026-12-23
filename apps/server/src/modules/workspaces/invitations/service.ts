import {
  AcceptInvitationRequest,
  type AcceptInvitationResponse,
  CreateInvitationRequest,
  type CreateInvitationResponse,
  type Invitation,
  InvitationCreatedDiffV1,
  InvitationId,
  type InvitationLinkResponse,
  InvitationRevokedDiffV1,
  type InviteRole,
  type ListInvitationsResponse,
  PreviewInvitationRequest,
  type PreviewInvitationResponse,
  SendInviteEmailV1,
  type TeamId,
  type UserId,
} from "@tn/core/contracts";
import { assignableInviteRoles, can } from "@tn/core/domain";
import type { Db } from "../../../db/client.ts";
import { subjectOf, type ServiceCtx } from "../../../db/ctx.ts";
import { scopedRead, type Scoped } from "../../../db/scoped.ts";
import type { WriteTx } from "../../../db/tx.ts";
import { withWrite, type WriteDeps } from "../../../db/withWrite.ts";
import { AppError } from "../../../errors.ts";
import type { Jobs } from "../../../infra/jobs/port.ts";
import type { getUsersByIds } from "../../identity/index.ts";
import type { WorkspaceAccess } from "../access.ts";
import { op, selfOp, type Op, type SelfOp } from "../op.ts";
import { findLiveById, membership } from "../repo.ts";
import { createTeamGate, type TeamGate } from "../team-gate.ts";
import { acceptFound, assertNotPersonal, computeStatus, throwInactiveStatus } from "./accept.ts";
import { assertNotMember, reusePending, type ReuseInput } from "./invite-guard.ts";
import {
  countRecent,
  findByIdUnscoped,
  findInvitationByTokenHash,
  getById,
  insertInvitation,
  insertInvitationTeams,
  listPending,
  revoke,
  type InvitationRow,
} from "./repo.ts";
import { hashInviteToken, inviteLink, maskEmail, mintInviteToken, newNonce } from "./token.ts";

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const WORKSPACE_DAILY_LIMIT = 50;
const INVITER_EMAIL_DAILY_LIMIT = 50;
const RECIPIENT_EMAIL_DAILY_LIMIT = 5;

export type InvitationLog = {
  info: (obj: Record<string, unknown>, msg?: string) => void;
  warn: (obj: Record<string, unknown>, msg?: string) => void;
  error: (obj: Record<string, unknown>, msg?: string) => void;
};

type UserRecord = Awaited<ReturnType<typeof getUsersByIds>>[number];

export type InvitationServiceDeps = {
  db: Db;
  write: WriteDeps;
  jobs: Jobs;
  env: { inviteSecret: string; appUrl: string };
  identity: { getUsersByIds: (db: Db | WriteTx, ids: UserId[]) => Promise<UserRecord[]> };
  access: WorkspaceAccess;
  now: () => Date;
  newId: () => string;
  log: InvitationLog;
};

export type InviteEmailData = {
  to: string;
  workspaceName: string;
  inviterName: string | null;
  role: InviteRole;
  link: string;
  expiresAt: Date;
};

export type InvitationService = {
  create: Op<CreateInvitationRequest, CreateInvitationResponse>;
  list: Op<undefined, ListInvitationsResponse>;
  link: Op<{ invitationId: InvitationId }, InvitationLinkResponse>;
  revoke: Op<{ invitationId: InvitationId }, void>;
  preview: SelfOp<PreviewInvitationRequest, PreviewInvitationResponse>;
  accept: SelfOp<AcceptInvitationRequest, AcceptInvitationResponse>;
  /** Job-internal reader (send-invite-email has no workspaceId in payload). */
  loadEmailData(id: InvitationId): Promise<InviteEmailData | null>;
};

function toInvitationDto(row: InvitationRow, teamIds: TeamId[], now: Date): Invitation {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    email: row.email,
    role: row.role,
    mode: row.mode,
    teamIds,
    invitedBy: row.invitedBy,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    status: computeStatus(row, now),
  };
}

async function validateTeamIds(gate: TeamGate, ctx: ServiceCtx, teamIds: readonly TeamId[]): Promise<void> {
  if (ctx.actor.kind === "system") return;
  for (const teamId of teamIds) {
    const tf = await gate.teamFacts(ctx, { teamId });
    if (tf.team?.kind === "personal") throw new AppError("FORBIDDEN", "cannot invite to a personal team");
    if (!can(ctx.actor, "team.manage", tf)) throw new AppError("NOT_FOUND");
  }
}

async function checkCreateRateLimits(
  deps: InvitationServiceDeps,
  ctx: ServiceCtx,
  email: string | null,
): Promise<boolean> {
  const since = new Date(ctx.now.getTime() - DAY_MS);
  const wsCount = await countRecent(deps.db, { workspaceId: ctx.workspaceId }, since);
  if (wsCount >= WORKSPACE_DAILY_LIMIT) throw new AppError("RATE_LIMITED");
  if (email === null) return false;
  if (ctx.actor.kind === "user") {
    const inviterCount = await countRecent(deps.db, { invitedBy: ctx.actor.userId, hasEmail: true }, since);
    if (inviterCount >= INVITER_EMAIL_DAILY_LIMIT) throw new AppError("RATE_LIMITED");
  }
  const recipientCount = await countRecent(deps.db, { email }, since);
  return recipientCount < RECIPIENT_EMAIL_DAILY_LIMIT;
}

async function issueInvitation(
  deps: InvitationServiceDeps,
  s: Scoped,
  input: Omit<ReuseInput, "email"> & { email: string | null },
): Promise<InvitationRow> {
  const id = InvitationId.parse(deps.newId());
  const nonce = newNonce();
  const row = await insertInvitation(s, {
    id,
    email: input.email,
    role: input.role,
    mode: input.mode,
    nonce,
    tokenHash: hashInviteToken(mintInviteToken(deps.env.inviteSecret, id, nonce)),
    invitedBy: input.invitedBy,
    createdAt: input.now,
    expiresAt: new Date(input.now.getTime() + input.ttlMs),
  });
  await insertInvitationTeams(s, id, input.teamIds);
  return row;
}

function makeCreateOp(deps: InvitationServiceDeps, gate: TeamGate) {
  return op("workspace.manage_invites", gate.workspaceFacts, async (ctx, input: CreateInvitationRequest, facts) => {
    const parsed = CreateInvitationRequest.parse(input);
    await assertNotPersonal(deps.db, ctx.workspaceId);
    const actorRole = facts.membership?.role;
    if (actorRole === undefined || !assignableInviteRoles(actorRole).includes(parsed.role)) throw new AppError("ROLE_NOT_ALLOWED");
    const email = parsed.email === undefined ? null : parsed.email.trim().toLowerCase();
    const teamIds = [...new Set(parsed.teamIds ?? [])];
    await validateTeamIds(gate, ctx, teamIds);
    if (email !== null) await assertNotMember({ db: deps.db, getUsersByIds: deps.identity.getUsersByIds }, ctx.workspaceId, email);
    const shouldSendEmail = await checkCreateRateLimits(deps, ctx, email);

    return withWrite(deps.write, ctx, {
      intent: { verb: "invitation.created", targetType: "invitation" },
      run: async (tx, s) => {
        const invitedBy = subjectOf(ctx).userId;
        const wanted = { role: parsed.role, mode: parsed.mode, teamIds, invitedBy, now: ctx.now, ttlMs: INVITE_TTL_MS };
        const reused = email === null ? null : await reusePending(s, { ...wanted, email });
        const row = reused?.row ?? (await issueInvitation(deps, s, { ...wanted, email }));
        const { id } = row;
        const token = mintInviteToken(deps.env.inviteSecret, id, row.nonce);
        const emailSent = shouldSendEmail && (reused?.resend ?? true);
        if (emailSent) {
          await deps.jobs.enqueue(tx, "send-invite-email", SendInviteEmailV1.parse({ v: 1, invitationId: id }));
        }
        const diff = InvitationCreatedDiffV1.parse({
          v: 1,
          invitationId: id,
          role: parsed.role,
          mode: parsed.mode,
          emailHint: maskEmail(email),
          teamIds,
          emailSent,
        });
        return {
          result: { invitation: toInvitationDto(row, teamIds, ctx.now), link: inviteLink(deps.env.appUrl, token), emailSent },
          activity: { verb: "invitation.created", targetType: "invitation", targetId: id, diff },
        };
      },
      replay: async (tx, s, prior) => {
        const diff = InvitationCreatedDiffV1.parse(prior.diff);
        const found = await getById(scopedRead(tx.orm, s.workspaceId), diff.invitationId);
        if (found === null) throw new AppError("NOT_FOUND");
        const token = mintInviteToken(deps.env.inviteSecret, found.row.id, found.row.nonce);
        return {
          invitation: toInvitationDto(found.row, found.teamIds, ctx.now),
          link: inviteLink(deps.env.appUrl, token),
          emailSent: diff.emailSent,
        };
      },
    });
  });
}

function makeListOp(deps: InvitationServiceDeps, gate: TeamGate) {
  return op("workspace.manage_invites", gate.workspaceFacts, async (ctx) => {
    const items = await listPending(scopedRead(deps.db.orm, ctx.workspaceId), ctx.now);
    const visible = new Set(await deps.access.visibleTeamIds(subjectOf(ctx)));
    return {
      invitations: items.map(({ row, teamIds }) =>
        toInvitationDto(row, teamIds.filter((tid) => visible.has(tid)), ctx.now),
      ),
    };
  });
}

function makeLinkOp(deps: InvitationServiceDeps, gate: TeamGate) {
  return op("workspace.manage_invites", gate.workspaceFacts, async (ctx, input: { invitationId: InvitationId }) => {
    const found = await getById(scopedRead(deps.db.orm, ctx.workspaceId), input.invitationId);
    if (found === null) throw new AppError("NOT_FOUND");
    if (found.row.invitedBy !== subjectOf(ctx).userId && found.teamIds.length > 0) {
      const visible = new Set(await deps.access.visibleTeamIds(subjectOf(ctx)));
      if (found.teamIds.some((tid) => !visible.has(tid))) throw new AppError("NOT_FOUND");
    }
    if (computeStatus(found.row, ctx.now) !== "pending") throwInactiveStatus(found.row, ctx.now);
    const token = mintInviteToken(deps.env.inviteSecret, found.row.id, found.row.nonce);
    return { link: inviteLink(deps.env.appUrl, token) };
  });
}

function makeRevokeOp(deps: InvitationServiceDeps, gate: TeamGate) {
  return op("workspace.manage_invites", gate.workspaceFacts, async (ctx, input: { invitationId: InvitationId }) =>
    withWrite(deps.write, ctx, {
      intent: { verb: "invitation.revoked", targetType: "invitation", targetId: input.invitationId },
      run: async (_tx, s) => {
        const revoked = await revoke(s, input.invitationId, ctx.now);
        if (revoked === null) throw new AppError("NOT_FOUND");
        const diff = InvitationRevokedDiffV1.parse({ v: 1, invitationId: revoked.id, reason: "manual" });
        return {
          result: undefined,
          activity: { verb: "invitation.revoked", targetType: "invitation", targetId: revoked.id, diff },
        };
      },
      replay: async () => undefined,
    }),
  );
}

function makePreviewOp(deps: InvitationServiceDeps) {
  return selfOp(async (ctx, input: PreviewInvitationRequest) => {
    const { token } = PreviewInvitationRequest.parse(input);
    const inv = await findInvitationByTokenHash(deps.db, hashInviteToken(token));
    if (inv === null) throw new AppError("INVITE_INVALID");
    const ws = await findLiveById(deps.db, inv.workspaceId);
    if (ws === null) throw new AppError("INVITE_INVALID");
    const inviter = inv.invitedBy === null ? undefined : (await deps.identity.getUsersByIds(deps.db, [inv.invitedBy]))[0];
    const mem = await membership(deps.db, inv.workspaceId, ctx.actor.userId);
    return {
      workspace: { name: ws.name, icon: ws.icon },
      inviterName: inviter?.name ?? null,
      role: inv.role,
      mode: inv.mode,
      emailHint: maskEmail(inv.email),
      status: computeStatus(inv, ctx.now),
      alreadyMember: mem !== null,
    };
  });
}

function makeAcceptOp(deps: InvitationServiceDeps) {
  return selfOp(async (ctx, input: AcceptInvitationRequest) => {
    const { token } = AcceptInvitationRequest.parse(input);
    const found = await findInvitationByTokenHash(deps.db, hashInviteToken(token));
    if (found === null) throw new AppError("INVITE_INVALID");
    return acceptFound(deps, ctx, found);
  });
}

export function createInvitationService(deps: InvitationServiceDeps): InvitationService {
  const gate = createTeamGate(deps.access);
  return {
    create: makeCreateOp(deps, gate),
    list: makeListOp(deps, gate),
    link: makeLinkOp(deps, gate),
    revoke: makeRevokeOp(deps, gate),
    preview: makePreviewOp(deps),
    accept: makeAcceptOp(deps),
    async loadEmailData(id) {
      const inv = await findByIdUnscoped(deps.db, id);
      if (inv === null || inv.email === null || computeStatus(inv, deps.now()) !== "pending") return null;
      const ws = await findLiveById(deps.db, inv.workspaceId);
      if (ws === null) return null;
      const inviter = inv.invitedBy === null ? undefined : (await deps.identity.getUsersByIds(deps.db, [inv.invitedBy]))[0];
      const token = mintInviteToken(deps.env.inviteSecret, inv.id, inv.nonce);
      return {
        to: inv.email,
        workspaceName: ws.name,
        inviterName: inviter?.name ?? null,
        role: inv.role,
        link: inviteLink(deps.env.appUrl, token),
        expiresAt: inv.expiresAt,
      };
    },
  };
}
