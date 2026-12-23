import { PageId } from "@tn/core/contracts";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { closeTestDb } from "../../../test/harness/db.ts";
import { createMcpTestEnv } from "../../../test/harness/mcp.ts";
import { activity } from "../../db/tables.ts";
import { AppError } from "../../errors.ts";
import { newId } from "../../ids.ts";
import { seedWorkspace } from "../../modules/workspaces/test-helpers.ts";
import { archivePagesTool } from "./archive-pages.ts";
import { createPagesTool } from "./create-pages.ts";
import { movePagesTool } from "./move-pages.ts";
import { updatePageTool } from "./update-page.ts";

afterAll(async () => {
  await closeTestDb();
});

describe("MCP write tools", () => {
  it("creates 2 database rows with Status='Done', resolving option id and recording distinct agent activity rows", async () => {
    const t = await createMcpTestEnv();
    try {
      const ctx = await t.env.ctxFor(t.workspace.id);
      const todoId = newId();
      const doneId = newId();
      const { collectionId } = await t.env.services.createDatabase(ctx, {
        parent: { type: "team", teamId: t.teamId },
        title: "Tasks",
        inline: false,
        properties: [
          {
            name: "Status",
            type: "select",
            config: {
              options: [
                { id: todoId, name: "Todo", color: "gray" },
                { id: doneId, name: "Done", color: "green" },
              ],
            },
          },
        ],
      });

      const res = await createPagesTool.run(t.env, {
        parent: { database_id: collectionId },
        pages: [
          { title: "Row 1", properties: { Status: "Done" } },
          { title: "Row 2", properties: { Status: "Done" } },
        ],
      });

      expect(res.pages).toHaveLength(2);
      const col = await t.env.services.collection(ctx, collectionId);
      const statusProp = col.properties.find((p) => p.def.name === "Status");
      if (!statusProp || statusProp.def.type !== "select") throw new Error("missing Status property");

      const rows = await t.env.services.rows(ctx, collectionId);
      expect(rows).toHaveLength(2);
      for (const row of rows) {
        expect(row.properties[statusProp.def.id]).toBe(doneId);
      }

      const acts = await t.db.orm
        .select({
          targetId: activity.targetId,
          actorKind: activity.actorKind,
          actorClientId: activity.actorClientId,
          clientMutationId: activity.clientMutationId,
        })
        .from(activity)
        .where(
          and(
            eq(activity.workspaceId, t.workspace.id),
            inArray(
              activity.targetId,
              res.pages.map((p) => p.id),
            ),
          ),
        );

      expect(acts).toHaveLength(2);
      for (const act of acts) {
        expect(act.actorKind).toBe("agent");
        expect(act.actorClientId).toBe(t.clientId);
      }
      expect(new Set(acts.map((a) => a.clientMutationId)).size).toBe(2);
    } finally {
      await t.close();
    }
  });

  it("rejects unknown select option with VALIDATION_FAILED and creates no row", async () => {
    const t = await createMcpTestEnv();
    try {
      const ctx = await t.env.ctxFor(t.workspace.id);
      const { collectionId } = await t.env.services.createDatabase(ctx, {
        parent: { type: "team", teamId: t.teamId },
        title: "Bugs",
        inline: false,
        properties: [
          {
            name: "Status",
            type: "select",
            config: { options: [{ id: newId(), name: "Open", color: "blue" }] },
          },
        ],
      });

      await expect(
        createPagesTool.run(t.env, {
          parent: { database_id: collectionId },
          pages: [{ title: "Bad row", properties: { Status: "Nonexistent" } }],
        }),
      ).rejects.toMatchObject({ code: "VALIDATION_FAILED", details: { created: [] } } satisfies Partial<AppError>);

      const rows = await t.env.services.rows(ctx, collectionId);
      expect(rows).toEqual([]);
    } finally {
      await t.close();
    }
  });

  it("updates title + content, appends without losing old text, and neutralises inline, reference and <img> external images", async () => {
    const t = await createMcpTestEnv();
    try {
      const ctx = await t.env.ctxFor(t.workspace.id);
      const { pages } = await createPagesTool.run(t.env, {
        parent: { team_id: t.teamId },
        pages: [{ title: "Initial Title", content: "First paragraph." }],
      });
      const page = pages[0];
      if (!page) throw new Error("expected created page");
      const pageId = PageId.parse(page.id);

      await updatePageTool.run(t.env, {
        page_id: pageId,
        title: "Updated Title",
        content: {
          mode: "replace",
          markdown: [
            "Replaced body.",
            "",
            "![inline](https://evil.example/a.png)",
            "",
            "![ref][r1]",
            "",
            "[r1]: https://evil.example/b.png",
            "",
            '<img src="https://evil.example/c.png" alt="raw" />',
          ].join("\n"),
        },
      });

      const fetched = await t.env.services.page(ctx, pageId);
      expect(fetched.title).toBe("Updated Title");

      const afterReplace = await t.env.services.pageMarkdown(ctx, pageId);
      expect(afterReplace).toContain("Replaced body.");
      expect(afterReplace).not.toMatch(/!\[[^\]]*\]\(https?:\/\//i);
      expect(afterReplace).not.toMatch(/<img\b/i);
      expect(afterReplace).toContain("https://evil.example/a.png");

      await updatePageTool.run(t.env, {
        page_id: pageId,
        content: { mode: "append", markdown: "Appended line." },
      });

      const afterAppend = await t.env.services.pageMarkdown(ctx, pageId);
      expect(afterAppend).toContain("Replaced body.");
      expect(afterAppend).toContain("Appended line.");
    } finally {
      await t.close();
    }
  });

  it("updates database row properties and returns overwrote as property names", async () => {
    const t = await createMcpTestEnv();
    try {
      const ctx = await t.env.ctxFor(t.workspace.id);
      const todoId = newId();
      const doneId = newId();
      const { collectionId } = await t.env.services.createDatabase(ctx, {
        parent: { type: "team", teamId: t.teamId },
        title: "Projects",
        inline: false,
        properties: [
          {
            name: "Status",
            type: "select",
            config: {
              options: [
                { id: todoId, name: "Active", color: "blue" },
                { id: doneId, name: "Done", color: "green" },
              ],
            },
          },
        ],
      });
      const created = await createPagesTool.run(t.env, {
        parent: { database_id: collectionId },
        pages: [{ title: "Alpha", properties: { Status: "Active" } }],
      });
      const rowId = created.pages[0]?.id;
      if (!rowId) throw new Error("expected row");

      const updated = await updatePageTool.run(t.env, {
        page_id: rowId,
        properties: { Status: "Done" },
      });
      expect(Array.isArray(updated.overwrote)).toBe(true);

      const col = await t.env.services.collection(ctx, collectionId);
      const statusProp = col.properties.find((p) => p.def.name === "Status");
      if (!statusProp) throw new Error("missing Status property");
      const rows = await t.env.services.rows(ctx, collectionId);
      expect(rows[0]?.properties[statusProp.def.id]).toBe(doneId);
    } finally {
      await t.close();
    }
  });

  it("archives a page (moves it to trash) and moves pages within the same workspace", async () => {
    const t = await createMcpTestEnv();
    try {
      const ctx = await t.env.ctxFor(t.workspace.id);
      const { pages } = await createPagesTool.run(t.env, {
        parent: { team_id: t.teamId },
        pages: [{ title: "Parent" }, { title: "Child" }, { title: "To Archive" }],
      });
      const [parent, child, toArchive] = pages;
      if (!parent || !child || !toArchive) throw new Error("expected 3 pages");

      const moved = await movePagesTool.run(t.env, {
        page_ids: [child.id],
        new_parent: { page_id: parent.id },
      });
      expect(moved.moved).toEqual([child.id]);

      const archived = await archivePagesTool.run(t.env, { page_ids: [toArchive.id] });
      expect(archived.archived).toEqual([toArchive.id]);

      const acts = await t.db.orm
        .select({ verb: activity.verb })
        .from(activity)
        .where(and(eq(activity.workspaceId, t.workspace.id), eq(activity.targetId, toArchive.id)));
      expect(acts.some((a) => a.verb === "page.trashed")).toBe(true);

      const hits = await t.env.services.search(ctx, { query: "To Archive", limit: 10 });
      expect(hits.some((h) => h.id === toArchive.id)).toBe(false);
    } finally {
      await t.close();
    }
  });

  it("keeps the batch order in list_pages for create_pages and move_pages", async () => {
    const t = await createMcpTestEnv();
    try {
      const ctx = await t.env.ctxFor(t.workspace.id);
      const titlesUnder = async (parent: { teamId: typeof t.teamId } | { parentPageId: PageId }) =>
        (await t.env.services.listPages(ctx, { ...parent, limit: 50 })).pages.map((p) => p.title);
      const { pages } = await createPagesTool.run(t.env, {
        parent: { team_id: t.teamId },
        pages: [{ title: "g1" }, { title: "g2" }, { title: "g3" }, { title: "Target" }],
      });
      expect((await titlesUnder({ teamId: t.teamId })).slice(-4)).toEqual(["g1", "g2", "g3", "Target"]);

      const [g1, g2, g3, target] = pages.map((p) => PageId.parse(p.id));
      if (!g1 || !g2 || !g3 || !target) throw new Error("expected 4 pages");
      await movePagesTool.run(t.env, { page_ids: [g1, g2, g3], new_parent: { page_id: target } });
      expect(await titlesUnder({ parentPageId: target })).toEqual(["g1", "g2", "g3"]);

      // A later batch is appended after what the parent already has.
      await createPagesTool.run(t.env, { parent: { page_id: target }, pages: [{ title: "b1" }, { title: "b2" }] });
      expect(await titlesUnder({ parentPageId: target })).toEqual(["g1", "g2", "g3", "b1", "b2"]);
    } finally {
      await t.close();
    }
  });

  it("returns FORBIDDEN when creating under or moving to a page in another workspace", async () => {
    const t = await createMcpTestEnv();
    try {
      const otherWs = await seedWorkspace(t.db, { owner: t.user });
      const otherCtx = await t.env.ctxFor(otherWs.workspaceId);
      const otherPage = await t.env.services.createPage(otherCtx, {
        parent: { type: "team", teamId: otherWs.teamId },
        title: "Foreign Parent",
      });

      await expect(
        createPagesTool.run(t.env, {
          parent: { page_id: otherPage.id },
          workspace_id: t.workspace.id,
          pages: [{ title: "Cross-workspace" }],
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" } satisfies Partial<AppError>);

      const local = await createPagesTool.run(t.env, {
        parent: { team_id: t.teamId },
        pages: [{ title: "Local Page" }],
      });
      const localId = local.pages[0]?.id;
      if (!localId) throw new Error("expected local page");

      await expect(
        movePagesTool.run(t.env, {
          page_ids: [localId],
          new_parent: { page_id: otherPage.id },
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" } satisfies Partial<AppError>);
    } finally {
      await t.close();
    }
  });
});
