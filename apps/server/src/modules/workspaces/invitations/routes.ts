import {
  AcceptInvitationResponse,
  CreateInvitationRequest,
  CreateInvitationResponse,
  InvitationId,
  InvitationIdParam,
  InvitationLinkResponse,
  ListInvitationsResponse,
  MyInvitationList,
  WorkspaceParams,
} from "@tn/core/contracts";
import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { requireActor, type RateLimitConfig } from "../../../http/request-ctx.ts";
import { routeSchema } from "../../../http/route-doc.ts";
import type { WorkspaceAccess } from "../access.ts";
import type { InvitationInboxService } from "./inbox-service.ts";
import type { InvitationService } from "./service.ts";
import { INVITES_REDEEM_LIMIT, redeemInvitationRoutes } from "./redeem/routes.ts";

const EXAMPLE_WORKSPACE_ID = "01950000-0000-7000-8000-000000000011";
const EXAMPLE_INVITATION = {
  id: "01950000-0000-7000-8000-000000000050",
  workspaceId: EXAMPLE_WORKSPACE_ID,
  email: "grace@example.com",
  role: "member" as const,
  mode: "strict" as const,
  teamIds: ["01950000-0000-7000-8000-000000000021"],
  invitedBy: "01950000-0000-7000-8000-000000000001",
  createdAt: "2026-12-09T11:00:00.000Z",
  expiresAt: "2026-12-16T11:00:00.000Z",
  status: "pending" as const,
};
const EXAMPLE_LINK = "http://localhost:4319/invite/3q2-7wJm0aXk5Vn8Zt1Rb4Yc6Hd9Lf2Pg0Se3Ui7Oo";

const MUTATION_BODY_LIMIT = 16_384;
const INVITES_CREATE_LIMIT: RateLimitConfig = { bucket: "invites:create", max: 20, windowMs: 60_000, keyBy: "user" };

const WorkspaceInvitationParams = WorkspaceParams.extend({ invitationId: InvitationId }).meta({
  description: "Path parameters of an invitation inside a workspace",
  examples: [{ workspaceId: EXAMPLE_WORKSPACE_ID, invitationId: EXAMPLE_INVITATION.id }],
});

const createInvitationDoc = routeSchema({
  operationId: "createInvitation",
  summary: "Create a workspace invitation",
  description:
    "Creates an email-addressed or link-only invitation for a workspace. " +
    "Requires workspace.manage_invites and team.manage on every listed teamId.",
  tags: ["invitations"],
  auth: "session",
  params: WorkspaceParams,
  body: CreateInvitationRequest,
  response: {
    status: 201,
    schema: CreateInvitationResponse,
    description: "The created invitation, its link and whether an email was queued",
    example: { invitation: EXAMPLE_INVITATION, link: EXAMPLE_LINK, emailSent: true },
  },
  errors: ["FORBIDDEN", "ROLE_NOT_ALLOWED", "NOT_FOUND"],
});

const listInvitationsDoc = routeSchema({
  operationId: "listInvitations",
  summary: "List pending workspace invitations",
  description:
    "Lists pending, unexpired, unrevoked invitations of the workspace. " +
    "Omits private teamIds the caller cannot read.",
  tags: ["invitations"],
  auth: "session",
  params: WorkspaceParams,
  response: {
    status: 200,
    schema: ListInvitationsResponse,
    description: "Pending invitations of the workspace",
    example: { invitations: [EXAMPLE_INVITATION] },
  },
  errors: ["FORBIDDEN", "NOT_FOUND"],
});

const getInvitationLinkDoc = routeSchema({
  operationId: "getInvitationLink",
  summary: "Get the invite link of a pending invitation",
  description:
    "Recomputes and returns the invite link for a pending invitation. " +
    "Restricted to the inviter or an admin who can read every carried team.",
  tags: ["invitations"],
  auth: "session",
  params: WorkspaceInvitationParams,
  response: {
    status: 200,
    schema: InvitationLinkResponse,
    description: "The invite link of the pending invitation",
    example: { link: EXAMPLE_LINK },
  },
  errors: ["FORBIDDEN", "NOT_FOUND", "INVITE_USED", "INVITE_EXPIRED", "INVITE_REVOKED"],
});

const revokeInvitationDoc = routeSchema({
  operationId: "revokeInvitation",
  summary: "Revoke a pending invitation",
  description: "Revokes a pending invitation in the workspace so its link can no longer be accepted.",
  tags: ["invitations"],
  auth: "session",
  method: "DELETE",
  params: WorkspaceInvitationParams,
  response: { status: 204, description: "The invitation was revoked" },
  errors: ["FORBIDDEN", "NOT_FOUND"],
});

export type InvitationsPluginDeps = {
  service: InvitationService;
  access: WorkspaceAccess;
  inbox: InvitationInboxService;
};

const EXAMPLE_MY_INVITATION = {
  id: EXAMPLE_INVITATION.id,
  workspaceName: "Design team",
  workspaceIcon: "🎨",
  role: "member" as const,
  inviterName: "Ada Lovelace",
  expiresAt: EXAMPLE_INVITATION.expiresAt,
};

