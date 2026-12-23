import { GetTeamsOutput, ListWorkspacesOutput } from "@tn/core/contracts";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { closeTestDb } from "../../../test/harness/db.ts";
import { createMcpTestEnv } from "../../../test/harness/mcp.ts";
import { teamMembers } from "../../modules/workspaces/tables.ts";
import { seedTeam, seedTeamMember } from "../../modules/workspaces/test-helpers.ts";
import { getTeamsTool } from "./get-teams.ts";
import { listWorkspacesTool } from "./list-workspaces.ts";

afterAll(async () => {
  await closeTestDb();
});

describe("mcp tools: get_teams", () => {
  it("returns kind, visibility, membership, role, count and member names without email", async () => {
    const t = await createMcpTestEnv();
    try {
      const open = await seedTeam(t.db, { workspaceId: t.workspace.id, name: "Docs", visibility: "open" });
      const out = GetTeamsOutput.parse(await getTeamsTool.run(t.env, { include_members: true }));
      const byId = new Map(out.teams.map((x) => [x.id, x]));
      expect(byId.get(open)).toMatchObject({ visibility: "open", is_member: false, role: null, member_count: 0, members: [] });
      const mine = byId.get(t.teamId);
      expect(mine).toMatchObject({ kind: "team", is_member: true, member_count: 1 });
      expect(mine?.members).toEqual([{ id: t.user.id, name: "MCP Tester", role: mine?.role }]);
      expect(JSON.stringify(out)).not.toContain("@example.test");
      const plain = await getTeamsTool.run(t.env, {});
      expect(plain.teams.every((x) => x.members === undefined)).toBe(true);
    } finally {
      await t.close();
    }
  });

  it("never names a closed team the user is not in, and names it once they join", async () => {
    const t = await createMcpTestEnv();
    try {
      const closed = await seedTeam(t.db, { workspaceId: t.workspace.id, name: "Sealed", visibility: "closed" });
      const hidden = async () => {
        const teams = GetTeamsOutput.parse(await getTeamsTool.run(t.env, { include_members: true }));
        const spaces = ListWorkspacesOutput.parse(await listWorkspacesTool.run(t.env, {}));
        return !JSON.stringify([teams, spaces]).includes("Sealed");
      };
      expect(await hidden()).toBe(true);
      await seedTeamMember(t.db, { workspaceId: t.workspace.id, teamId: closed, userId: t.env.principal.userId });
      expect(await hidden()).toBe(false);
      await t.db.orm.delete(teamMembers).where(eq(teamMembers.teamId, closed));
      expect(await hidden()).toBe(true);
    } finally {
      await t.close();
    }
  });
});
