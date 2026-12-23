import type { z } from "zod";
import type { WriteTx } from "../../db/tx.ts";

export type JobPayload = { v: number } & Record<string, unknown>;

export type JobSpec<P extends JobPayload> = {
  name: string;
  schema: z.ZodType<P>;
  retryLimit?: number;
  /** Parallel background workers for this queue in one process. Default 1. */
  concurrency?: number;
  /**
   * Take small batches and fetch again at once while the queue has a backlog, instead of one job per
   * poll. Failures stay per job. The handler must be idempotent and safe to run in parallel. Default false.
   */
  burst?: boolean;
  handler: (payload: P, meta: { jobId: string }) => Promise<void>;
};

export interface Jobs {
  enqueue(
    tx: WriteTx,
    name: string,
    payload: JobPayload,
    opts?: { singletonKey?: string; startAfter?: Date },
  ): Promise<void>;
  register<P extends JobPayload>(spec: JobSpec<P>): Promise<void>;
  /** Idempotent (pg-boss schedule upsert). */
  schedule(name: string, cron: string, payload: JobPayload): Promise<void>;
  start(): Promise<void>;
  stop(): Promise<void>;
}
