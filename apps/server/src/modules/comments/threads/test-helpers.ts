import type { PageId, TeamId, UserId, WorkspaceId } from "@tn/core/contracts";
import * as Y from "yjs";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import type { Db } from "../../../db/client.ts";
import type { ServiceCtx } from "../../../db/ctx.ts";
import type { WriteDeps } from "../../../db/withWrite.ts";
import { newId } from "../../../ids.ts";
import type { BusMessage } from "../../../infra/bus/port.ts";
import { createPagesPort } from "../../content/index.ts";
import { getUsersByIds } from "../../identity/index.ts";
import { createWorkspaceAccess } from "../../workspaces/index.ts";
import { seedMember, seedTeam, seedTeamMember, seedWorkspace } from "../../workspaces/test-helpers.ts";
import { createMentionHooks, type MentionsCreated } from "../mentions/hooks.ts";
import { createCommentsService } from "./service.ts";

export function createTestComments(db: Db) {
  const messages: BusMessage[] = [];
  const emittedMentions: MentionsCreated[] = [];
  const write: WriteDeps = {
    pool: db.pool,
    jobs: {
      enqueue: async () => undefined,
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
  const mentionHooks = createMentionHooks();
  mentionHooks.onMentionsCreated(async (_tx, event) => {
    emittedMentions.push(event);
  });
  const pages = createPagesPort(db);
  const workspaces = createWorkspaceAccess({ orm: db.orm });
  // Reads the stored body; tests spy on it, or put a hocuspocus-free delay in front of it.
  const docs = {
    async readYDocFlushed(ctx: ServiceCtx, pageId: PageId): Promise<Y.Doc | null> {
      const { rows } = await db.pool.query<{ ydoc: Buffer }>(
        "SELECT ydoc FROM page_docs WHERE page_id = $1 AND workspace_id = $2",
        [pageId, ctx.workspaceId],
      );
      if (rows[0] === undefined) return null;
      const doc = new Y.Doc();
      Y.applyUpdate(doc, rows[0].ydoc);
      return doc;
    },
  };
  const service = createCommentsService({
    docs,
    write,
    db,
    pages,
    workspaces,
    getUsersByIds: (d, ids) => getUsersByIds({ ...db, orm: d.orm }, [...ids]),
    mentionHooks,
    now: () => FIXED_NOW,
    newId,
  });
  return { service, docs, pages, workspaces, mentionHooks, write, messages, emittedMentions };
}

export async function seedCommentsWorld(db: Db): Promise<{
  workspaceId: WorkspaceId;
  teamId: TeamId;
  privateTeamId: TeamId;
  ownerId: UserId;
  memberId: UserId;
}> {
  const { workspaceId, teamId, userId: ownerId } = await seedWorkspace(db);
  const { userId: memberId } = await seedMember(db, { workspaceId });
  const privateTeamId = await seedTeam(db, { workspaceId, name: "Private", visibility: "private" });
  await seedTeamMember(db, { workspaceId, teamId: privateTeamId, userId: ownerId, role: "owner" });
  return { workspaceId, teamId, privateTeamId, ownerId, memberId };
}
