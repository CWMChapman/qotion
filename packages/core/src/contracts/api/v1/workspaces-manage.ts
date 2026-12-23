import { z } from "zod";
import { WorkspaceSummary } from "./workspaces.ts";

const EXAMPLE_WORKSPACE = {
  id: "01950000-0000-7000-8000-000000000011",
  slug: "design-team",
  name: "Design team",
  icon: "🎨",
  kind: "shared" as const,
  role: "owner" as const,
};

const Name = z.string().min(1).max(80);
const Icon = z.string().max(8);

export const CreateWorkspaceRequest = z
  .strictObject({ name: Name, icon: Icon.optional() })
  .meta({
    id: "CreateWorkspaceRequest",
    description: "Create a shared workspace; the caller becomes its owner",
    examples: [{ name: "Design team", icon: "🎨" }],
  });
export type CreateWorkspaceRequest = z.infer<typeof CreateWorkspaceRequest>;

export const CreateWorkspaceResponse = z
  .object({ workspace: WorkspaceSummary })
  .meta({
    id: "CreateWorkspaceResponse",
    description: "The created shared workspace",
    examples: [{ workspace: EXAMPLE_WORKSPACE }],
  });
export type CreateWorkspaceResponse = z.infer<typeof CreateWorkspaceResponse>;

export const UpdateWorkspaceRequest = z
  .strictObject({ name: Name.optional(), icon: Icon.nullable().optional() })
  .meta({
    id: "UpdateWorkspaceRequest",
    description: "Rename a workspace or change its icon (null clears the icon)",
    examples: [{ name: "Design" }],
  });
export type UpdateWorkspaceRequest = z.infer<typeof UpdateWorkspaceRequest>;

export const UpdateWorkspaceResponse = z
  .object({ workspace: WorkspaceSummary })
  .meta({
    id: "UpdateWorkspaceResponse",
    description: "The workspace after the update",
    examples: [{ workspace: { ...EXAMPLE_WORKSPACE, name: "Design" } }],
  });
export type UpdateWorkspaceResponse = z.infer<typeof UpdateWorkspaceResponse>;

export const DeleteWorkspaceRequest = z
  .strictObject({ confirmName: z.string().min(1).max(100) })
  .meta({
    id: "DeleteWorkspaceRequest",
    description: "Delete a shared workspace for everyone; confirmName must equal the workspace name",
    examples: [{ confirmName: "Design team" }],
  });
export type DeleteWorkspaceRequest = z.infer<typeof DeleteWorkspaceRequest>;
