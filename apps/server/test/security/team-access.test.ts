// Cross-surface access tests: real team-access flows (create workspace, invite + accept,
// teams, removal, visibility changes) against the real page surfaces (page tree, search, /ws, /collab), on the full
// app over real Postgres and real sockets.
//
// One case fails the `onAccessChanged` hook on purpose: `vi.mock` wraps `createWorkspaceHooks` so a throwing handler is
// registered first and every later registration (the /ws and /collab close handlers) is dropped. Only the periodic
// re-validation can then close the sockets, which is exactly the backstop the test proves.
import {
  AcceptInvitationResponse,
  ApiError,
  CreateInvitationResponse,
  CreateWorkspaceResponse,
  ListTeamsResponse,
  PageTree,
  SearchResponse,
  TeamResponse,
  type PageId,
  type TeamId,
  type UserId,
  type WorkspaceId,
} from "@tn/core/contracts";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { seedUser } from "../../src/modules/identity/test-helpers.ts";
import { seedPageDoc } from "../harness/content.ts";
import { collectUntilCaughtUp, connectCollab, openWs } from "../integration/pages-files/clients.ts";
import {
  apiJson,
  createPage,
  startPagesHarness,
  uniq,
  type PagesHarness,
  type Person,
} from "../integration/pages-files/test-helpers.ts";

const injected = vi.hoisted(() => ({ failAccessHook: false }));

vi.mock("../../src/modules/workspaces/index.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/modules/workspaces/index.ts")>();
  return {
    ...actual,
    createWorkspaceHooks: (deps: Parameters<typeof actual.createWorkspaceHooks>[0]) => {
      const hooks = actual.createWorkspaceHooks(deps);
      if (!injected.failAccessHook) return hooks;
      hooks.onAccessChanged(async () => {
        throw new Error("injected onAccessChanged failure");
      });
      return { ...hooks, onAccessChanged: () => undefined };
    },
  };
});

type Member = Person & { email: string };
type World = {
  workspaceId: WorkspaceId;
  A: Member;
  B: Member;
  D: Member;
  openTeamId: TeamId;
  privateTeamId: TeamId;
  secretPageId: PageId;
  secretWord: string;
  openPageId: PageId;
};

function makeKit(h: PagesHarness) {
  const api = (who: Person, method: string, ...target: [path: string, body?: unknown]) =>
    apiJson<unknown>(h, who, { method, path: target[0], ...(target[1] === undefined ? {} : { body: target[1] }) });
  const base = (ws: WorkspaceId) => `/api/v1/workspaces/${ws}`;

  async function newPerson(tag: string): Promise<Member> {
    const email = `${tag}-${uniq()}@test.local`;
    const user = await seedUser(h.db, { email, name: tag, emailVerified: true });
    return { ...h.signIn(user), email };
  }

  async function invite(ws: WorkspaceId, by: Person, payload: Record<string, unknown>) {
    const res = await api(by, "POST", `${base(ws)}/invitations`, payload);
    expect(res.status).toBe(201);
    const created = CreateInvitationResponse.parse(res.data);
    return { id: created.invitation.id, token: created.link.split("/invite/")[1] ?? "" };
  }

  const accept = (who: Person, token: string) => api(who, "POST", "/api/v1/invitations/accept", { token });

  async function createTeam(ws: WorkspaceId, by: Person, visibility: "open" | "private"): Promise<TeamId> {
    const res = await api(by, "POST", `${base(ws)}/teams`, { name: `Team ${uniq()}`, visibility });
    expect(res.status).toBe(201);
    return TeamResponse.parse(res.data).team.id;
  }

  const setVisibility = (ws: WorkspaceId, by: Person, change: { teamId: TeamId; visibility: "open" | "private" }) =>
    api(by, "PATCH", `${base(ws)}/teams/${change.teamId}`, { visibility: change.visibility });

  async function exists(sql: string, params: string[]): Promise<boolean> {
    return (await h.db.pool.query(sql, params)).rows.length > 0;
  }
  const isTeamMember = (teamId: TeamId, userId: UserId) =>
    exists(`SELECT 1 FROM team_members WHERE team_id = $1 AND user_id = $2`, [teamId, userId]);
  const isWorkspaceMember = (ws: WorkspaceId, userId: UserId) =>
    exists(`SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`, [ws, userId]);

  /** 14.1 and 14.2: A (owner), B (member), D (admin) through real create + invite + accept; private team HR with A only. */
  async function world(): Promise<World> {
    const A = await newPerson("owner-a");
    const B = await newPerson("member-b");
    const D = await newPerson("admin-d");
    const created = await api(A, "POST", "/api/v1/workspaces", { name: `Access ${uniq()}` });
    expect(created.status).toBe(201);
    const workspaceId = CreateWorkspaceResponse.parse(created.data).workspace.id;
    expect((await accept(B, (await invite(workspaceId, A, { role: "member", mode: "any" })).token)).status).toBe(200);
    const dInvite = await invite(workspaceId, A, { role: "admin", mode: "strict", email: D.email });
    expect((await accept(D, dInvite.token)).status).toBe(200);

    const teams = ListTeamsResponse.parse((await api(A, "GET", `${base(workspaceId)}/teams`)).data).teams;
    const openTeamId = teams.find((t) => t.visibility === "open")?.id;
    if (openTeamId === undefined) throw new Error("no default open team");
    const privateTeamId = await createTeam(workspaceId, A, "private");
    const secretWord = `Bodyword${uniq()}`;
    const secretPageId = await createPage(h, A, { workspaceId, teamId: privateTeamId, title: `Secret ${uniq()}` });
    await seedPageDoc(h.db.orm, { pageId: secretPageId, bodyText: secretWord });
    const openPageId = await createPage(h, A, { workspaceId, teamId: openTeamId, title: `Open ${uniq()}` });
    return { workspaceId, A, B, D, openTeamId, privateTeamId, secretPageId, secretWord, openPageId };
  }

  return { api, base, newPerson, invite, accept, createTeam, setVisibility, isTeamMember, isWorkspaceMember, world };
}

