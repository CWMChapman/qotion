import { type OptionId, type ViewConfig, type ViewId, UNTRUSTED_NOTICE } from "@tn/core/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { closeTestDb } from "../../../test/harness/db.ts";
import { createMcpTestEnv } from "../../../test/harness/mcp.ts";
import { assertToolScope } from "../ctx.ts";
import { toToolError } from "../errors.ts";
import { toStoredProps } from "../refs.ts";
import type { ToolDef, ToolEnv } from "../tool.ts";
import { createView } from "./create-view.ts";
import { fetch } from "./fetch.ts";
import { listUsersTool } from "./list-users.ts";
import { listWorkspacesTool } from "./list-workspaces.ts";
import { queryDatabaseTool } from "./query-database.ts";
import { updatePageTool } from "./update-page.ts";
import { updateDatabaseSchema } from "./update-database-schema.ts";
import { seedUser } from "../../modules/identity/test-helpers.ts";
import { seedMember, seedTeam, seedWorkspace } from "../../modules/workspaces/test-helpers.ts";

afterAll(async () => {
  await closeTestDb();
});

async function invokeTool<I extends z.ZodType, O extends z.ZodType>(
  tool: ToolDef<I, O>,
  env: ToolEnv,
  args: unknown,
): Promise<z.infer<O>> {
  assertToolScope(env.principal, tool.write);
  const input = tool.input.parse(args);
  return tool.output.parse(await tool.run(env, input));
}

function makeDepthFiveFilter(property: string): unknown {
  const leaf = { operator: "and", filters: [{ property, operator: "is_not_empty" }] };
  return {
    operator: "and",
    filters: [
      {
        operator: "and",
        filters: [
          {
            operator: "and",
            filters: [
              {
                operator: "and",
                filters: [leaf],
              },
            ],
          },
        ],
      },
    ],
  };
}

