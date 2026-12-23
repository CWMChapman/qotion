import type { UserId } from "@tn/core/contracts";
import { type AccessFacts, type Action, type Actor } from "./actions.ts";
import { can } from "./policy.ts";

export type CommentMutationAction = Extract<Action, "comment.update" | "comment.delete">;

/**
 * Author/admin clause for comment edits and deletes. `AccessFacts` carries no author, so the
 * service passes it with the facts and calls this after the `op()` page-read check: update = page.read and author; delete = page.read and
 * (author or workspace admin/owner). Agent actors are gated by AGENT_ACCESS inside `can()` first (read_write needed); the role clause then applies to the user they act for.
 */
export function canMutateComment(
  actor: Actor,
  action: CommentMutationAction,
  target: { facts: AccessFacts; authorId: UserId },
): boolean {
  if (!can(actor, action, target.facts)) return false;
  if (actor.userId === target.authorId) return true;
  if (action === "comment.update") return false;
  const role = target.facts.membership?.role;
  return role === "admin" || role === "owner";
}