let h: PagesHarness;
let kit: ReturnType<typeof makeKit>;

beforeAll(async () => {
  h = await startPagesHarness();
  kit = makeKit(h);
});

afterAll(async () => {
  await h.close();
});

async function searchHits(who: Person, w: World, q: string) {
  const res = await kit.api(who, "GET", `${kit.base(w.workspaceId)}/search?q=${encodeURIComponent(q)}&scope=live`);
  expect(res.status).toBe(200);
  return SearchResponse.parse(res.data).hits;
}

describe("14.1 / 14.2 setup", () => {
  test("owner, member and admin come from real services; the private team has A only", async () => {
    const w = await kit.world();
    const rows = await h.db.pool.query<{ user_id: string; role: string }>(
      `SELECT user_id, role FROM workspace_members WHERE workspace_id = $1`,
      [w.workspaceId],
    );
    expect(Object.fromEntries(rows.rows.map((r) => [r.user_id, r.role]))).toEqual({
      [w.A.id]: "owner",
      [w.B.id]: "member",
      [w.D.id]: "admin",
    });
    expect(await kit.isTeamMember(w.privateTeamId, w.A.id)).toBe(true);
    expect(await kit.isTeamMember(w.privateTeamId, w.B.id)).toBe(false);
    expect(await kit.isTeamMember(w.privateTeamId, w.D.id)).toBe(false);
    expect((await searchHits(w.A, w, w.secretWord)).map((hit) => hit.pageId)).toContain(w.secretPageId);
  });
});

