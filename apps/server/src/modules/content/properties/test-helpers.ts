import type { TeamId, UserId, WorkspaceId } from "@tn/core/contracts";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import type { Db } from "../../../db/client.ts";
import type { WriteDeps } from "../../../db/withWrite.ts";
import { newId } from "../../../ids.ts";
import type { BusMessage } from "../../../infra/bus/port.ts";
import { createWorkspaceAccess } from "../../workspaces/index.ts";
import { seedMember, seedTeam, seedTeamMember, seedWorkspace } from "../../workspaces/test-helpers.ts";
import { createPagesPort } from "../pages/access.ts";
import { createPropertyService } from "./service.ts";

export type EnqueuedJob = {
  name: string;
  payload: unknown;
};

/** Test-only: the properties service over a real database with a controllable clock and captured bus/jobs. */
export function createTestProperties(db: Db, opts: { newId?: () => string } = {}) {
  let currentNow = FIXED_NOW;
  const messages: BusMessage[] = [];
  const jobsEnqueued: EnqueuedJob[] = [];

  const write: WriteDeps = {
    pool: db.pool,
    jobs: {
      enqueue: async (_tx, name, payload) => {
        jobsEnqueued.push({ name, payload });
      },
      register: async () => undefined,
      schedule: async () => undefined,
      start: async () => undefined,
      stop: async () => undefined,
    },
    bus: {
      publish: (message) => {
        messages.push(message);
      },
      subscribe: () => () => undefined,
      close: async () => undefined,
    },
    newId,
    afterActivity: [],
  };

  const access = createWorkspaceAccess({ orm: db.orm });
  const service = createPropertyService({
    write,
    db,
    access,
    pagesPort: createPagesPort(db),
    now: () => currentNow,
    newId: opts.newId ?? newId,
  });

  return {
    service,
    access,
    messages,
    jobsEnqueued,
    setNow(next: Date) {
      currentNow = next;
    },
  };
}

export async function seedPropertiesWorld(db: Db): Promise<{
  workspaceId: WorkspaceId;
  teamId: TeamId;
  privateTeamId: TeamId;
  ownerId: UserId;
  memberId: UserId;
}> {
  const { workspaceId, teamId, userId: ownerId } = await seedWorkspace(db);
  const { userId: memberId } = await seedMember(db, { workspaceId });
  const privateTeamId = await seedTeam(db, { workspaceId, name: "Secret", visibility: "private" });
  await seedTeamMember(db, { workspaceId, teamId: privateTeamId, userId: ownerId, role: "owner" });
  return { workspaceId, teamId, privateTeamId, ownerId, memberId };
}
