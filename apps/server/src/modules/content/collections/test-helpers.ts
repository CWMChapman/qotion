import {
  CollectionId,
  PageId,
  UserId,
  WorkspaceId,
  type TeamId,
} from "@tn/core/contracts";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import type { Db } from "../../../db/client.ts";
import type { ServiceCtx } from "../../../db/ctx.ts";
import type { WriteDeps } from "../../../db/withWrite.ts";
import type { JobPayload } from "../../../infra/jobs/port.ts";
import { newId } from "../../../ids.ts";
import { createWorkspaceAccess } from "../../workspaces/index.ts";
import { seedMember, seedTeam, seedTeamMember, seedWorkspace } from "../../workspaces/test-helpers.ts";
import { createPagesPort } from "../pages/access.ts";
import { createPagesHooks } from "../pages/hooks.ts";
import { createPageService } from "../pages/service.ts";
import { createCollectionService } from "./service.ts";

export type EnqueuedJob = {
  name: string;
  payload: JobPayload;
  opts?: { singletonKey?: string; startAfter?: Date };
};

export function createTestCollections(db: Db) {
  const enqueued: EnqueuedJob[] = [];
  const write: WriteDeps = {
    pool: db.pool,
    jobs: {
      enqueue: async (...args) => {
        const [, name, payload, opts] = args;
        enqueued.push({ name, payload, ...(opts === undefined ? {} : { opts }) });
      },
      register: async () => undefined,
      schedule: async () => undefined,
      start: async () => undefined,
      stop: async () => undefined,
    },
    bus: {
      publish: () => undefined,
      subscribe: () => () => undefined,
      close: async () => undefined,
    },
    newId,
    afterActivity: [],
  };
  const access = createWorkspaceAccess({ orm: db.orm });
  const pagesPort = createPagesPort(db);
  const hooks = createPagesHooks({ reportError: () => undefined });
  const pages = createPageService({ write, db, access, pagesPort, now: () => FIXED_NOW, newId, hooks });
  const service = createCollectionService({
    write,
    db,
    access,
    pagesPort,
    now: () => FIXED_NOW,
    newId,
    inlineDbUnclaimedSeconds: 3_600,
  });
  return { service, pages, access, enqueued };
}

export function userCtx(workspaceId: WorkspaceId, userId: UserId): ServiceCtx {
  return {
    workspaceId,
    actor: { kind: "user", userId },
    accountIndex: 0,
    sessionId: "test-session",
    clientMutationId: newId(),
    requestId: newId(),
    now: FIXED_NOW,
  };
}

export async function seedCollectionsWorld(db: Db): Promise<{
  workspaceId: WorkspaceId;
  teamId: TeamId;
  privateTeamId: TeamId;
  closedTeamId: TeamId;
  roTeamId: TeamId;
  ownerId: UserId;
  memberId: UserId;
  viewerId: UserId;
  otherWorkspaceId: WorkspaceId;
  otherTeamId: TeamId;
  otherOwnerId: UserId;
}> {
  const { workspaceId, teamId, userId: ownerId } = await seedWorkspace(db);
  const { userId: memberId } = await seedMember(db, { workspaceId, role: "member" });
  const { userId: viewerId } = await seedMember(db, { workspaceId, role: "member" });
  const privateTeamId = await seedTeam(db, { workspaceId, name: "Private", visibility: "private" });
  await seedTeamMember(db, { workspaceId, teamId: privateTeamId, userId: ownerId, role: "owner" });
  const closedTeamId = await seedTeam(db, { workspaceId, name: "Closed", visibility: "closed" });
  await seedTeamMember(db, { workspaceId, teamId: closedTeamId, userId: ownerId, role: "owner" });
  const roTeamId = await seedTeam(db, { workspaceId, name: "ReadOnly", visibility: "open" });
  await seedTeamMember(db, { workspaceId, teamId: roTeamId, userId: ownerId, role: "owner" });

  const other = await seedWorkspace(db);
  return {
    workspaceId,
    teamId,
    privateTeamId,
    closedTeamId,
    roTeamId,
    ownerId,
    memberId,
    viewerId,
    otherWorkspaceId: other.workspaceId,
    otherTeamId: other.teamId,
    otherOwnerId: other.userId,
  };
}

export async function expectNotFoundCode(fn: () => Promise<unknown>): Promise<void> {
  await expectErrCode(fn, "NOT_FOUND");
}

export async function expectErrCode(fn: () => Promise<unknown>, code: string): Promise<void> {
  let caught: unknown;
  try {
    await fn();
  } catch (err) {
    caught = err;
  }
  if (!(caught instanceof Error) || !("code" in caught) || caught.code !== code) {
    throw new Error(`Expected AppError(${code}), got ${String(caught)}`);
  }
}

export const toPageId = (id: CollectionId): PageId => PageId.parse(id);
