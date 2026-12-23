import { RestorePagesOutput, SearchOutput } from "@tn/core/contracts";
import { and, eq } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";
import { closeTestDb } from "../../../test/harness/db.ts";
import { createMcpTestEnv } from "../../../test/harness/mcp.ts";
import { activity } from "../../db/tables.ts";
import { teamMembers } from "../../modules/workspaces/tables.ts";
import { seedTeam, seedTeamMember } from "../../modules/workspaces/test-helpers.ts";
import { newId } from "../../ids.ts";
import { archivePagesTool } from "./archive-pages.ts";
import { restorePagesTool } from "./restore-pages.ts";
import { search } from "./search.ts";

afterAll(async () => {
  await closeTestDb();
});

type Env = Awaited<ReturnType<typeof createMcpTestEnv>>;

async function seedPair(t: Env) {
  const ctx = await t.env.ctxFor(t.workspace.id);
  const parent = await t.env.services.createPage(ctx, { parent: { type: "team", teamId: t.teamId }, title: "Quokka Parent" });
  const child = await t.env.services.createPage(ctx, { parent: { type: "page", pageId: parent.id }, title: "Quokka Child" });
  return { ctx, parentId: parent.id, childId: child.id };
}

describe("mcp tools: restore_pages", () => {
  it("finds archived pages with include_trashed and restores them in place, as the agent", async () => {
    const t = await createMcpTestEnv();
    try {
      const { parentId, childId } = await seedPair(t);
      await archivePagesTool.run(t.env, { page_ids: [parentId] });

      expect((await search.run(t.env, { query: "quokka", limit: 10 })).results).toEqual([]);
      const found = SearchOutput.parse(await search.run(t.env, { query: "quokka", limit: 10, include_trashed: true }));
      expect(found.results.map((r) => [r.id, r.in_trash]).sort()).toEqual([[parentId, true], [childId, true]].sort());

      const out = RestorePagesOutput.parse(await restorePagesTool.run(t.env, { page_ids: [parentId, childId] }));
      expect(out.results).toEqual([
        { id: parentId, restored: true, restored_to: "original" },
        { id: childId, restored: true, restored_to: "original" },
      ]);
      const rows = await t.db.orm
        .select({ actorKind: activity.actorKind, actorClientId: activity.actorClientId })
        .from(activity)
        .where(and(eq(activity.targetId, parentId), eq(activity.verb, "page.restored")));
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ actorKind: "agent", actorClientId: expect.any(String) });
    } finally {
      await t.close();
    }
  });

  it("restores to the team root when the parent stays in Trash, and reports failures per item", async () => {
    const t = await createMcpTestEnv();
    try {
      const { parentId, childId } = await seedPair(t);
      await archivePagesTool.run(t.env, { page_ids: [parentId] });
      const missing = newId();

      const out = await restorePagesTool.run(t.env, { page_ids: [missing, childId, childId] });
      expect(out.results[0]).toMatchObject({ id: missing, restored: false, error: { code: "NOT_FOUND" } });
      expect(out.results[1]).toEqual({ id: childId, restored: true, restored_to: "team-root" });
      expect(out.results[2]).toEqual({ id: childId, restored: true, restored_to: "team-root" });

      const again = await restorePagesTool.run(t.env, { page_ids: [childId] });
      expect(again.results[0]).toMatchObject({ restored: false, error: { code: "NOT_TRASHED" } });
    } finally {
      await t.close();
    }
  });

  it("neither finds nor restores trash of a closed team the user has left", async () => {
    const t = await createMcpTestEnv();
    try {
      const ctx = await t.env.ctxFor(t.workspace.id);
      const teamId = await seedTeam(t.db, { workspaceId: t.workspace.id, name: "Sealed", visibility: "closed" });
      await seedTeamMember(t.db, { workspaceId: t.workspace.id, teamId, userId: t.env.principal.userId });
      const { id } = await t.env.services.createPage(ctx, { parent: { type: "team", teamId }, title: "Numbat Secret" });
      await archivePagesTool.run(t.env, { page_ids: [id] });
      await t.db.orm.delete(teamMembers).where(eq(teamMembers.teamId, teamId));

      expect((await search.run(t.env, { query: "numbat", limit: 10, include_trashed: true })).results).toEqual([]);
      const out = await restorePagesTool.run(t.env, { page_ids: [id] });
      expect(out.results[0]).toMatchObject({ restored: false, error: { code: "NOT_FOUND" } });
    } finally {
      await t.close();
    }
  });

  it("restores a parent before its listed child, answers in input order and checks every id", async () => {
    const t = await createMcpTestEnv();
    try {
      const { ctx, parentId, childId } = await seedPair(t);
      await archivePagesTool.run(t.env, { page_ids: [parentId] });
      const resolve = vi.fn(t.env.resolve);

      const out = await restorePagesTool.run({ ...t.env, resolve }, { page_ids: [childId, parentId] });
      expect(out.results).toEqual([
        { id: childId, restored: true, restored_to: "original" },
        { id: parentId, restored: true, restored_to: "original" },
      ]);
      expect(await t.env.services.lineage(ctx, childId)).toEqual([parentId, childId]);
      expect(resolve.mock.calls).toEqual([[childId], [parentId]]);
    } finally {
      await t.close();
    }
  });

  it("reports team-root only for the page that moved, not for the children under it", async () => {
    const t = await createMcpTestEnv();
    try {
      const { ctx, parentId, childId } = await seedPair(t);
      const top = await t.env.services.createPage(ctx, { parent: { type: "team", teamId: t.teamId }, title: "Top" });
      await t.env.services.movePage(ctx, parentId, { type: "page", pageId: top.id });
      await archivePagesTool.run(t.env, { page_ids: [parentId] });
      await archivePagesTool.run(t.env, { page_ids: [top.id] });

      const out = await restorePagesTool.run(t.env, { page_ids: [childId, parentId] });
      expect(out.results).toEqual([
        { id: childId, restored: true, restored_to: "original" },
        { id: parentId, restored: true, restored_to: "team-root" },
      ]);
      expect(await t.env.services.lineage(ctx, childId)).toEqual([parentId, childId]);
      expect(await t.env.services.lineage(ctx, parentId)).toEqual([parentId]);
    } finally {
      await t.close();
    }
  });

  it("restores a database before its listed row", async () => {
    const t = await createMcpTestEnv();
    try {
      const ctx = await t.env.ctxFor(t.workspace.id);
      const parent = { type: "team" as const, teamId: t.teamId };
      const dbase = await t.env.services.createDatabase(ctx, { parent, title: "Tasks", inline: false, properties: [] });
      const row = await t.env.services.createPage(ctx, { parent: { type: "collection", collectionId: dbase.collectionId }, title: "Row" });
      await archivePagesTool.run(t.env, { page_ids: [dbase.pageId] });

      const out = await restorePagesTool.run(t.env, { page_ids: [row.id, dbase.pageId] });
      expect(out.results.map((r) => [r.id, r.restored, r.restored_to])).toEqual(
        [row.id, dbase.pageId].map((id) => [id, true, "original"]),
      );
    } finally {
      await t.close();
    }
  });
});