describe("private team is invisible to a member and to a workspace admin outside the team", () => {
  test.each(["B", "D"] as const)("%s", async (name) => {
    const w = await kit.world();
    const who = w[name];
    const root = `/api/v1/workspaces/${w.workspaceId}`;
    // The tree lists joined teams only: join the open one, so its absence cannot explain the private one's.
    expect((await kit.api(who, "POST", `${root}/teams/${w.openTeamId}/join`, {})).status).toBeLessThan(300);

    const tree = await kit.api(who, "GET", `${root}/pages/tree`);
    expect(tree.status).toBe(200);
    const parsedTree = PageTree.parse(tree.data);
    expect(parsedTree.teams.filter((t) => t.kind === "team").map((t) => t.id)).toEqual([w.openTeamId]);
    expect(parsedTree.teams.map((t) => t.id)).not.toContain(w.privateTeamId);
    expect((await kit.api(who, "GET", `${root}/pages/${w.secretPageId}`)).status).toBe(404);
    expect(await searchHits(who, w, w.secretWord)).toEqual([]);

    const { client, caughtUp } = await openWs(h, who, { workspaceId: w.workspaceId });
    const renamed = await kit.api(w.A, "PATCH", `${root}/pages/${w.secretPageId}`, { title: `Renamed ${uniq()}` });
    expect(renamed.status).toBe(200);
    const visible = await createPage(h, w.A, { workspaceId: w.workspaceId, teamId: w.openTeamId, title: `Visible ${uniq()}` });
    const frame = await client.next();
    expect(frame["event"]).toBe("page.created");
    expect(frame["pageId"]).toBe(visible);
    client.close();

    const replay = await collectUntilCaughtUp(h, who, { workspaceId: w.workspaceId, since: 0, epoch: String(caughtUp["epoch"]) });
    replay.close();
    expect(replay.events.length).toBeGreaterThan(0);
    expect(replay.events.filter((e) => e["pageId"] === w.secretPageId || e["teamId"] === w.privateTeamId)).toEqual([]);

    const collab = connectCollab(h, who, w.secretPageId);
    try {
      expect(await collab.authFailed).toBeTruthy();
    } finally {
      collab.destroy();
    }

    const self = await kit.api(who, "POST", `${root}/teams/${w.privateTeamId}/members`, { userId: who.id, role: "member" });
    expect(self.status).toBe(404);
    expect(await kit.isTeamMember(w.privateTeamId, who.id)).toBe(false);
  });
});

describe("live access follows team and membership changes", () => {
  test("removing B closes B's /ws and /collab and B's next REST call fails", async () => {
    const w = await kit.world();
    const { client: wsB } = await openWs(h, w.B, { workspaceId: w.workspaceId });
    const collabB = connectCollab(h, w.B, w.openPageId);
    try {
      await collabB.synced;
      const removed = await kit.api(w.A, "DELETE", `${kit.base(w.workspaceId)}/members/${w.B.id}`, {});
      expect(removed.status).toBe(204);
      const [wsClosed, collabCode] = await Promise.all([wsB.closed, collabB.socketClosed]);
      expect(wsClosed.code).toBeGreaterThanOrEqual(4000);
      expect(collabCode).toBe(4403);
      const next = await kit.api(w.B, "GET", `${kit.base(w.workspaceId)}/pages/tree`);
      expect([403, 404]).toContain(next.status);
    } finally {
      wsB.close();
      collabB.destroy();
    }
  });

  test("making an open team private closes B's /collab and keeps the team member's open", async () => {
    const w = await kit.world();
    const teamT = await kit.createTeam(w.workspaceId, w.A, "open");
    const pageId = await createPage(h, w.A, { workspaceId: w.workspaceId, teamId: teamT, title: `InT ${uniq()}` });
    const collabA = connectCollab(h, w.A, pageId);
    const collabB = connectCollab(h, w.B, pageId);
    try {
      await Promise.all([collabA.synced, collabB.synced]);
      expect((await kit.setVisibility(w.workspaceId, w.A, { teamId: teamT, visibility: "private" })).status).toBe(200);
      expect(await collabB.socketClosed).toBe(4403);
      const aState = await Promise.race([collabA.socketClosed.then(() => "closed"), Promise.resolve("open")]);
      expect(aState).toBe("open");
      const stillWritable = await kit.api(w.A, "PATCH", `${kit.base(w.workspaceId)}/pages/${pageId}`, { title: `Still ${uniq()}` });
      expect(stillWritable.status).toBe(200);
    } finally {
      collabA.destroy();
      collabB.destroy();
    }
  });
});

