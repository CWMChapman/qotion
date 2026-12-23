import type { TeamVisibility, WorkspaceRole } from "@tn/core/contracts";

// Pure role caps. `can()` answers "may this actor manage invites/members at all"; these answer
// "which roles may they hand out", using the target's role, which is a service-loaded fact outside AccessFacts.

export const WORKSPACE_ROLE_RANK: Readonly<Record<WorkspaceRole, number>> = { member: 0, admin: 1, owner: 2 };

/** Roles an actor of `actorRole` may put on an invitation. Owner is never invitable. */
export function assignableInviteRoles(actorRole: WorkspaceRole): readonly ("admin" | "member")[] {
  return actorRole === "member" ? [] : ["admin", "member"];
}

/** Whether `actorRole` may change a member currently `targetCurrentRole` to `newRole`. Owner: anything; admin: only between admin and member, never touching an owner. */
export function canSetRole(actorRole: WorkspaceRole, targetCurrentRole: WorkspaceRole, newRole: WorkspaceRole): boolean {
  if (actorRole === "owner") return true;
  if (actorRole === "member") return false;
  return targetCurrentRole !== "owner" && newRole !== "owner";
}

/** What joining a team means for a non-member: open joins, closed files a request, private is not joinable. */
export function teamJoinOutcome(visibility: TeamVisibility): "join" | "request" | "deny" {
  switch (visibility) {
    case "open":
      return "join";
    case "closed":
      return "request";
    case "private":
      return "deny";
  }
}
