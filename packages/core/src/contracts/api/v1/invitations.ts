import { z } from "zod";
import { InvitationId, TeamId, UserId, WorkspaceId } from "../../ids.ts";
import { Instant } from "../../stored/date.ts";

const EXAMPLE_INVITATION = {
  id: "01950000-0000-7000-8000-000000000050",
  workspaceId: "01950000-0000-7000-8000-000000000011",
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
const EXAMPLE_TOKEN = "3q2-7wJm0aXk5Vn8Zt1Rb4Yc6Hd9Lf2Pg0Se3Ui7Oo";

export const InviteRole = z
  .enum(["admin", "member"])
  .meta({ id: "InviteRole", description: "Role an invitee receives; never owner" });
export type InviteRole = z.infer<typeof InviteRole>;

export const InviteMode = z
  .enum(["strict", "any"])
  .meta({ id: "InviteMode", description: "`strict`: only the invited, verified email may accept; `any`: any signed-in user with the link" });
export type InviteMode = z.infer<typeof InviteMode>;

export const InvitationStatus = z
  .enum(["pending", "expired", "used", "revoked"])
  .meta({ id: "InvitationStatus", description: "Lifecycle state of an invitation" });
export type InvitationStatus = z.infer<typeof InvitationStatus>;

// Output side: a client reading a status added later falls back to "unknown" instead of failing the whole body.
export const InvitationStatusRead = z
  .enum(["pending", "expired", "used", "revoked", "unknown"])
  .catch("unknown")
  .meta({ id: "InvitationStatusRead", description: "InvitationStatus as read by a client: any other value reads as `unknown`" });
export type InvitationStatusRead = z.infer<typeof InvitationStatusRead>;

export const Invitation = z
  .object({
    id: InvitationId,
    workspaceId: WorkspaceId,
    email: z.string().nullable(),
    role: InviteRole,
    mode: InviteMode,
    teamIds: z.array(TeamId),
    invitedBy: UserId.nullable(),
    createdAt: Instant,
    expiresAt: Instant,
    status: InvitationStatusRead,
  })
  .meta({
    id: "Invitation",
    description: "An invitation as shown to workspace managers; `teamIds` lists only teams the caller can read",
    examples: [EXAMPLE_INVITATION],
  });
export type Invitation = z.infer<typeof Invitation>;

export const CreateInvitationRequest = z
  .strictObject({
    email: z.email().max(254).optional(),
    role: InviteRole,
    mode: InviteMode,
    teamIds: z.array(TeamId).max(10).optional(),
  })
  .refine((v) => v.mode !== "strict" || v.email !== undefined, {
    path: ["email"],
    message: "A strict invitation needs an email",
  })
  .refine((v) => v.email !== undefined || v.role === "member", {
    path: ["role"],
    message: "A link-only invitation can only invite a member",
  })
  .meta({
    id: "CreateInvitationRequest",
    description: "Invite by email, or create a link-only invite (no email, member role, mode any)",
    examples: [{ email: "grace@example.com", role: "member", mode: "strict", teamIds: EXAMPLE_INVITATION.teamIds }],
  });
export type CreateInvitationRequest = z.infer<typeof CreateInvitationRequest>;

export const CreateInvitationResponse = z
  .object({ invitation: Invitation, link: z.string(), emailSent: z.boolean() })
  .meta({
    id: "CreateInvitationResponse",
    description: "The created invitation, its link (shown to the inviter) and whether an email was queued",
    examples: [{ invitation: EXAMPLE_INVITATION, link: EXAMPLE_LINK, emailSent: true }],
  });
export type CreateInvitationResponse = z.infer<typeof CreateInvitationResponse>;

export const ListInvitationsResponse = z
  .object({ invitations: z.array(Invitation) })
  .meta({
    id: "ListInvitationsResponse",
    description: "Pending invitations of the workspace",
    examples: [{ invitations: [EXAMPLE_INVITATION] }],
  });
export type ListInvitationsResponse = z.infer<typeof ListInvitationsResponse>;

export const InvitationLinkResponse = z
  .object({ link: z.string() })
  .meta({ id: "InvitationLinkResponse", description: "The invite link of a pending invitation", examples: [{ link: EXAMPLE_LINK }] });
export type InvitationLinkResponse = z.infer<typeof InvitationLinkResponse>;

const Token = z.string().min(20).max(128);

export const PreviewInvitationRequest = z
  .strictObject({ token: Token })
  .meta({ id: "PreviewInvitationRequest", description: "Look up an invitation by its link token", examples: [{ token: EXAMPLE_TOKEN }] });
export type PreviewInvitationRequest = z.infer<typeof PreviewInvitationRequest>;

export const PreviewInvitationResponse = z
  .object({
    workspace: z.object({ name: z.string(), icon: z.string().nullable() }),
    inviterName: z.string().nullable(),
    role: InviteRole,
    mode: InviteMode,
    emailHint: z.string().nullable(),
    status: InvitationStatusRead,
    alreadyMember: z.boolean(),
  })
  .meta({
    id: "PreviewInvitationResponse",
    description: "What an invitee may see before accepting; the email is masked",
    examples: [
      {
        workspace: { name: "Design team", icon: "🎨" },
        inviterName: "Ada Lovelace",
        role: "member",
        mode: "strict",
        emailHint: "g***@example.com",
        status: "pending",
        alreadyMember: false,
      },
    ],
  });
export type PreviewInvitationResponse = z.infer<typeof PreviewInvitationResponse>;

export const AcceptInvitationRequest = z
  .strictObject({ token: Token })
  .meta({ id: "AcceptInvitationRequest", description: "Accept an invitation by its link token", examples: [{ token: EXAMPLE_TOKEN }] });
export type AcceptInvitationRequest = z.infer<typeof AcceptInvitationRequest>;

export const AcceptInvitationResponse = z
  .object({ workspaceId: WorkspaceId, workspaceSlug: z.string(), alreadyMember: z.boolean() })
  .meta({
    id: "AcceptInvitationResponse",
    description: "The workspace the caller joined; `alreadyMember` when nothing changed",
    examples: [{ workspaceId: EXAMPLE_INVITATION.workspaceId, workspaceSlug: "design-team", alreadyMember: false }],
  });
export type AcceptInvitationResponse = z.infer<typeof AcceptInvitationResponse>;

const EXAMPLE_MY_INVITATION = {
  id: EXAMPLE_INVITATION.id,
  workspaceName: "Design team",
  workspaceIcon: "🎨",
  role: "member" as const,
  inviterName: "Ada Lovelace",
  expiresAt: EXAMPLE_INVITATION.expiresAt,
};

export const MyInvitation = z
  .object({
    id: InvitationId,
    workspaceName: z.string(),
    workspaceIcon: z.string().nullable(),
    role: InviteRole,
    inviterName: z.string().nullable(),
    expiresAt: Instant,
  })
  .meta({
    id: "MyInvitation",
    description: "A pending invitation addressed to the signed-in user's verified email",
    examples: [EXAMPLE_MY_INVITATION],
  });
export type MyInvitation = z.infer<typeof MyInvitation>;

export const MyInvitationList = z
  .object({ items: z.array(MyInvitation).max(50) })
  .meta({
    id: "MyInvitationList",
    description: "Pending invitations for the signed-in user, at most 50",
    examples: [{ items: [EXAMPLE_MY_INVITATION] }],
  });
export type MyInvitationList = z.infer<typeof MyInvitationList>;

export const DeclineInvitationRequest = z
  .strictObject({ token: Token })
  .meta({
    id: "DeclineInvitationRequest",
    description: "Decline an invitation by its link token; only the invited, verified email may decline",
    examples: [{ token: EXAMPLE_TOKEN }],
  });
export type DeclineInvitationRequest = z.infer<typeof DeclineInvitationRequest>;

// Path parameter, inlined into the OpenAPI spec (no registry id).
export const InvitationIdParam = z
  .object({ invitationId: InvitationId })
  .meta({
    description: "Path parameter: an invitation id",
    examples: [{ invitationId: EXAMPLE_INVITATION.id }],
  });
export type InvitationIdParam = z.infer<typeof InvitationIdParam>;