describe("replay after membership rows", () => {
  const M5_ROWS = /^(invitation|member|team|workspace)\./;

  test("replay since=0 carries only permitted page events, with an unbroken prev chain", async () => {
    const w = await kit.world();
    const first = await openWs(h, w.B, { workspaceId: w.workspaceId });
    first.client.close();
    const replay = await collectUntilCaughtUp(h, w.B, { workspaceId: w.workspaceId, since: 0, epoch: String(first.caughtUp["epoch"]) });
    replay.close();
    expect(replay.events.length).toBeGreaterThan(0);
    let last = 0;
    for (const event of replay.events) {
      expect(String(event["event"])).toMatch(/^page\./);
      expect(String(event["event"])).not.toMatch(M5_ROWS);
      expect(event["prev"]).toBe(last);
      last = Number(event["seq"]);
    }
    expect(replay.events.map((e) => e["pageId"])).toContain(w.openPageId);
    expect(Number(replay.caughtUp["seq"])).toBeGreaterThanOrEqual(last);
  });

  test("a seq gap from a membership-only row needs at most one re-hello and since advances past it", async () => {
    const w = await kit.world();
    const live = await openWs(h, w.B, { workspaceId: w.workspaceId });
    const epoch = String(live.caughtUp["epoch"]);
    const seen = Number(live.caughtUp["seq"]);
    const renamed = await kit.api(w.A, "PATCH", `${kit.base(w.workspaceId)}/teams/${w.openTeamId}`, { name: `Renamed ${uniq()}` });
    expect(renamed.status).toBe(200);
    const page = await createPage(h, w.A, { workspaceId: w.workspaceId, teamId: w.openTeamId, title: `After ${uniq()}` });
    const frame = await live.client.next();
    live.client.close();
    expect(frame["event"]).toBe("page.created");
    expect(frame["pageId"]).toBe(page);
    expect(Number(frame["seq"])).toBeGreaterThan(seen + 1);

    const rehello = await collectUntilCaughtUp(h, w.B, { workspaceId: w.workspaceId, since: seen, epoch });
    rehello.close();
    expect(rehello.events.map((e) => e["pageId"])).toEqual([page]);
    expect(rehello.events[0]?.["prev"]).toBe(seen);

    const again = await collectUntilCaughtUp(h, w.B, { workspaceId: w.workspaceId, since: Number(frame["seq"]), epoch });
    again.close();
    expect(again.events).toEqual([]);
    expect(Number(again.caughtUp["seq"])).toBe(Number(frame["seq"]));
  });
});

