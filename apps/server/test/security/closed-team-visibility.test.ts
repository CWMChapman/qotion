// Security regression test for HIGH-1: closed-team content must not leak to workspace members
// who have not joined the closed team across tree, trash, REST search, MCP search, and /ws replay + live.
import {
  CreateInvitationResponse,
  CreateWorkspaceResponse,
  PageTree,
  SearchResponse,
  TeamResponse,
  TrashList,
  type PageId,
  type TeamId,
  type WorkspaceId,
} from "@tn/core/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { seedUser } from "../../src/modules/identity/test-helpers.ts";
import { seedMember, seedTeam, seedTeamMember, seedWorkspace } from "../../src/modules/workspaces/test-helpers.ts";
import { seedPage, seedPageDoc } from "../harness/content.ts";
import { closeTestDb, getTestDb } from "../harness/db.ts";
import { asUser, buildFullApp, callTool, createPat, signInTestUser } from "../harness/oauth-flow.ts";
import { collectUntilCaughtUp, openWs } from "../integration/pages-files/clients.ts";
import { apiJson, createPage, startPagesHarness, uniq, type PagesHarness, type Person } from "../integration/pages-files/test-helpers.ts";

let h: PagesHarness;

beforeAll(async () => {
  h = await startPagesHarness();
});

afterAll(async () => {
  await h.close();
});

async function setupWorld() {
  const api = (who: Person, req: { method: string; path: string; body?: unknown }) => apiJson<unknown>(h, who, req);

  const aliceUser = await seedUser(h.db, { email: `alice-${uniq()}@test.local`, name: "Alice", emailVerified: true });
  const bobUser = await seedUser(h.db, { email: `bob-${uniq()}@test.local`, name: "Bob", emailVerified: true });
  const alice = h.signIn(aliceUser);
  const bob = h.signIn(bobUser);

  const wsRes = await api(alice, { method: "POST", path: "/api/v1/workspaces", body: { name: `ClosedTest ${uniq()}` } });
  expect(wsRes.status).toBe(201);
  const workspaceId: WorkspaceId = CreateWorkspaceResponse.parse(wsRes.data).workspace.id;

  const invRes = await api(alice, {
    method: "POST",
    path: `/api/v1/workspaces/${workspaceId}/invitations`,
    body: { role: "member", mode: "any" },
  });
  expect(invRes.status).toBe(201);
  const token = CreateInvitationResponse.parse(invRes.data).link.split("/invite/")[1] ?? "";
  expect((await api(bob, { method: "POST", path: "/api/v1/invitations/accept", body: { token } })).status).toBe(200);

  const teamRes = await api(alice, {
    method: "POST",
    path: `/api/v1/workspaces/${workspaceId}/teams`,
    body: { name: `Exec ${uniq()}`, visibility: "closed" },
  });
  expect(teamRes.status).toBe(201);
  const closedTeamId: TeamId = TeamResponse.parse(teamRes.data).team.id;

  const secretWord = `ExecSecret${uniq()}`;
  const livePageId: PageId = await createPage(h, alice, {
    workspaceId,
    teamId: closedTeamId,
    title: `Exec Live ${secretWord}`,
  });
  await seedPageDoc(h.db.orm, { pageId: livePageId, bodyText: `Body ${secretWord}` });

  const trashedPageId: PageId = await createPage(h, alice, {
    workspaceId,
    teamId: closedTeamId,
    title: `Exec Trashed ${secretWord}`,
  });
  expect((await api(alice, { method: "POST", path: `/api/v1/workspaces/${workspaceId}/pages/${trashedPageId}/trash`, body: {} })).status).toBe(200);

  const treeAlice = PageTree.parse((await api(alice, { method: "GET", path: `/api/v1/workspaces/${workspaceId}/pages/tree` })).data);
  const openTeamId = treeAlice.teams.find((t) => t.id !== closedTeamId)?.id;
  if (openTeamId === undefined) throw new Error("expected default open team");

  return { api, alice, bob, workspaceId, closedTeamId, openTeamId, livePageId, trashedPageId, secretWord };
}

