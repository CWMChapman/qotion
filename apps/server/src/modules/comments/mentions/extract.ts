import type { CommentBody, UserId } from "@tn/core/contracts";

/** Extracts unique mentioned user ids from a comment body in first-seen order. */
export function mentionUserIds(body: CommentBody): UserId[] {
  const seen = new Set<UserId>();
  for (const span of body.spans) {
    if (span.type === "mention") seen.add(span.userId);
  }
  return [...seen];
}
