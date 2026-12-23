import {
  ListTeamsResponse,
  ListWorkspacesOutput,
  PageTree,
  SearchResponse,
  TrashList,
  WorkspaceDetail,
} from "@tn/core/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { assertToolScope } from "../../src/mcp/ctx.ts";
import { listWorkspacesTool } from "../../src/mcp/tools/list-workspaces.ts";
import type { ToolDef, ToolEnv } from "../../src/mcp/tool.ts";
import type { WriteDeps } from "../../src/db/withWrite.ts";
import { newId } from "../../src/ids.ts";
import { ensurePersonalTeam } from "../../src/modules/workspaces/index.ts";
import { seedMember } from "../../src/modules/workspaces/test-helpers.ts";
import { seedUser } from "../../src/modules/identity/test-helpers.ts";
import { createMcpTestEnv } from "../harness/mcp.ts";
import { openWs } from "./pages-files/clients.ts";
import {
  apiJson,
  createPage,
  seedPagesWorld,
  startPagesHarness,
  uniq,
  type PagesHarness,
} from "./pages-files/test-helpers.ts";

async function invokeTool<I extends z.ZodType, O extends z.ZodType>(
  tool: ToolDef<I, O>,
  env: ToolEnv,
  args: unknown,
): Promise<z.infer<O>> {
  assertToolScope(env.principal, tool.write);
  const input = tool.input.parse(args);
  return tool.output.parse(await tool.run(env, input));
}

let h: PagesHarness;

beforeAll(async () => {
  h = await startPagesHarness();
});

afterAll(async () => {
  await h.close();
});

