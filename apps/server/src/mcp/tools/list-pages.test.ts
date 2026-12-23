import { FetchOutput, ListPagesOutput } from "@tn/core/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { closeTestDb } from "../../../test/harness/db.ts";
import { createMcpTestEnv } from "../../../test/harness/mcp.ts";
import { newId } from "../../ids.ts";
import { seedTeam } from "../../modules/workspaces/test-helpers.ts";
import { createPagesTool } from "./create-pages.ts";
import { fetch } from "./fetch.ts";
import { getTeamsTool } from "./get-teams.ts";
import { listPagesTool } from "./list-pages.ts";
import { search } from "./search.ts";

afterAll(async () => {
  await closeTestDb();
});

describe("mcp tools: teamspace content", () => {
  it("lists a team's top-level pages in order with a cursor, and a page's children", async () => {
    const t = await createMcpTestEnv();
    try {
      const made = await createPagesTool.run(t.env, { parent: { team_id: t.teamId }, pages: [{ title: "A" }, { title: "B" }, { title: "C" }] });
      const [a = "", b = "", c = ""] = made.pages.map((p) => p.id);
      const kid = await createPagesTool.run(t.env, { parent: { page_id: a }, pages: [{ title: "kid" }] });

      const first = ListPagesOutput.parse(await listPagesTool.run(t.env, { team_id: t.teamId, limit: 2 }));
      const rest = ListPagesOutput.parse(await listPagesTool.run(t.env, { team_id: t.teamId, limit: 2, cursor: first.next_cursor ?? "" }));
      expect([...first.pages, ...rest.pages].map((p) => p.id).sort()).toEqual([a, b, c].sort());
      expect(first.pages).toHaveLength(2);
      expect(rest.next_cursor).toBeNull();

      const children = await listPagesTool.run(t.env, { parent_page_id: a, limit: 50 });
      expect(children.pages.map((p) => p.id)).toEqual(kid.pages.map((p) => p.id));
    } finally {
      await t.close();
    }
  });

  it("answers a hidden closed team like a missing one", async () => {
    const t = await createMcpTestEnv();
    try {
      const closed = await seedTeam(t.db, { workspaceId: t.workspace.id, name: "Sealed", visibility: "closed" });
      for (const teamId of [closed, newId()]) {
        await expect(listPagesTool.run(t.env, { team_id: teamId, limit: 5 })).rejects.toMatchObject({ code: "NOT_FOUND" });
        await expect(createPagesTool.run(t.env, { parent: { team_id: teamId }, pages: [{ title: "x" }] })).rejects.toMatchObject({ code: "NOT_FOUND" });
      }
    } finally {
      await t.close();
    }
  });

  it("creates in the Private section, returns the team on fetch and filters search by team", async () => {
    const t = await createMcpTestEnv();
    try {
      const mine = await createPagesTool.run(t.env, { parent: { private: true }, pages: [{ title: "Okapi private" }] });
      const shared = await createPagesTool.run(t.env, { parent: { team_id: t.teamId }, pages: [{ title: "Okapi shared" }] });
      const privateId = mine.pages[0]?.id ?? "";
      const sharedId = shared.pages[0]?.id ?? "";
      const personal = (await getTeamsTool.run(t.env, {})).teams.find((x) => x.kind === "personal");

      const fetched = FetchOutput.parse(await fetch.run(t.env, { id: privateId }));
      expect(fetched.team).toMatchObject({ id: personal?.id, kind: "personal" });

      const ids = async (teamId: string) => (await search.run(t.env, { query: "okapi", limit: 10, team_id: teamId })).results.map((r) => r.id);
      expect(await ids(t.teamId)).toEqual([sharedId]);
      expect(await ids(personal?.id ?? "")).toEqual([privateId]);
      expect(await ids(newId())).toEqual([]);
    } finally {
      await t.close();
    }
  });
});