describe("query_database, list_workspaces, list_users", () => {
  it("filters by select name, sorts by number desc, paginates with cursor, and validates filter depth and view_id", async () => {
    const t = await createMcpTestEnv();
    try {
      const ctx = await t.env.ctxFor(t.workspace.id);
      const optTodo = "01950000-0000-7000-8000-000000000010" as OptionId;
      const optDone = "01950000-0000-7000-8000-000000000011" as OptionId;

      const dbA = await t.env.services.createDatabase(ctx, {
        parent: { type: "team", teamId: t.teamId },
        title: "Tasks",
        inline: false,
        properties: [
          {
            name: "Status",
            type: "select",
            config: {
              options: [
                { id: optTodo, name: "Todo", color: "gray" },
                { id: optDone, name: "Done", color: "green" },
              ],
            },
          },
          { name: "Score", type: "number", config: { format: "number" } },
        ],
      });

      const dbB = await t.env.services.createDatabase(ctx, {
        parent: { type: "team", teamId: t.teamId },
        title: "Other DB",
        inline: false,
        properties: [],
      });
      const otherCol = await t.env.services.collection(ctx, dbB.collectionId);
      const otherViewId = otherCol.views[0]?.id;
      expect(otherViewId).toBeDefined();

      const colA = await t.env.services.collection(ctx, dbA.collectionId);
      const defs = colA.properties.map((p) => p.def);
      const statusProp = defs.find((d) => d.name === "Status");
      const scoreProp = defs.find((d) => d.name === "Score");
      if (statusProp === undefined || scoreProp === undefined) throw new Error("Missing properties");

      await t.env.services.createPage(ctx, {
        parent: { type: "collection", collectionId: dbA.collectionId },
        title: "Low Done",
        properties: toStoredProps(defs, { Name: "Low Done", Status: "Done", Score: 10 }),
      });
      await t.env.services.createPage(ctx, {
        parent: { type: "collection", collectionId: dbA.collectionId },
        title: "High Done",
        properties: toStoredProps(defs, { Name: "High Done", Status: "Done", Score: 50 }),
      });
      await t.env.services.createPage(ctx, {
        parent: { type: "collection", collectionId: dbA.collectionId },
        title: "Todo Item",
        properties: toStoredProps(defs, { Name: "Todo Item", Status: "Todo", Score: 99 }),
      });

      // Filter by select name equals + sort by number desc
      const page1 = await invokeTool(queryDatabaseTool, t.env, {
        database_id: dbA.collectionId,
        filter: { operator: "and", filters: [{ property: "Status", operator: "enum_is", value: "Done" }] },
        sorts: [{ property: "Score", direction: "descending" }],
        limit: 1,
      });
      expect(page1.notice).toBe(UNTRUSTED_NOTICE);
      expect(page1.rows.map((r) => r.title)).toEqual(["High Done"]);
      expect(page1.rows[0]?.properties["Status"]).toBe("Done");
      expect(page1.rows[0]?.properties["Score"]).toBe(50);
      expect(page1.next_cursor).not.toBeNull();

      // Second page via cursor
      const page2 = await invokeTool(queryDatabaseTool, t.env, {
        database_id: dbA.collectionId,
        filter: { operator: "and", filters: [{ property: "Status", operator: "enum_is", value: "Done" }] },
        sorts: [{ property: "Score", direction: "descending" }],
        limit: 1,
        cursor: page1.next_cursor ?? undefined,
      });
      expect(page2.rows.map((r) => r.title)).toEqual(["Low Done"]);
      expect(page2.next_cursor).toBeNull();

      // View config applied when filter/sorts omitted, and overridden when provided
      const viewCfg: ViewConfig = {
        v: 1,
        id: "01950000-0000-7000-8000-000000000099" as ViewId,
        name: "Done View",
        type: "table",
        visible: defs.map((d) => d.id),
        widths: {},
        filter: {
          type: "group",
          operator: "and",
          filters: [{ type: "property", propertyId: statusProp.id, operator: "enum_is", value: { type: "option", optionId: optTodo } }],
        },
        sorts: [{ propertyId: scoreProp.id, direction: "ascending" }],
        quickFilters: [],
      };
      const doneView = await t.env.services.createView(ctx, {
        collectionId: dbA.collectionId,
        name: "Todo View",
        type: "table",
        config: viewCfg,
      });
      const viaView = await invokeTool(queryDatabaseTool, t.env, {
        database_id: dbA.collectionId,
        view_id: doneView.id,
      });
      expect(viaView.rows.map((r) => r.title)).toEqual(["Todo Item"]);

      // Filter depth 5 -> VALIDATION_FAILED
      try {
        await invokeTool(queryDatabaseTool, t.env, {
          database_id: dbA.collectionId,
          filter: makeDepthFiveFilter("Status"),
        });
        expect.unreachable("expected VALIDATION_FAILED");
      } catch (err) {
        const mapped = toToolError(err);
        expect(mapped.isError).toBe(true);
        expect(JSON.parse(mapped.content[0].text)).toMatchObject({ error: { code: "VALIDATION_FAILED" } });
      }

      // Another database's view_id -> NOT_FOUND
      await expect(
        invokeTool(queryDatabaseTool, t.env, {
          database_id: dbA.collectionId,
          view_id: otherViewId,
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
    } finally {
      await t.close();
    }
  });

  it("creates a list view, queries by created time and created_by me, and shows people as {id,name}", async () => {
    const t = await createMcpTestEnv();
    try {
      const ctx = await t.env.ctxFor(t.workspace.id);
      const { collectionId } = await t.env.services.createDatabase(ctx, {
        parent: { type: "team", teamId: t.teamId },
        title: "Computed",
        inline: false,
        properties: [
          { name: "Created", type: "created_time", config: {} },
          { name: "Edited", type: "last_edited_time", config: {} },
          { name: "Author", type: "created_by", config: {} },
          { name: "Editor", type: "last_edited_by", config: {} },
        ],
      });
      // Distinct creation times, so the created_time sort has an order to get right.
      for (const [index, title] of ["First", "Second"].entries()) {
        const at = new Date(ctx.now.getTime() + index * 1000);
        await t.env.services.createPage({ ...ctx, now: at }, { parent: { type: "collection", collectionId }, title });
      }
      const list = await invokeTool(createView, t.env, {
        database_id: collectionId,
        name: "List",
        type: "list",
        sorts: [{ property: "Created", direction: "descending" }],
      });
      const col = await t.env.services.collection(ctx, collectionId);
      expect(col.views.find((v) => v.id === list.id)?.type).toBe("list");

      const rows = await t.env.services.rows(ctx, collectionId);
      const person = { id: t.user.id, name: t.user.name };
      const query = async (operator: string, value: string, property: string) =>
        invokeTool(queryDatabaseTool, t.env, {
          database_id: collectionId,
          view_id: list.id,
          filter: { operator: "and", filters: [{ property, operator, value }] },
        });

      const mine = await query("person_is", "me", "Author");
      expect(mine.rows.map((r) => r.title)).toEqual(["Second", "First"]);
      expect(mine.rows[0]?.properties["Author"]).toEqual(person);
      expect(mine.rows[0]?.properties["Editor"]).toEqual(person);
      const first = rows.find((r) => r.title === "First");
      if (first === undefined) throw new Error("missing row");
      expect(mine.rows.find((r) => r.id === first.id)).toMatchObject({
        properties: { Created: first.createdAt, Edited: first.lastEditedAt },
      });
      expect((await query("person_is_not", t.user.id, "Author")).rows).toEqual([]);
      expect((await query("date_is_before", "today", "Created")).rows).toEqual([]);

      const fetched = await invokeTool(fetch, t.env, { id: first.id });
      expect(fetched).toMatchObject({ properties: { Author: person, Created: first.createdAt } });

      await expect(
        invokeTool(updatePageTool, t.env, { page_id: first.id, properties: { Author: t.user.id } }),
      ).rejects.toMatchObject({ code: "VALIDATION_FAILED", message: expect.stringContaining("Author") });
    } finally {
      await t.close();
    }
  });

  it("list_workspaces returns only the granted workspace and omits private teams the user is not in", async () => {
    const t = await createMcpTestEnv();
    try {
      // Seed another workspace where the user is also a member, but NOT granted to this MCP connection
      await seedWorkspace(t.db, { owner: t.user, name: "Ungranted Workspace" });
      const privateTeamId = await seedTeam(t.db, {
        workspaceId: t.workspace.id,
        name: "Hidden Team",
        visibility: "private",
      });

      const out = await invokeTool(listWorkspacesTool, t.env, {});
      expect(out.workspaces).toHaveLength(1);
      expect(out.workspaces[0]?.id).toBe(t.workspace.id);
      expect(out.workspaces[0]?.teams.some((team) => team.id === t.teamId)).toBe(true);
      expect(out.workspaces[0]?.teams.some((team) => team.id === privateTeamId)).toBe(false);
    } finally {
      await t.close();
    }
  });

  it("list_users lists seeded members by name without email or role, and runs for scope-read", async () => {
    const t = await createMcpTestEnv({ scope: "read" });
    try {
      const colleague = await seedUser(t.db, { email: "colleague@example.test", name: "Ada Lovelace" });
      await seedMember(t.db, { workspaceId: t.workspace.id, userId: colleague.id, role: "admin" });

      const out = await invokeTool(listUsersTool, t.env, {});
      expect(out.users).toEqual(
        expect.arrayContaining([
          { id: t.user.id, name: t.user.name },
          { id: colleague.id, name: "Ada Lovelace" },
        ]),
      );
      for (const u of out.users) {
        expect(Object.keys(u).sort()).toEqual(["id", "name"]);
        expect("email" in u).toBe(false);
        expect("role" in u).toBe(false);
      }
    } finally {
      await t.close();
    }
  });

  it("renders rollups and filters on a computed number and date", async () => {
    const t = await createMcpTestEnv();
    try {
      const ctx = await t.env.ctxFor(t.workspace.id);
      const parent = { type: "team" as const, teamId: t.teamId };
      const make = (title: string, properties: Parameters<typeof t.env.services.createDatabase>[1]["properties"]) =>
        t.env.services.createDatabase(ctx, { parent, title, inline: false, properties });
      const source = await make("Source", [{ name: "Hours", type: "number", config: { format: "number" } }, { name: "Due", type: "date", config: {} }]);
      const sourceDefs = (await t.env.services.collection(ctx, source.collectionId)).properties.map((p) => p.def);
      const linked = async (title: string, hours: number, due: string) =>
        (await t.env.services.createPage(ctx, { parent: { type: "collection", collectionId: source.collectionId }, title, properties: toStoredProps(sourceDefs, { Hours: hours, Due: due }) })).id;
      const [early, late] = [await linked("early", 2, "2026-01-05"), await linked("late", 9, "2026-03-05")];

      const { collectionId } = await make("Rolls", [{ name: "Links", type: "relation", config: { targetCollectionId: source.collectionId, limit: "no_limit", pair: null } }]);
      const addRollup = (name: string, property: string, fn: "sum" | "latest_date" | "show_original") =>
        invokeTool(updateDatabaseSchema, t.env, { database_id: collectionId, add: [{ name, type: "rollup", rollup: { relation: "Links", property, function: fn } }] });
      await addRollup("Total", "Hours", "sum");
      await addRollup("Latest", "Due", "latest_date");
      await addRollup("All", "Hours", "show_original");
      const defs = (await t.env.services.collection(ctx, collectionId)).properties.map((p) => p.def);
      for (const [title, to] of [["first", early], ["second", late]] as const) {
        await t.env.services.createPage(ctx, { parent: { type: "collection", collectionId }, title, properties: toStoredProps(defs, { Links: [to] }) });
      }

      const query = async (property: string, operator: string, value: string | number) =>
        (await invokeTool(queryDatabaseTool, t.env, { database_id: collectionId, filter: { operator: "and", filters: [{ property, operator, value }] } })).rows;
      const [over] = await query("Total", "number_greater_than", 5);
      expect(over?.title).toBe("second");
      expect(over?.properties).toMatchObject({ Total: 9, Latest: "2026-03-05", All: ["9"] });
      expect((await query("Latest", "date_is_before", "2026-02-01")).map((r) => r.title)).toEqual(["first"]);
    } finally {
      await t.close();
    }
  });
});