const listMyInvitationsDoc = routeSchema({
  operationId: "listMyInvitations",
  summary: "List my pending invitations",
  description:
    "Lists pending invitations addressed to the signed-in user's verified email in live workspaces, newest first (at most 50).",
  tags: ["invitations"],
  auth: "session",
  response: {
    status: 200,
    schema: MyInvitationList,
    description: "The caller's pending invitations",
    example: { items: [EXAMPLE_MY_INVITATION] },
  },
  errors: [],
});

const acceptMyInvitationDoc = routeSchema({
  operationId: "acceptMyInvitation",
  summary: "Accept an invitation addressed to me",
  description:
    "Accepts an invitation addressed to the caller's verified email, adding them to the workspace and its eligible teams.",
  tags: ["invitations"],
  auth: "session",
  method: "POST",
  params: InvitationIdParam,
  response: {
    status: 200,
    schema: AcceptInvitationResponse,
    description: "The workspace joined and whether the caller was already a member",
    example: {
      workspaceId: EXAMPLE_INVITATION.workspaceId,
      workspaceSlug: "design-team",
      alreadyMember: false,
    },
  },
  errors: ["INVITE_INVALID", "INVITE_EXPIRED", "INVITE_USED", "INVITE_REVOKED", "INVITE_EMAIL_MISMATCH", "FORBIDDEN"],
});

const INVITE_DECLINE_ERRORS = ["INVITE_INVALID", "INVITE_EXPIRED", "INVITE_USED", "INVITE_REVOKED", "INVITE_EMAIL_MISMATCH", "FORBIDDEN"] as const;

const declineMyInvitationDoc = routeSchema({
  operationId: "declineMyInvitation",
  summary: "Decline an invitation addressed to me",
  description: "Declines an invitation addressed to the caller's verified email; only that email may decline it.",
  tags: ["invitations"],
  auth: "session",
  method: "POST",
  params: InvitationIdParam,
  response: { status: 204, description: "The invitation was declined" },
  errors: [...INVITE_DECLINE_ERRORS],
});

/** In-app invitations of the signed-in user (`/api/v1/me/invitations`). */
export function myInvitationRoutes(deps: { inbox: InvitationInboxService }): FastifyPluginAsync {
  return async (app) => {
    const typed = app.withTypeProvider<ZodTypeProvider>();

    typed.get(
      "/api/v1/me/invitations",
      { schema: listMyInvitationsDoc },
      async (req) => deps.inbox.listMine(requireActor(req), undefined),
    );

    typed.post(
      "/api/v1/me/invitations/:invitationId/accept",
      { bodyLimit: MUTATION_BODY_LIMIT, config: { rateLimit: INVITES_REDEEM_LIMIT }, schema: acceptMyInvitationDoc },
      async (req) => deps.inbox.acceptById(requireActor(req), { invitationId: req.params.invitationId }),
    );

    typed.post(
      "/api/v1/me/invitations/:invitationId/decline",
      { bodyLimit: MUTATION_BODY_LIMIT, config: { rateLimit: INVITES_REDEEM_LIMIT }, schema: declineMyInvitationDoc },
      async (req, reply) => {
        await deps.inbox.declineById(requireActor(req), { invitationId: req.params.invitationId });
        return reply.code(204).send();
      },
    );
  };
}

export function workspaceInvitationRoutes(deps: InvitationsPluginDeps): FastifyPluginAsync {
  return async (app) => {
    const typed = app.withTypeProvider<ZodTypeProvider>();

    typed.post(
      "/api/v1/workspaces/:workspaceId/invitations",
      { bodyLimit: MUTATION_BODY_LIMIT, config: { rateLimit: INVITES_CREATE_LIMIT }, schema: createInvitationDoc },
      async (req, reply) => {
        const ctx = await deps.access.scopeCtx(requireActor(req), req.params.workspaceId);
        return reply.code(201).send(await deps.service.create(ctx, req.body));
      },
    );

    typed.get(
      "/api/v1/workspaces/:workspaceId/invitations",
      { schema: listInvitationsDoc },
      async (req) => {
        const ctx = await deps.access.scopeCtx(requireActor(req), req.params.workspaceId);
        return deps.service.list(ctx, undefined);
      },
    );

    typed.get(
      "/api/v1/workspaces/:workspaceId/invitations/:invitationId/link",
      { schema: getInvitationLinkDoc },
      async (req) => {
        const ctx = await deps.access.scopeCtx(requireActor(req), req.params.workspaceId);
        return deps.service.link(ctx, { invitationId: req.params.invitationId });
      },
    );

    typed.delete(
      "/api/v1/workspaces/:workspaceId/invitations/:invitationId",
      { bodyLimit: MUTATION_BODY_LIMIT, config: { rateLimit: INVITES_CREATE_LIMIT }, schema: revokeInvitationDoc },
      async (req, reply) => {
        const ctx = await deps.access.scopeCtx(requireActor(req), req.params.workspaceId);
        await deps.service.revoke(ctx, { invitationId: req.params.invitationId });
        return reply.code(204).send();
      },
    );
  };
}

export function invitationsPlugin(deps: InvitationsPluginDeps): FastifyPluginAsync {
  return async (app) => {
    await app.register(workspaceInvitationRoutes(deps));
    await app.register(myInvitationRoutes({ inbox: deps.inbox }));
    await app.register(redeemInvitationRoutes({ service: deps.service, inbox: deps.inbox }));
  };
}