describe("closed-team visibility (HIGH-1)", () => {
  test("non-member sees nothing across tree, trash, REST search, and /ws replay + live; joining grants and leaving revokes", async () => {
    const w = await setupWorld();
    const base = `/api/v1/workspaces/${w.workspaceId}`;

    // 1. Tree: closed team and its pages are absent for Bob.
    const bobTree = PageTree.parse((await w.api(w.bob, { method: "GET", path: `${base}/pages/tree` })).data);
    expect(bobTree.teams.some((t) => t.id === w.closedTeamId)).toBe(false);
    expect(bobTree.pages.some((p) => p.id === w.livePageId || p.teamId === w.closedTeamId)).toBe(false);

    // 2. Trash: closed team's trashed page is absent for Bob.
    const bobTrash = TrashList.parse((await w.api(w.bob, { method: "GET", path: `${base}/trash` })).data);
    expect(bobTrash.items.some((p) => p.id === w.trashedPageId)).toBe(false);

    // 3. REST search (live & trash): Bob sees 0 hits for secretWord.
    const restLive = SearchResponse.parse(
      (await w.api(w.bob, { method: "GET", path: `${base}/search?q=${encodeURIComponent(w.secretWord)}&scope=live` })).data,
    );
    expect(restLive.hits).toEqual([]);
    const restTrash = SearchResponse.parse(
      (await w.api(w.bob, { method: "GET", path: `${base}/search?q=${encodeURIComponent(w.secretWord)}&scope=trash` })).data,
    );
    expect(restTrash.hits).toEqual([]);

    // 4. /ws replay (since: 0): no closed-team events are replayed to Bob.
    const probe = await openWs(h, w.bob, { workspaceId: w.workspaceId });
    const epoch = String(probe.caughtUp["epoch"]);
    probe.client.close();
    const replay = await collectUntilCaughtUp(h, w.bob, { workspaceId: w.workspaceId, since: 0, epoch });
    replay.close();
    expect(replay.events.some((e) => e["teamId"] === w.closedTeamId)).toBe(false);

    // 5. /ws live: Bob opens a live socket, Alice creates a page in the closed team and one in the open team.
    const { client: wsBob } = await openWs(h, w.bob, { workspaceId: w.workspaceId });
    await createPage(h, w.alice, { workspaceId: w.workspaceId, teamId: w.closedTeamId, title: `Closed Live 2 ${w.secretWord}` });
    const openMarkerTitle = `Open Marker ${uniq()}`;
    await createPage(h, w.alice, { workspaceId: w.workspaceId, teamId: w.openTeamId, title: openMarkerTitle });

    const seenBeforeJoin: Array<Record<string, unknown>> = [];
    for (;;) {
      const msg = await wsBob.next();
      seenBeforeJoin.push(msg);
      if (msg["type"] === "event" && msg["title"] === openMarkerTitle) break;
    }
    expect(seenBeforeJoin.some((e) => e["teamId"] === w.closedTeamId)).toBe(false);

    // 6. Bob joins the closed team (via join request + owner approval).
    const reqRes = await w.api(w.bob, { method: "POST", path: `${base}/teams/${w.closedTeamId}/join`, body: {} });
    expect(reqRes.status).toBe(200);
    const acceptRes = await w.api(w.alice, {
      method: "POST",
      path: `${base}/teams/${w.closedTeamId}/requests/${w.bob.id}/approve`,
      body: {},
    });
    expect(acceptRes.status).toBe(204);

    const treeAfter = PageTree.parse((await w.api(w.bob, { method: "GET", path: `${base}/pages/tree` })).data);
    expect(treeAfter.pages.some((p) => p.id === w.livePageId)).toBe(true);

    const trashAfter = TrashList.parse((await w.api(w.bob, { method: "GET", path: `${base}/trash` })).data);
    expect(trashAfter.items.some((p) => p.id === w.trashedPageId)).toBe(true);

    const restAfter = SearchResponse.parse(
      (await w.api(w.bob, { method: "GET", path: `${base}/search?q=${encodeURIComponent(w.secretWord)}&scope=live` })).data,
    );
    expect(restAfter.hits.some((hit) => hit.pageId === w.livePageId)).toBe(true);

    const replayAfter = await collectUntilCaughtUp(h, w.bob, { workspaceId: w.workspaceId, since: 0, epoch });
    replayAfter.close();
    expect(replayAfter.events.some((e) => e["teamId"] === w.closedTeamId)).toBe(true);

    // 7. Bob leaves the closed team: /ws filter updates and stops delivering closed-team live events.
    const leaveRes = await w.api(w.bob, { method: "DELETE", path: `${base}/teams/${w.closedTeamId}/members/${w.bob.id}`, body: {} });
    expect([200, 204]).toContain(leaveRes.status);

    let resetOnLeave = await wsBob.next();
    while (resetOnLeave["type"] !== "reset") resetOnLeave = await wsBob.next();
    expect(resetOnLeave["reason"]).toBe("access_changed");

    await createPage(h, w.alice, { workspaceId: w.workspaceId, teamId: w.closedTeamId, title: `After Leave ${w.secretWord}` });
    const openMarker2 = `Open Marker 2 ${uniq()}`;
    await createPage(h, w.alice, { workspaceId: w.workspaceId, teamId: w.openTeamId, title: openMarker2 });

    const seenAfterLeave: Array<Record<string, unknown>> = [];
    for (;;) {
      const msg = await wsBob.next();
      seenAfterLeave.push(msg);
      if (msg["type"] === "event" && msg["title"] === openMarker2) break;
    }
    expect(seenAfterLeave.some((e) => e["teamId"] === w.closedTeamId)).toBe(false);

    wsBob.close();
  }, 20_000);
});

