import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  apiJson,
  createPage,
  seedPagesWorld,
  startPagesHarness,
  type PagesHarness,
} from "./test-helpers.ts";
import { connectCollab, openWs } from "./clients.ts";

let h: PagesHarness;

beforeAll(async () => {
  h = await startPagesHarness();
});

afterAll(async () => {
  await h.close();
});

describe("revocation & live enforcement (24.3)", () => {
  it("removing B from workspace fires onAccessChanged and closes B's /ws and /collab", async () => {
    const w = await seedPagesWorld(h);
    const pageId = await createPage(h, w.owner, { workspaceId: w.workspaceId, teamId: w.openTeamId, title: "OpenDoc" });

    const { client: wsB } = await openWs(h, w.member, { workspaceId: w.workspaceId });
    const collabB = connectCollab(h, w.member, pageId);
    try {
      await collabB.synced;

      const removed = await apiJson<unknown>(h, w.owner, {
        method: "DELETE",
        path: `/api/v1/workspaces/${w.workspaceId}/members/${w.member.id}`,
        body: {},
      });
      expect(removed.status).toBe(204);

      const [wsClosed, collabCode] = await Promise.all([wsB.closed, collabB.socketClosed]);
      expect(wsClosed.code).toBeGreaterThanOrEqual(4000);
      expect(collabCode).toBe(4403);
    } finally {
      wsB.close();
      collabB.destroy();
    }
  });

  it("moving a parent page into private team T while B edits its child closes B's /collab", async () => {
    const w = await seedPagesWorld(h);
    const parentId = await createPage(h, w.owner, { workspaceId: w.workspaceId, teamId: w.openTeamId, title: "Parent" });
    const childId = await createPage(h, w.owner, {
      workspaceId: w.workspaceId,
      teamId: w.openTeamId,
      parentPageId: parentId,
      title: "Child",
    });

    const collabB = connectCollab(h, w.member, childId);
    try {
      await collabB.synced;

      const moved = await apiJson<unknown>(h, w.owner, {
        method: "POST",
        path: `/api/v1/workspaces/${w.workspaceId}/pages/${parentId}/move`,
        body: { teamId: w.privateTeamId, parentPageId: null, afterId: null },
      });
      expect(moved.status).toBe(200);

      expect(await collabB.socketClosed).toBe(4403);
    } finally {
      collabB.destroy();
    }
  });

  it("trashing a page makes B's /collab read-only and restoring makes it writable again", async () => {
    const w = await seedPagesWorld(h);
    const pageId = await createPage(h, w.owner, { workspaceId: w.workspaceId, teamId: w.openTeamId, title: "Trashable" });

    const collabB = connectCollab(h, w.member, pageId);
    try {
      await collabB.synced;

      const trashed = await apiJson<unknown>(h, w.owner, {
        method: "POST",
        path: `/api/v1/workspaces/${w.workspaceId}/pages/${pageId}/trash`,
        body: {},
      });
      expect(trashed.status).toBe(200);
      expect(await collabB.nextStateless()).toEqual({ type: "read-only", reason: "trashed" });

      const restored = await apiJson<unknown>(h, w.owner, {
        method: "POST",
        path: `/api/v1/workspaces/${w.workspaceId}/pages/${pageId}/restore`,
        body: {},
      });
      expect(restored.status).toBe(200);
      expect(await collabB.nextStateless()).toEqual({ type: "writable" });
    } finally {
      collabB.destroy();
    }
  });

  it("revoking B's session closes both /ws and /collab", async () => {
    const w = await seedPagesWorld(h);
    const pageId = await createPage(h, w.owner, { workspaceId: w.workspaceId, teamId: w.openTeamId, title: "SessionDoc" });

    const { client: wsB } = await openWs(h, w.member, { workspaceId: w.workspaceId });
    const collabB = connectCollab(h, w.member, pageId);
    try {
      await collabB.synced;
      const sessionId = await h.sessionIdOf(w.member.cookie);
      await h.auth.revoke(sessionId);

      const [wsClosed, collabCode] = await Promise.all([wsB.closed, collabB.socketClosed]);
      expect(wsClosed.code).toBeGreaterThanOrEqual(4000);
      expect(collabCode).toBe(4403);
    } finally {
      wsB.close();
      collabB.destroy();
    }
  });
});
