import type { Jobs } from "../../src/infra/jobs/port.ts";
import { runPgBossQueuedJobs } from "../../src/infra/jobs/pgboss.ts";

/** Fetch and run all queued jobs for `names` inline until empty (no sleeps). */
export async function runQueuedJobs(jobs: Jobs, names: readonly string[]): Promise<number> {
  return runPgBossQueuedJobs(jobs, names);
}
