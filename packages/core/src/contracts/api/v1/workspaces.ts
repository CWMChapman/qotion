import { z } from "zod";
import { TeamId, WorkspaceId } from "../../ids.ts";
import { TeamKind, TeamRole, TeamVisibility, WorkspaceRole } from "../../stored/tenancy.ts";

const EXAMPLE_WORKSPACE_ID = "01950000-0000-7000-8000-000000000010";
const EXAMPLE_TEAM_ID = "01950000-0000-7000-8000-000000000020";

const EXAMPLE_WORKSPACE = {
  id: EXAMPLE_WORKSPACE_ID,
  slug: "ada-1a2b",
  name: "Ada's workspace",
  icon: null,
  kind: "personal" as const,
  role: "owner" as const,
};

const EXAMPLE_TEAM = {
  id: EXAMPLE_TEAM_ID,
  name: "General",
  icon: null,
  visibility: "open" as const,
  kind: "team" as const,
  isDefault: true,
  myRole: "owner" as const,
};

// `kind`, `role`, `visibility` and `myRole` are closed enums by decision: a new value is a new
// field or route, never a new member, so readers need no `unknown` fallback here.
export const WorkspaceSummary = z
  .object({
    id: WorkspaceId,
    slug: z.string(),
    name: z.string(),
    icon: z.string().nullable(),
    kind: z.enum(["personal", "shared"]),
    role: WorkspaceRole,
  })
  .meta({
    id: "WorkspaceSummary",
    description: "Summary of a workspace the current user belongs to",
    examples: [EXAMPLE_WORKSPACE],
  });
export type WorkspaceSummary = z.infer<typeof WorkspaceSummary>;

export const TeamSummary = z
  .object({
    id: TeamId,
    name: z.string(),
    icon: z.string().nullable(),
    visibility: TeamVisibility,
    kind: TeamKind,
    isDefault: z.boolean(),
    myRole: TeamRole.nullable(),
  })
  .meta({
    id: "TeamSummary",
    description: "Summary of a visible team within a workspace",
    examples: [EXAMPLE_TEAM],
  });
export type TeamSummary = z.infer<typeof TeamSummary>;

export const WorkspacesResponse = z
  .object({
    workspaces: z.array(WorkspaceSummary),
    lastWorkspaceId: WorkspaceId.nullable().optional(),
  })
  .meta({
    id: "WorkspacesResponse",
    description: "Workspaces accessible to the current user and their last-opened workspace id",
    examples: [{ workspaces: [EXAMPLE_WORKSPACE], lastWorkspaceId: EXAMPLE_WORKSPACE_ID }],
  });
export type WorkspacesResponse = z.infer<typeof WorkspacesResponse>;

export const WorkspaceDetail = z
  .object({
    workspace: WorkspaceSummary,
    teams: z.array(TeamSummary),
  })
  .meta({
    id: "WorkspaceDetail",
    description: "Workspace summary and visible teams",
    examples: [{ workspace: EXAMPLE_WORKSPACE, teams: [EXAMPLE_TEAM] }],
  });
export type WorkspaceDetail = z.infer<typeof WorkspaceDetail>;

export const WorkspaceParams = z
  .object({
    workspaceId: WorkspaceId,
  })
  .meta({
    description: "Path parameters for workspace-scoped routes",
    examples: [{ workspaceId: EXAMPLE_WORKSPACE_ID }],
  });
export type WorkspaceParams = z.infer<typeof WorkspaceParams>;
