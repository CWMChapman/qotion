export type { AfterActivityHook } from "../../../db/withWrite.ts";
export type { MentionsCreated, MentionsCreatedHandler } from "./comment-types.ts";
export { createAfterActivityHandler, type AfterActivityHandlerDeps } from "./after-activity.ts";
export type { FanoutCandidate, FanoutDeps, FanoutLog, MentionForNotification } from "./deliver.ts";
export { shouldSendEmail, shouldSendPush, type NotificationKind } from "./gates.ts";
export { createMentionsCreatedHandler, type MentionsCreatedHandlerDeps } from "./mentions-created.ts";
export { registerFanoutJobs } from "./notify.ts";
