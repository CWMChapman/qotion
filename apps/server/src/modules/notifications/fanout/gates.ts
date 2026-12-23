import type { NotificationPrefs } from "@tn/core/contracts";

export type NotificationKind =
  | "mention"
  | "comment"
  | "status_change"
  | "team_join_request"
  | "team_join_approved"
  | "team_added"
  | "role_changed"
  | "person_assigned"
  | "invite_accepted"
  | "invite_declined";

const TEAM_KINDS: ReadonlySet<string> = new Set(["team_join_request", "team_join_approved", "team_added", "role_changed"]);
const INVITE_KINDS: ReadonlySet<string> = new Set(["invite_accepted", "invite_declined"]);

/** Mentions, assignments, team and invite notices are addressed to one person, so the `mentions` level lets them through. */
export function isDirectKind(type: string): boolean {
  return type === "mention" || type === "person_assigned" || TEAM_KINDS.has(type) || INVITE_KINDS.has(type);
}

/** Push if not muted and level matches (`all`, or `mentions` for direct notifications). */
export function shouldSendPush(prefs: NotificationPrefs, type: NotificationKind): boolean {
  if (prefs.muted) return false;
  return prefs.push === "all" || (prefs.push === "mentions" && isDirectKind(type));
}

/** Of the team notices only a join request has an email; the others, and invite notices, stay in the inbox and push. */
export function hasEmail(type: string): boolean {
  if (INVITE_KINDS.has(type)) return false;
  return !TEAM_KINDS.has(type) || type === "team_join_request";
}

/**
 * Email immediately if not muted and level matches (`all`, or `mentions` for direct ones).
 */
export function shouldSendEmail(prefs: NotificationPrefs, type: NotificationKind): boolean {
  if (prefs.muted || !hasEmail(type)) return false;
  return prefs.email === "all" || (prefs.email === "mentions" && isDirectKind(type));
}
