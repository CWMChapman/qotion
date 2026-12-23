import { z } from "zod";
import { UserId } from "../../ids.ts";
import { Instant } from "../../stored/date.ts";
import { WorkspaceRole } from "../../stored/tenancy.ts";

const EXAMPLE_MEMBER = {
  userId: "01950000-0000-7000-8000-000000000002",
  name: "Grace Hopper",
  email: "grace@example.com",
  image: null,
  role: "member" as const,
  joinedAt: "2026-12-09T11:00:00.000Z",
};

export const Member = z
  .object({
    userId: UserId,
    name: z.string(),
    email: z.string(),
    image: z.string().nullable(),
    role: WorkspaceRole,
    joinedAt: Instant,
  })
  .meta({ id: "Member", description: "A workspace member with their role", examples: [EXAMPLE_MEMBER] });
export type Member = z.infer<typeof Member>;

export const ListMembersResponse = z
  .object({ members: z.array(Member) })
  .meta({ id: "ListMembersResponse", description: "Every member of the workspace", examples: [{ members: [EXAMPLE_MEMBER] }] });
export type ListMembersResponse = z.infer<typeof ListMembersResponse>;

export const UpdateMemberRoleRequest = z
  .strictObject({ role: WorkspaceRole })
  .meta({ id: "UpdateMemberRoleRequest", description: "Set a member's workspace role", examples: [{ role: "admin" }] });
export type UpdateMemberRoleRequest = z.infer<typeof UpdateMemberRoleRequest>;

export const UpdateMemberRoleResponse = z
  .object({ member: Member })
  .meta({
    id: "UpdateMemberRoleResponse",
    description: "The member after the role change",
    examples: [{ member: { ...EXAMPLE_MEMBER, role: "admin" } }],
  });
export type UpdateMemberRoleResponse = z.infer<typeof UpdateMemberRoleResponse>;
