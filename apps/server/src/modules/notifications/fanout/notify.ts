import { NotifyActivityV1, NotifyAssignedV1, NotifyMentionsV1 } from "@tn/core/contracts";
import type { Jobs } from "../../../infra/jobs/port.ts";
import type { FanoutDeps } from "./deliver.ts";
import { handleNotifyActivity } from "./notify-activity.ts";
import { handleNotifyAssigned } from "./notify-assigned.ts";
import { handleNotifyMentions } from "./notify-mentions.ts";

/**
 * Registers `notify-activity`, `notify-mentions` and `notify-assigned` fan-out job handlers. Both burst: at one job per 2 s
 * poll a backlog left inbox rows (a deleted comment's, say) on screen for half a minute.
 */
export async function registerFanoutJobs(jobs: Pick<Jobs, "register">, deps: FanoutDeps): Promise<void> {
  await jobs.register({
    name: "notify-activity",
    schema: NotifyActivityV1,
    burst: true,
    handler: (payload) => handleNotifyActivity(deps, payload),
  });
  await jobs.register({
    name: "notify-mentions",
    schema: NotifyMentionsV1,
    burst: true,
    handler: (payload) => handleNotifyMentions(deps, payload),
  });
  await jobs.register({
    name: "notify-assigned",
    schema: NotifyAssignedV1,
    burst: true,
    handler: (payload) => handleNotifyAssigned(deps, payload),
  });
}
