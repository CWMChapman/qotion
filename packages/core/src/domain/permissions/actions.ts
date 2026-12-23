import type {
  TeamId,
  TeamKind,
  TeamRole,
  TeamVisibility,
  TokenScope,
  UserId,
  WorkspaceId,
  WorkspaceRole,
} from "@tn/core/contracts";

/** Authenticated caller performing an action. */
export type Actor =
  | { kind: "user"; userId: UserId }
  | { kind: "agent"; userId: UserId; clientId: string; scope: TokenScope };

export const ALL_ACTIONS = [
  "workspace.read",
  "workspace.update",
  "workspace.delete",
  "workspace.manage_members",
  "workspace.manage_invites",
  "workspace.manage_tokens",
  "workspace.manage_grants",
  "workspace.list_members",
  "workspace.list_member_names",
  "team.read",
  "team.create",
  "team.join",
  "team.request_join",
  "team.manage",
  "page.read",
  "page.create",
  "page.update",
  "page.move",
  "page.trash",
  "page.restore",
  "page.delete_forever",
  "comment.read",
  "comment.create",
  "comment.resolve",
  "comment.update",
  "comment.delete",
] as const;

/** All permission-checked domain actions. */
export type Action = (typeof ALL_ACTIONS)[number];

/** Tenancy facts required to evaluate `can()`. */
export interface AccessFacts {
  workspaceId: WorkspaceId;
  membership: { role: WorkspaceRole } | null;
  team?: {
    id: TeamId;
    visibility: TeamVisibility;
    kind?: TeamKind;
    membership: { role: TeamRole } | null;
  };
}

/**
 * Exhaustive agent access classification per action.
 * Later features add their own agent rows explicitly with a named reason.
 */
export const AGENT_ACCESS: Record<Action, "read" | "write" | "never"> = {
  "workspace.read": "read",
  "workspace.update": "never",
  "workspace.delete": "never",
  "workspace.manage_members": "never",
  "workspace.manage_invites": "never",
  "workspace.manage_tokens": "never",
  "workspace.manage_grants": "never",
  "workspace.list_members": "never",
  "workspace.list_member_names": "read",
  "team.read": "read",
  "team.create": "never",
  "team.join": "never",
  "team.request_join": "never",
  "team.manage": "never",
  "page.read": "read",
  "page.create": "write",
  "page.update": "write",
  "page.move": "write",
  "page.trash": "write",
  "page.restore": "write",
  "page.delete_forever": "never",
  "comment.read": "read",
  "comment.create": "write",
  "comment.resolve": "write",
  "comment.update": "write",
  "comment.delete": "write",
};

/** Actions that agent actors are never permitted to perform regardless of role or token scope. */
export const AGENT_DENIED_ACTIONS: readonly Action[] = ALL_ACTIONS.filter(
  (action) => AGENT_ACCESS[action] === "never",
);
