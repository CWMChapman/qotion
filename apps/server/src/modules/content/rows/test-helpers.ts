import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import type { Db } from "../../../db/client.ts";
import type { WriteDeps } from "../../../db/withWrite.ts";
import type { BusMessage } from "../../../infra/bus/port.ts";
import type { JobPayload } from "../../../infra/jobs/port.ts";
import { newId } from "../../../ids.ts";
import { createWorkspaceAccess } from "../../workspaces/index.ts";
import { createRowService } from "./service.ts";

export type EnqueuedJob = { name: string; payload: JobPayload };

/** Test-only: the rows service over real Postgres with in-memory jobs and bus. */
export function createTestRows(db: Db) {
  const messages: BusMessage[] = [];
  const jobs: EnqueuedJob[] = [];
  const write: WriteDeps = {
    pool: db.pool,
    jobs: {
      enqueue: async (_tx, name, payload) => {
        jobs.push({ name, payload });
      },
      register: async () => undefined,
      schedule: async () => undefined,
      start: async () => undefined,
      stop: async () => undefined,
    },
    bus: {
      publish: (m) => {
        messages.push(m);
      },
      subscribe: () => () => undefined,
      close: async () => undefined,
    },
    newId,
    afterActivity: [],
  };
  const access = createWorkspaceAccess({ orm: db.orm });
  const service = createRowService({ write, db, access, now: () => FIXED_NOW, newId });
  return { service, access, messages, jobs };
}