describe("Personal teams (Private pages) full-app integration", () => {
  it("lazily creates personal team on first GET /pages/tree and hides it from other members across REST, search, trash, and /ws", async () => {
    const w = await seedPagesWorld(h);
    const root = `/api/v1/workspaces/${w.workspaceId}`;

    // 1. Lazy creation on first sidebar load (GET /pages/tree) for both owner and member
    const ownerTreeRes = await apiJson<unknown>(h, w.owner, { method: "GET", path: `${root}/pages/tree` });
    expect(ownerTreeRes.status).toBe(200);
    const ownerTree = PageTree.parse(ownerTreeRes.data);
    const ownerPersonal = ownerTree.teams.find((t) => t.kind === "personal");
    expect(ownerPersonal).toBeDefined();
    expect(ownerPersonal).toMatchObject({ name: "Private", visibility: "private", kind: "personal" });

    const memberTreeRes = await apiJson<unknown>(h, w.member, { method: "GET", path: `${root}/pages/tree` });
    expect(memberTreeRes.status).toBe(200);
    const memberTree = PageTree.parse(memberTreeRes.data);
    const memberPersonal = memberTree.teams.find((t) => t.kind === "personal");
    expect(memberPersonal).toBeDefined();
    expect(memberPersonal?.id).not.toBe(ownerPersonal!.id);
    // Neither sees the other's personal team
    expect(memberTree.teams.map((t) => t.id)).not.toContain(ownerPersonal!.id);
    expect(ownerTree.teams.map((t) => t.id)).not.toContain(memberPersonal!.id);

    // 2. WorkspaceDetail and ListTeamsResponse hide other user's personal team, show own flagged kind="personal"
    const wsDetailMember = await apiJson<unknown>(h, w.member, { method: "GET", path: root });
    expect(wsDetailMember.status).toBe(200);
    const parsedDetail = WorkspaceDetail.parse(wsDetailMember.data);
    expect(parsedDetail.teams.map((t) => t.id)).toContain(memberPersonal!.id);
    expect(parsedDetail.teams.map((t) => t.id)).not.toContain(ownerPersonal!.id);

    const teamsListMember = await apiJson<unknown>(h, w.member, { method: "GET", path: `${root}/teams` });
    expect(teamsListMember.status).toBe(200);
    const parsedTeams = ListTeamsResponse.parse(teamsListMember.data);
    expect(parsedTeams.teams.find((t) => t.id === memberPersonal!.id)?.kind).toBe("personal");
    expect(parsedTeams.teams.map((t) => t.id)).not.toContain(ownerPersonal!.id);

    // 3. Create a private page for member + a trashed private page; owner cannot see either in GET, tree, search, trash
    const secretTitle = `MemberPrivate${uniq()}`;
    const privatePageId = await createPage(h, w.member, {
      workspaceId: w.workspaceId,
      teamId: memberPersonal!.id,
      title: secretTitle,
    });
    const trashedPrivateId = await createPage(h, w.member, {
      workspaceId: w.workspaceId,
      teamId: memberPersonal!.id,
      title: `${secretTitle}Trashed`,
    });
    expect(
      (await apiJson<unknown>(h, w.member, { method: "POST", path: `${root}/pages/${trashedPrivateId}/trash`, body: {} }))
        .status,
    ).toBe(200);

    // Owner (workspace owner!) gets 404 on member's private page, 0 search hits, and no entry in trash
    expect((await apiJson<unknown>(h, w.owner, { method: "GET", path: `${root}/pages/${privatePageId}` })).status).toBe(404);
    const ownerTrash = TrashList.parse(
      (await apiJson<unknown>(h, w.owner, { method: "GET", path: `${root}/trash` })).data,
    );
    expect(ownerTrash.items.map((i) => i.id)).not.toContain(trashedPrivateId);

    for (const scope of ["live", "trash"] as const) {
      const searchRes = await apiJson<unknown>(h, w.owner, {
        method: "GET",
        path: `${root}/search?q=${encodeURIComponent(secretTitle)}&scope=${scope}`,
      });
      expect(searchRes.status).toBe(200);
      expect(SearchResponse.parse(searchRes.data).hits).toEqual([]);
    }

    // 4. /ws visibility: owner's socket does not receive member's private page.created; receives move into open team
    const { client: ownerWs } = await openWs(h, w.owner, { workspaceId: w.workspaceId });
    const wsPrivateId = await createPage(h, w.member, {
      workspaceId: w.workspaceId,
      teamId: memberPersonal!.id,
      title: `WsPrivate${uniq()}`,
    });
    // Move private page -> open team (becomes visible to owner)
    const moveToOpen = await apiJson<unknown>(h, w.member, {
      method: "POST",
      path: `${root}/pages/${wsPrivateId}/move`,
      body: { teamId: w.openTeamId, parentPageId: null, afterId: null },
    });
    expect(moveToOpen.status).toBe(200);
    const firstFrame = await ownerWs.next();
    expect(firstFrame["event"]).toBe("page.moved");
    expect(firstFrame["pageId"]).toBe(wsPrivateId);
    ownerWs.close();

    // 5. HTTP guards on personal team
    const renameRes = await apiJson<unknown>(h, w.member, {
      method: "PATCH",
      path: `${root}/teams/${memberPersonal!.id}`,
      body: { name: "Renamed" },
    });
    expect(renameRes.status).toBe(403);

    const addMemberRes = await apiJson<unknown>(h, w.member, {
      method: "POST",
      path: `${root}/teams/${memberPersonal!.id}/members`,
      body: { userId: w.owner.id, role: "member" },
    });
    expect(addMemberRes.status).toBe(403);

    const inviteRes = await apiJson<unknown>(h, w.owner, {
      method: "POST",
      path: `${root}/invitations`,
      body: { role: "member", mode: "any", teamIds: [ownerPersonal!.id] },
    });
    expect(inviteRes.status).toBe(403);

    // Owner trying to mutate member's personal team gets 404 (not leaked)
    const ownerMutateMemberPersonal = await apiJson<unknown>(h, w.owner, {
      method: "PATCH",
      path: `${root}/teams/${memberPersonal!.id}`,
      body: { name: "Steal" },
    });
    expect(ownerMutateMemberPersonal.status).toBe(404);
  });

  it("MCP list_workspaces shows the caller's personal team flagged kind=personal and hides other members' personal teams", async () => {
    const t = await createMcpTestEnv();
    try {
      const noop = async (): Promise<void> => undefined;
      const write: WriteDeps = {
        pool: t.db.pool,
        jobs: { enqueue: noop, register: noop, schedule: noop, start: noop, stop: noop },
        bus: { publish: () => undefined, subscribe: () => () => undefined, close: noop },
        newId,
        afterActivity: [],
      };
      const personalDeps = { orm: t.db.orm, write, newId, now: () => new Date("2026-12-09T00:00:00.000Z") };

      // The caller's own personal team (created lazily on first sidebar load in production).
      const ownPersonalId = await ensurePersonalTeam(personalDeps, t.workspace.id, t.user.id);

      // A second workspace member with their own personal team, which must stay invisible to the caller.
      const other = await seedUser(t.db, { email: `mcp-other-${newId().slice(-8)}@example.test`, name: "Other" });
      await seedMember(t.db, { workspaceId: t.workspace.id, userId: other.id, role: "member" });
      const otherPersonalId = await ensurePersonalTeam(personalDeps, t.workspace.id, other.id);

      const out = await invokeTool(listWorkspacesTool, t.env, {});
      const parsed = ListWorkspacesOutput.parse(out);
      expect(parsed.workspaces).toHaveLength(1);
      const teams = parsed.workspaces[0]?.teams ?? [];
      const own = teams.find((tm) => tm.id === ownPersonalId);
      expect(own).toMatchObject({ name: "Private", kind: "personal" });
      expect(teams.map((tm) => tm.id)).not.toContain(otherPersonalId);
    } finally {
      await t.close();
    }
  });
});
