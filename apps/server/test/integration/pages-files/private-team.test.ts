import {
  PageDetail,
  PageTree,
  SearchResponse,
} from "@tn/core/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  apiJson,
  createPage,
  seedPagesWorld,
  startPagesHarness,
  uniq,
  uploadPngForPage,
  type PagesHarness,
} from "./test-helpers.ts";
import { collectUntilCaughtUp, connectCollab, openWs } from "./clients.ts";

let h: PagesHarness;

beforeAll(async () => {
  h = await startPagesHarness();
});

afterAll(async () => {
  await h.close();
});

describe("private-team cross-path security (24.1)", () => {
  it("hides private team pages from tree, GET, search (live + trash), and /collab", async () => {
    const w = await seedPagesWorld(h);
    const secretToken = `TopSecret${uniq()}`;
    const secretPageId = await createPage(h, w.owner, {
      workspaceId: w.workspaceId,
      teamId: w.privateTeamId,
      title: secretToken,
    });
    const trashedSecretId = await createPage(h, w.owner, {
      workspaceId: w.workspaceId,
      teamId: w.privateTeamId,
      title: `${secretToken}Trashed`,
    });
    const trashRes = await apiJson<unknown>(h, w.owner, {
      method: "POST",
      path: `/api/v1/workspaces/${w.workspaceId}/pages/${trashedSecretId}/trash`,
      body: {},
    });
    expect(trashRes.status).toBe(200);

    const treeRes = await apiJson<unknown>(h, w.member, {
      method: "GET",
      path: `/api/v1/workspaces/${w.workspaceId}/pages/tree`,
    });
    expect(treeRes.status).toBe(200);
    const parsedTree = PageTree.parse(treeRes.data);
    expect(parsedTree.teams.filter((t) => t.kind === "team").map((t) => t.id)).toEqual([w.openTeamId]);
    expect(parsedTree.teams.map((t) => t.id)).not.toContain(w.privateTeamId);

    const getRes = await apiJson<unknown>(h, w.member, {
      method: "GET",
      path: `/api/v1/workspaces/${w.workspaceId}/pages/${secretPageId}`,
    });
    expect(getRes.status).toBe(404);

    for (const scope of ["live", "trash"] as const) {
      const searchRes = await apiJson<unknown>(h, w.member, {
        method: "GET",
        path: `/api/v1/workspaces/${w.workspaceId}/search?q=${encodeURIComponent(secretToken)}&scope=${scope}`,
      });
      expect(searchRes.status).toBe(200);
      expect(SearchResponse.parse(searchRes.data).hits).toEqual([]);
    }

    const collab = connectCollab(h, w.member, secretPageId);
    try {
      expect(await collab.authFailed).toBeTruthy();
    } finally {
      collab.destroy();
    }
  });

  it("hides private team writes from /ws live + replay and returns 404 for private team files", async () => {
    const w = await seedPagesWorld(h);
    const secretPageId = await createPage(h, w.owner, {
      workspaceId: w.workspaceId,
      teamId: w.privateTeamId,
      title: `Secret${uniq()}`,
    });
    const fileId = await uploadPngForPage(h, w.owner, { workspaceId: w.workspaceId, pageId: secretPageId });

    const { client: wsB, caughtUp } = await openWs(h, w.member, { workspaceId: w.workspaceId });
    const patchSecret = await apiJson<unknown>(h, w.owner, {
      method: "PATCH",
      path: `/api/v1/workspaces/${w.workspaceId}/pages/${secretPageId}`,
      body: { title: `SecretEdited${uniq()}` },
    });
    expect(patchSecret.status).toBe(200);

    const openPageId = await createPage(h, w.owner, {
      workspaceId: w.workspaceId,
      teamId: w.openTeamId,
      title: `OpenPage${uniq()}`,
    });
    const nextMsg = await wsB.next();
    expect(nextMsg["event"]).toBe("page.created");
    expect(nextMsg["pageId"]).toBe(openPageId);
    wsB.close();

    const replay = await collectUntilCaughtUp(h, w.member, {
      workspaceId: w.workspaceId,
      since: 0,
      epoch: String(caughtUp["epoch"]),
    });
    replay.close();
    expect(replay.events.filter((ev) => ev["pageId"] === secretPageId)).toEqual([]);

    const fileRes = await fetch(`${h.appUrl}/api/v1/files/${fileId}`, { headers: w.member.deviceHeaders });
    expect(fileRes.status).toBe(404);
    const thumbRes = await fetch(`${h.appUrl}/api/v1/files/${fileId}/thumb`, { headers: w.member.deviceHeaders });
    expect(thumbRes.status).toBe(404);
  });

  it("delivers page.left only when moving open -> private, and title-less page.moved when moving private -> open", async () => {
    const w = await seedPagesWorld(h);
    const pageTitle = `MovingPage${uniq()}`;
    const pageId = await createPage(h, w.owner, {
      workspaceId: w.workspaceId,
      teamId: w.openTeamId,
      title: pageTitle,
    });
    const { client: wsB } = await openWs(h, w.member, { workspaceId: w.workspaceId });

    const moveOut = await apiJson<unknown>(h, w.owner, {
      method: "POST",
      path: `/api/v1/workspaces/${w.workspaceId}/pages/${pageId}/move`,
      body: { teamId: w.privateTeamId, parentPageId: null, afterId: null },
    });
    expect(moveOut.status).toBe(200);

    const leftMsg = await wsB.next();
    expect(leftMsg["event"]).toBe("page.left");
    expect(leftMsg["pageId"]).toBe(pageId);
    expect(leftMsg["teamId"]).toBe(w.openTeamId);
    expect(leftMsg["title"]).toBeUndefined();

    const moveIn = await apiJson<unknown>(h, w.owner, {
      method: "POST",
      path: `/api/v1/workspaces/${w.workspaceId}/pages/${pageId}/move`,
      body: { teamId: w.openTeamId, parentPageId: null, afterId: null },
    });
    expect(moveIn.status).toBe(200);

    const movedMsg = await wsB.next();
    expect(movedMsg["event"]).toBe("page.moved");
    expect(movedMsg["pageId"]).toBe(pageId);
    expect(movedMsg["teamId"]).toBe(w.openTeamId);
    expect(movedMsg["fromTeamId"]).toBe(w.privateTeamId);
    expect(movedMsg["title"]).toBeUndefined();

    const reloaded = await apiJson<unknown>(h, w.member, {
      method: "GET",
      path: `/api/v1/workspaces/${w.workspaceId}/pages/${pageId}`,
    });
    expect(reloaded.status).toBe(200);
    expect(PageDetail.parse(reloaded.data).page.title).toBe(pageTitle);
    wsB.close();
  });
});
