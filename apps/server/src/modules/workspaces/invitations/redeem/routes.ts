import {
  AcceptInvitationRequest,
  AcceptInvitationResponse,
  DeclineInvitationRequest,
  PreviewInvitationRequest,
  PreviewInvitationResponse,
} from "@tn/core/contracts";
import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { requireActor, type RateLimitConfig } from "../../../../http/request-ctx.ts";
import { routeSchema } from "../../../../http/route-doc.ts";
import type { InvitationInboxService } from "../inbox-service.ts";
import type { InvitationService } from "../service.ts";

const MUTATION_BODY_LIMIT = 16_384;
export const INVITES_REDEEM_LIMIT: RateLimitConfig = {
  bucket: "invites:redeem",
  max: 30,
  windowMs: 60 * 60_000,
  keyBy: "user",
};

const previewInvitationDoc = routeSchema({
  operationId: "previewInvitation",
  summary: "Preview an invitation by token",
  description:
    "Looks up an invitation by its token and returns workspace summary, masked email, status and membership state.",
  tags: ["invitations"],
  auth: "session",
  body: PreviewInvitationRequest,
  response: {
    status: 200,
    schema: PreviewInvitationResponse,
    description: "The invitation preview with masked email",
    example: {
      workspace: { name: "Design team", icon: "🎨" },
      inviterName: "Ada Lovelace",
      role: "member",
      mode: "strict",
      emailHint: "g***@example.com",
      status: "pending",
      alreadyMember: false,
    },
  },
  errors: ["INVITE_INVALID", "FORBIDDEN"],
});

const acceptInvitationDoc = routeSchema({
  operationId: "acceptInvitation",
  summary: "Accept an invitation by token",
  description:
    "Accepts an invitation by its token, adding the signed-in user to the workspace and eligible invitation teams.",
  tags: ["invitations"],
  auth: "session",
  body: AcceptInvitationRequest,
  response: {
    status: 200,
    schema: AcceptInvitationResponse,
    description: "The workspace joined and whether the caller was already a member",
    example: {
      workspaceId: "01950000-0000-7000-8000-000000000011",
      workspaceSlug: "design-team",
      alreadyMember: false,
    },
  },
  errors: [
    "INVITE_INVALID",
    "INVITE_EXPIRED",
    "INVITE_USED",
    "INVITE_REVOKED",
    "INVITE_EMAIL_MISMATCH",
    "FORBIDDEN",
  ],
});

export type RedeemRoutesDeps = {
  service: Pick<InvitationService, "preview" | "accept">;
  inbox: Pick<InvitationInboxService, "declineByToken">;
};

const declineInvitationByTokenDoc = routeSchema({
  operationId: "declineInvitationByToken",
  summary: "Decline an invitation by token",
  description:
    "Declines an invitation from its link. Only the invited, verified email may decline; link-only invitations cannot be declined this way.",
  tags: ["invitations"],
  auth: "session",
  body: DeclineInvitationRequest,
  response: { status: 204, description: "The invitation was declined" },
  errors: ["INVITE_INVALID", "INVITE_EXPIRED", "INVITE_USED", "INVITE_REVOKED", "INVITE_EMAIL_MISMATCH", "FORBIDDEN"],
});

export function redeemInvitationRoutes(deps: RedeemRoutesDeps): FastifyPluginAsync {
  return async (app) => {
    const typed = app.withTypeProvider<ZodTypeProvider>();

    typed.post(
      "/api/v1/invitations/preview",
      { bodyLimit: MUTATION_BODY_LIMIT, config: { rateLimit: INVITES_REDEEM_LIMIT }, schema: previewInvitationDoc },
      async (req) => deps.service.preview(requireActor(req), req.body),
    );

    typed.post(
      "/api/v1/invitations/accept",
      { bodyLimit: MUTATION_BODY_LIMIT, config: { rateLimit: INVITES_REDEEM_LIMIT }, schema: acceptInvitationDoc },
      async (req) => deps.service.accept(requireActor(req), req.body),
    );

    typed.post(
      "/api/v1/invitations/decline",
      { bodyLimit: MUTATION_BODY_LIMIT, config: { rateLimit: INVITES_REDEEM_LIMIT }, schema: declineInvitationByTokenDoc },
      async (req, reply) => {
        await deps.inbox.declineByToken(requireActor(req), req.body);
        return reply.code(204).send();
      },
    );
  };
}
