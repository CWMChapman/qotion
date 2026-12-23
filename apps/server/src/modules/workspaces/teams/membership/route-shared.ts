import { TeamId, UserId, WorkspaceParams } from "@tn/core/contracts";
import type { RateLimitConfig } from "../../../../http/request-ctx.ts";
import type { WorkspaceAccess } from "../../access.ts";
import type { TeamMembershipService } from "./service.ts";

const WORKSPACE_ID = "01950000-0000-7000-8000-000000000010";
const TEAM_ID = "01950000-0000-7000-8000-000000000021";
const USER_ID = "01950000-0000-7000-8000-000000000002";

export const TEAMS_WRITE_LIMIT: RateLimitConfig = {
  bucket: "teams:write",
  max: 60,
  windowMs: 60_000,
  keyBy: "user",
};

export const TEAM_MUTATE_BODY_LIMIT = 16_384;

export const TeamParams = WorkspaceParams.extend({ teamId: TeamId }).meta({
  description: "Path parameters for a teamspace inside a workspace",
  examples: [{ workspaceId: WORKSPACE_ID, teamId: TEAM_ID }],
});

export const TeamMemberParams = TeamParams.extend({ userId: UserId }).meta({
  description: "Path parameters for a teamspace member or join requester",
  examples: [{ workspaceId: WORKSPACE_ID, teamId: TEAM_ID, userId: USER_ID }],
});

export type TeamMembershipRoutesDeps = {
  service: TeamMembershipService;
  access: Pick<WorkspaceAccess, "scopeCtx">;
};