describe("closed-team MCP search (HIGH-1)", () => {
  const db = getTestDb();
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildFullApp();
  });

  afterAll(async () => {
    await app.close();
    await closeTestDb();
  });

  test("MCP search excludes unjoined closed-team pages and includes them after joining", async () => {
    const alice = await signInTestUser(app, "alice");
    const bob = await signInTestUser(app, "bob");
    const ws = await seedWorkspace(db, {
      owner: { id: alice.userId, email: alice.email, name: "Alice", image: null },
    });
    await seedMember(db, { workspaceId: ws.workspaceId, userId: bob.userId });
    const closedTeamId = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Exec", visibility: "closed" });
    await seedTeamMember(db, { workspaceId: ws.workspaceId, teamId: closedTeamId, userId: alice.userId, role: "owner" });

    const secretWord = `McpClosed${uniq()}`;
    const secretPageId = await seedPage(db.orm, {
      workspaceId: ws.workspaceId,
      teamId: closedTeamId,
      createdBy: alice.userId,
      title: `Exec ${secretWord}`,
    });
    await seedPageDoc(db.orm, { pageId: secretPageId, bodyText: `Secret ${secretWord}` });

    const pat = await createPat(app, { user: bob, workspaceId: ws.workspaceId, scope: "read" });

    const before = await callTool(app, {
      token: pat.token,
      name: "search",
      args: { workspace_id: ws.workspaceId, query: secretWord },
    });
    expect(before.isError).toBe(false);
    expect((before.structured as { results: unknown[] }).results).toEqual([]);

    // Bob joins the closed team via join request + approve.
    const reqRes = await asUser(app, bob, {
      method: "POST",
      url: `/api/v1/workspaces/${ws.workspaceId}/teams/${closedTeamId}/join`,
      payload: {},
    });
    expect(reqRes.statusCode).toBe(200);
    const acceptRes = await asUser(app, alice, {
      method: "POST",
      url: `/api/v1/workspaces/${ws.workspaceId}/teams/${closedTeamId}/requests/${bob.userId}/approve`,
      payload: {},
    });
    expect(acceptRes.statusCode).toBe(204);

    const after = await callTool(app, {
      token: pat.token,
      name: "search",
      args: { workspace_id: ws.workspaceId, query: secretWord },
    });
    expect(after.isError).toBe(false);
    expect((after.structured as { results: Array<{ id: string }> }).results.some((r) => r.id === secretPageId)).toBe(true);
  });
});
