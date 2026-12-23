import type { WorkspaceRole } from "@tn/core/contracts";
import { AGENT_ACCESS, type AccessFacts, type Action, type Actor } from "./actions.ts";

type PolicyFn = (role: WorkspaceRole, team: AccessFacts["team"]) => boolean;

const ALLOWED_WORKSPACE_ROLES: Record<WorkspaceRole, true> = {
  owner: true,
  admin: true,
  member: true,
};

const isMember: PolicyFn = (role) => Object.hasOwn(ALLOWED_WORKSPACE_ROLES, role);
const isAdminOrOwner: PolicyFn = (role) => role === "owner" || role === "admin";
const isTeamVisible: PolicyFn = (_role, team) =>
  team !== undefined && (team.visibility === "open" || team.membership !== null);
const canDeletePageForever: PolicyFn = (role, team) =>
  isTeamVisible(role, team) && (isAdminOrOwner(role, team) || team?.membership?.role === "owner");

const POLICY: Record<Action, PolicyFn> = {
  "workspace.read": isMember,
  "workspace.update": isAdminOrOwner,
  "workspace.delete": (role) => role === "owner",
  "workspace.manage_members": isAdminOrOwner,
  "workspace.manage_invites": isAdminOrOwner,
  "workspace.manage_tokens": isMember,
  "workspace.manage_grants": isMember,
  "workspace.list_members": isMember,
  "workspace.list_member_names": isMember,
  "team.create": isMember,
  "team.read": (_role, team) =>
    team !== undefined && (team.visibility === "open" || team.visibility === "closed" || team.membership !== null),
  "team.join": (_role, team) => team !== undefined && team.visibility === "open",
  "team.request_join": (_role, team) =>
    team !== undefined && team.visibility === "closed" && team.membership === null,
  "team.manage": (role, team) =>
    team !== undefined && (isAdminOrOwner(role, team) || team.membership?.role === "owner"),
  "page.read": isTeamVisible,
  "page.create": isTeamVisible,
  "page.update": isTeamVisible,
  "page.move": isTeamVisible,
  "page.trash": isTeamVisible,
  "page.restore": isTeamVisible,
  "page.delete_forever": canDeletePageForever,
  // Comment actions evaluate as page.read on the page facts; the author/admin clause lives in comments.ts.
  "comment.read": isTeamVisible,
  "comment.create": isTeamVisible,
  "comment.resolve": isTeamVisible,
  "comment.update": isTeamVisible,
  "comment.delete": isTeamVisible,
};

function isActorAllowed(actor: Actor, action: Action): boolean {
  if (actor.kind === "user") {
    return true;
  }
  if (actor.kind !== "agent") {
    return false;
  }
  const access = Object.hasOwn(AGENT_ACCESS, action) ? AGENT_ACCESS[action] : undefined;
  if (access === undefined || access === "never") {
    return false;
  }
  if (access === "read") {
    return true;
  }
  return actor.scope === "read_write";
}

/** Pure permission policy check against actor and tenancy facts. */
export function can(actor: Actor, action: Action, facts: AccessFacts): boolean {
  if (!facts.membership || !Object.hasOwn(ALLOWED_WORKSPACE_ROLES, facts.membership.role)) {
    return false;
  }
  if (!isActorAllowed(actor, action)) {
    return false;
  }
  const fn = Object.hasOwn(POLICY, action) ? POLICY[action] : undefined;
  return fn !== undefined && fn(facts.membership.role, facts.team) === true;
}
