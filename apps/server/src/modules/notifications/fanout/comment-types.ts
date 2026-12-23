import type { createMentionHooks, getCommentForNotification } from "../../comments/index.ts";

// comments/index.ts exports the functions but not their types; derive them here (comments/index.ts is not owned by fanout).
export type CommentForNotification = NonNullable<Awaited<ReturnType<typeof getCommentForNotification>>>;
export type MentionsCreatedHandler = Parameters<ReturnType<typeof createMentionHooks>["onMentionsCreated"]>[0];
export type MentionsCreated = Parameters<ReturnType<typeof createMentionHooks>["emit"]>[1];
