import type { Jobs } from "../../../infra/jobs/port.ts";
import { dailyDigestJob, dailyDigestTickJob, type DeliveryDeps } from "./digest.ts";
import { notifyEmailJob } from "./email.ts";
import { notifyPushJob } from "./push.ts";

export {
  dailyDigestJob,
  dailyDigestTickJob,
  type DailyDigestDeps,
  type DailyDigestTickDeps,
  type DeliveryDeps,
} from "./digest.ts";
export {
  notifyEmailJob,
  type DeliveryUserRecord,
  type NotifyEmailDeps,
} from "./email.ts";
export {
  notifyPushJob,
  type DeliveryLogger,
  type NotifyPushDeps,
} from "./push.ts";
export {
  buildAbsoluteDeepLink,
  renderNotificationDelivery,
  renderNotificationText,
  type DeliveryRenderDeps,
  type RenderedNotificationDelivery,
  type RenderedNotificationText,
} from "./render.ts";
export {
  ACTOR_HOURLY_CAP,
  RECIPIENT_HOURLY_CAP,
  underCap,
  type DeliveryChannel,
  type UnderCapInput,
} from "./throttle.ts";

/** Registers all notification delivery job handlers and the hourly digest cron schedule. */
export async function registerDeliveryJobs(jobs: Jobs, deps: DeliveryDeps): Promise<void> {
  await jobs.register(notifyPushJob(deps));
  await jobs.register(notifyEmailJob(deps));
  await jobs.register(dailyDigestTickJob({ db: deps.db, jobs, now: deps.now, log: deps.log }));
  await jobs.register(dailyDigestJob(deps));
  await jobs.schedule("daily-digest-tick", "0 * * * *", { v: 1 });
}
