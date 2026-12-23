import type { PageId, TeamId, UserId, WorkspaceId } from "@tn/core/contracts";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import type { Db } from "../../../db/client.ts";
import type { WriteDeps } from "../../../db/withWrite.ts";
import { newId } from "../../../ids.ts";
import type { BusMessage } from "../../../infra/bus/port.ts";
import { createWorkspaceAccess } from "../../workspaces/index.ts";
import { seedMember, seedTeam, seedTeamMember, seedWorkspace } from "../../workspaces/test-helpers.ts";
import { createPagesPort } from "./access.ts";
import { createPagesHooks } from "./hooks.ts";
import { createPageService, type PageServiceDeps } from "./service.ts";

/**
 * Test-only: the pages service over a real database with a fixed clock; the bus messages it publishes, the
 * page ids each `onPagesAccessChanged` call carried, and hook failures are collected for assertions.
 */
export function createTestPages(db: Db, options: Pick<PageServiceDeps, "flushDocs"> = {}) {
  const messages: BusMessage[] = [];
  const hookCalls: PageId[][] = [];
  const reportedErrors: unknown[] = [];
  const jobNames: string[] = [];
  const write: WriteDeps = {
    pool: db.pool,
    jobs: {
      enqueue: async (_tx, name) => {
        jobNames.push(name);
        return undefined;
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
  const hooks = createPagesHooks({ reportError: (err) => reportedErrors.push(err) });
  hooks.onPagesAccessChanged((pageIds) => {
    hookCalls.push([...pageIds]);
  });
  const access = createWorkspaceAccess({ orm: db.orm });
  const service = createPageService({
    write,
    db,
    access,
    pagesPort: createPagesPort(db),
    now: () => FIXED_NOW,
    newId,
    hooks,
    ...options,
  });
  return { service, access, hooks, write, messages, hookCalls, reportedErrors, jobNames };
}

/** Test-only: a workspace with its owner, the open General team, one extra member, and a private team the member is not in. */
export async function seedPagesWorld(db: Db): Promise<{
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