describe("invitations", () => {
  test("D mints an email invite, A removes D, accept answers 410 INVITE_REVOKED", async () => {
    const w = await kit.world();
    const invitee = await kit.newPerson("invitee");
    const inv = await kit.invite(w.workspaceId, w.D, { role: "member", mode: "strict", email: invitee.email });
    const removed = await kit.api(w.A, "DELETE", `${kit.base(w.workspaceId)}/members/${w.D.id}`, {});
    expect(removed.status).toBe(204);

    const res = await kit.accept(invitee, inv.token);
    expect(res.status).toBe(410);
    expect(ApiError.parse(res.data).error.code).toBe("INVITE_REVOKED");
    expect(await kit.isWorkspaceMember(w.workspaceId, invitee.id)).toBe(false);
  });

  async function expectJoinedWithoutTeam(w: World, invitee: Member, join: { teamT: TeamId; token: string }): Promise<void> {
    const { teamT, token } = join;
    const res = await kit.accept(invitee, token);
    expect(res.status).toBe(200);
    expect(AcceptInvitationResponse.parse(res.data).workspaceId).toBe(w.workspaceId);
    expect(await kit.isWorkspaceMember(w.workspaceId, invitee.id)).toBe(true);
    expect(await kit.isTeamMember(teamT, invitee.id)).toBe(false);
    const tree = PageTree.parse((await kit.api(invitee, "GET", `${kit.base(w.workspaceId)}/pages/tree`)).data);
    expect(tree.teams.map((t) => t.id)).not.toContain(teamT);
    const members = await kit.api(invitee, "GET", `${kit.base(w.workspaceId)}/teams/${teamT}/members`);
    expect(members.status).toBe(404);
  }

  test("T goes private after D minted the invite: invitee joins the workspace, not T, and cannot see T", async () => {
    const w = await kit.world();
    const teamT = await kit.createTeam(w.workspaceId, w.A, "open");
    const pageId = await createPage(h, w.A, { workspaceId: w.workspaceId, teamId: teamT, title: `InT ${uniq()}` });
    const invitee = await kit.newPerson("invitee");
    const inv = await kit.invite(w.workspaceId, w.D, { role: "member", mode: "strict", email: invitee.email, teamIds: [teamT] });
    expect((await kit.setVisibility(w.workspaceId, w.A, { teamId: teamT, visibility: "private" })).status).toBe(200);

    await expectJoinedWithoutTeam(w, invitee, { teamT, token: inv.token });
    expect((await kit.api(invitee, "GET", `${kit.base(w.workspaceId)}/pages/${pageId}`)).status).toBe(404);
  });

  test("D removed from private team T before accept: invitee joins the workspace, not T", async () => {
    const w = await kit.world();
    const teamT = await kit.createTeam(w.workspaceId, w.A, "private");
    const pageId = await createPage(h, w.A, { workspaceId: w.workspaceId, teamId: teamT, title: `InT ${uniq()}` });
    const added = await kit.api(w.A, "POST", `${kit.base(w.workspaceId)}/teams/${teamT}/members`, { userId: w.D.id, role: "member" });
    expect(added.status).toBe(201);
    const invitee = await kit.newPerson("invitee");
    const inv = await kit.invite(w.workspaceId, w.D, { role: "member", mode: "strict", email: invitee.email, teamIds: [teamT] });
    const removed = await kit.api(w.A, "DELETE", `${kit.base(w.workspaceId)}/teams/${teamT}/members/${w.D.id}`, {});
    expect(removed.status).toBe(204);

    await expectJoinedWithoutTeam(w, invitee, { teamT, token: inv.token });
    expect((await kit.api(invitee, "GET", `${kit.base(w.workspaceId)}/pages/${pageId}`)).status).toBe(404);
  });

  test("invite-link leak: admin outside the private team gets 404, in-team admin gets the link and it accepts", async () => {
    const w = await kit.world();
    const inv = await kit.invite(w.workspaceId, w.A, { role: "member", mode: "any", teamIds: [w.privateTeamId] });
    const url = `${kit.base(w.workspaceId)}/invitations/${inv.id}/link`;

    const leaked = await kit.api(w.D, "GET", url);
    expect(leaked.status).toBe(404);
    expect(ApiError.parse(leaked.data).error.code).toBe("NOT_FOUND");
    expect(JSON.stringify(leaked.data)).not.toContain(inv.token);

    const own = await kit.api(w.A, "GET", url);
    expect(own.status).toBe(200);
    const token = (own.data as { link: string }).link.split("/invite/")[1] ?? "";
    expect(token).toBe(inv.token);

    const guest = await kit.newPerson("guest");
    expect((await kit.accept(guest, token)).status).toBe(200);
    expect(await kit.isWorkspaceMember(w.workspaceId, guest.id)).toBe(true);
    expect(await kit.isTeamMember(w.privateTeamId, guest.id)).toBe(true);
  });
});

describe("hook failure backstop", () => {
  test("with a failing onAccessChanged, removing B still closes B's /ws and /collab within one re-validation tick", async () => {
    injected.failAccessHook = true;
    // Faked before the app starts: both re-validation timers are armed at boot. Only timeouts are faked, so
    // sockets, Postgres and `Date` keep running for real.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const h2 = await startPagesHarness();
    injected.failAccessHook = false;
    const k2 = makeKit(h2);
    let wsB: Awaited<ReturnType<typeof openWs>>["client"] | undefined;
    let collabB: ReturnType<typeof connectCollab> | undefined;
    try {
      const w = await k2.world();
      wsB = (await openWs(h2, w.B, { workspaceId: w.workspaceId })).client;
      collabB = connectCollab(h2, w.B, w.openPageId);
      await collabB.synced;

      const removed = await k2.api(w.A, "DELETE", `${k2.base(w.workspaceId)}/members/${w.B.id}`, {});
      expect(removed.status).toBe(204);
      expect(await k2.isWorkspaceMember(w.workspaceId, w.B.id)).toBe(false);
      const stillOpen = (p: Promise<unknown>) => Promise.race([p.then(() => "closed"), Promise.resolve("open")]);
      expect(await stillOpen(wsB.closed)).toBe("open");
      expect(await stillOpen(collabB.socketClosed)).toBe("open");

      await vi.advanceTimersByTimeAsync(71_000);
      const [wsClosed, collabCode] = await Promise.all([wsB.closed, collabB.socketClosed]);
      expect(wsClosed.code).toBe(4403);
      expect(collabCode).toBe(4403);
    } finally {
      vi.useRealTimers();
      wsB?.close();
      collabB?.destroy();
      await h2.close();
    }
  });
});
