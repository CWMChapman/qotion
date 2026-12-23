import { CollectionId, PropertyId } from "@tn/core/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { closeTestDb } from "../../../test/harness/db.ts";
import { createMcpTestEnv } from "../../../test/harness/mcp.ts";
import { storedBlocks } from "../../../test/harness/stored-blocks.ts";
import { AppError } from "../../errors.ts";
import { toStoredProps } from "../refs.ts";
import { createDatabase } from "./create-database.ts";
import { createPagesTool } from "./create-pages.ts";
import { createView } from "./create-view.ts";
import { updateDatabaseSchema } from "./update-database-schema.ts";
import { updatePageTool } from "./update-page.ts";
import { updateView } from "./update-view.ts";

afterAll(async () => {
  await closeTestDb();
});

describe("MCP schema tools (create_database, update_database_schema, create_view, update_view)", () => {
  it("create_database with select options returns a fetchable schema", async () => {
    const t = await createMcpTestEnv();
    try {
      const created = await createDatabase.run(t.env, {
        parent: { team_id: t.teamId },
        title: "Tasks",
        inline: false,
        properties: [
          { name: "Priority", type: "select", options: [{ name: "High", color: "red" }, { name: "Low" }] },
          { name: "Notes", type: "text" },
        ],
      });

      expect(created.url).toContain(`/w/${t.workspace.slug}/p/${created.page_id}`);
      const priority = created.schema.find((p) => p.name === "Priority");
      expect(priority?.type).toBe("select");
      expect(priority?.options?.map((o) => o.name)).toEqual(["High", "Low"]);

      const ctx = await t.env.ctxFor(t.workspace.id);
      const col = await t.env.services.collection(ctx, CollectionId.parse(created.id));
      expect(col.title).toBe("Tasks");
      expect(col.properties.some((p) => p.def.name === "Priority")).toBe(true);
      expect(col.properties.some((p) => p.def.name === "Notes")).toBe(true);
    } finally {
      await t.close();
    }
  });

  it.each([
    ["between what was there and what comes after", "before", ["paragraph", "databaseView", "paragraph"]],
    ["with no empty line above it on a new page", undefined, ["databaseView", "paragraph"]],
  ])("create_database inline shows the database in its page, %s", async (_name, content, blocks) => {
    const t = await createMcpTestEnv();
    try {
      const made = await createPagesTool.run(t.env, { parent: { team_id: t.teamId }, pages: [{ title: "Plan", content }] });
      const hostId = made.pages[0]?.id;
      if (hostId === undefined) throw new Error("missing page");
      const created = await createDatabase.run(t.env, { parent: { page_id: hostId }, title: "Tasks", inline: true, properties: [] });
      await updatePageTool.run(t.env, { page_id: hostId, content: { mode: "append", markdown: "after" } });

      const shown = await storedBlocks(hostId);
      expect(shown.map((block) => block.type)).toEqual(blocks);
      expect(shown.find((block) => block.type === "databaseView")).toMatchObject({ props: { databaseId: created.id } });
    } finally {
      await t.close();
    }
  });

  it("update_database_schema applies add + rename in one call and rows keep values across rename", async () => {
    const t = await createMcpTestEnv();
    try {
      const created = await createDatabase.run(t.env, {
        parent: { team_id: t.teamId },
        title: "Bugs",
        inline: false,
        properties: [{ name: "Summary", type: "text" }],
      });

      const ctx = await t.env.ctxFor(t.workspace.id);
      const collectionId = CollectionId.parse(created.id);
      const before = await t.env.services.collection(ctx, collectionId);
      const summaryDef = before.properties.find((p) => p.def.name === "Summary")?.def;
      if (summaryDef === undefined) throw new Error("missing Summary property");

      const row = await t.env.services.createPage(ctx, {
        parent: { type: "collection", collectionId },
        title: "Bug 1",
        properties: toStoredProps(
          before.properties.map((p) => p.def),
          { Summary: "Crash on save" },
        ),
      });

      const updated = await updateDatabaseSchema.run(t.env, {
        database_id: created.id,
        add: [{ name: "Severity", type: "select", options: [{ name: "P0" }] }],
        rename: [{ property: "Summary", name: "Details" }],
      });

      expect(updated.applied).toHaveLength(2);
      expect(updated.schema.some((p) => p.name === "Severity")).toBe(true);
      expect(updated.schema.some((p) => p.name === "Details")).toBe(true);
      expect(updated.schema.some((p) => p.name === "Summary")).toBe(false);

      const fetchedRow = await t.env.services.page(ctx, row.id);
      expect(fetchedRow.properties[summaryDef.id]).toEqual([{ text: "Crash on save" }]);
    } finally {
      await t.close();
    }
  });

  it("update_database_schema returns STALE_VERSION with details.applied listing earlier ops", async () => {
    const t = await createMcpTestEnv();
    try {
      const created = await createDatabase.run(t.env, {
        parent: { team_id: t.teamId },
        title: "Issues",
        inline: false,
        properties: [{ name: "State", type: "select", options: [{ name: "Open" }] }, { name: "Kind", type: "select", options: [{ name: "Bug" }] }],
      });
      // Someone else renames Kind once the call's first step has run, so its option edit is stale.
      const { applySchemaOp } = t.env.services;
      let outside = false;
      const services = {
        ...t.env.services,
        applySchemaOp: async (...args: Parameters<typeof applySchemaOp>) => {
          await applySchemaOp(...args);
          if (outside) return;
          outside = true;
          const [ctx, collectionId] = args;
          const kind = (await t.env.services.collection(ctx, collectionId)).properties.find((p) => p.def.name === "Kind");
          if (kind === undefined) throw new Error("Kind exists");
          await applySchemaOp(ctx, collectionId, { op: "rename", propertyId: kind.def.id, version: kind.version, name: "Type" });
        },
      };

      let caught: unknown;
      try {
        await updateDatabaseSchema.run({ ...t.env, services }, {
          database_id: created.id,
          rename: [{ property: "State", name: "Status" }],
          add_options: [{ property: "Kind", options: [{ name: "Chore" }] }],
        });
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(AppError);
      const appErr = caught as AppError;
      expect(appErr.code).toBe("STALE_VERSION");
      expect(appErr.details).toMatchObject({ applied: ["rename:State->Status"] });
    } finally {
      await t.close();
    }
  });

  it("add_options makes the new option usable by createPage / toStoredProps", async () => {
    const t = await createMcpTestEnv();
    try {
      const created = await createDatabase.run(t.env, {
        parent: { team_id: t.teamId },
        title: "Projects",
        inline: false,
        properties: [{ name: "Stage", type: "select", options: [{ name: "Draft" }] }],
      });

      const updated = await updateDatabaseSchema.run(t.env, {
        database_id: created.id,
        add_options: [{ property: "Stage", options: [{ name: "Launched", color: "green" }] }],
      });

      const stage = updated.schema.find((p) => p.name === "Stage");
      const launchedOpt = stage?.options?.find((o) => o.name === "Launched");
      expect(launchedOpt).toBeDefined();

      const ctx = await t.env.ctxFor(t.workspace.id);
      const collectionId = CollectionId.parse(created.id);
      const col = await t.env.services.collection(ctx, collectionId);
      const row = await t.env.services.createPage(ctx, {
        parent: { type: "collection", collectionId },
        title: "Alpha",
        properties: toStoredProps(
          col.properties.map((p) => p.def),
          { Stage: "Launched" },
        ),
      });

      const fetched = await t.env.services.page(ctx, row.id);
      if (stage === undefined) throw new Error("missing Stage");
      expect(fetched.properties[PropertyId.parse(stage.id)]).toBe(launchedOpt?.id);
    } finally {
      await t.close();
    }
  });

  it("create_view adds each view after the ones already there", async () => {
    const t = await createMcpTestEnv();
    try {
      const { id } = await createDatabase.run(t.env, { parent: { team_id: t.teamId }, title: "Tasks", inline: false, properties: [] });
      for (const name of ["Second", "Third"]) await createView.run(t.env, { database_id: id, name, type: "table" });
      const { ctx } = await t.env.resolve(id);
      const { views } = await t.env.services.collection(ctx, CollectionId.parse(id));
      expect(views.map((view) => view.name).slice(1)).toEqual(["Second", "Third"]);
    } finally {
      await t.close();
    }
  });

  it("create_view rejects board grouped by text and stores filter option name as option id", async () => {
    const t = await createMcpTestEnv();
    try {
      const created = await createDatabase.run(t.env, {
        parent: { team_id: t.teamId },
        title: "Roadmap",
        inline: false,
        properties: [
          { name: "Owner", type: "text" },
          { name: "Stage", type: "select", options: [{ name: "Next" }, { name: "Done" }] },
        ],
      });

      await expect(
        createView.run(t.env, {
          database_id: created.id,
          name: "Bad Board",
          type: "board",
          group_by: "Owner",
        }),
      ).rejects.toMatchObject({ code: "VALIDATION_FAILED" } satisfies Partial<AppError>);

      const view = await createView.run(t.env, {
        database_id: created.id,
        name: "Done Items",
        type: "board",
        group_by: "Stage",
        filter: {
          operator: "and",
          filters: [{ property: "Stage", operator: "enum_is", value: "Done" }],
        },
      });

      expect(view.url).toContain(`?v=${view.id}`);

      const ctx = await t.env.ctxFor(t.workspace.id);
      const collectionId = CollectionId.parse(created.id);
      const col = await t.env.services.collection(ctx, collectionId);
      const stored = col.views.find((v) => v.id === view.id);
      const stage = created.schema.find((p) => p.name === "Stage");
      const doneOpt = stage?.options?.find((o) => o.name === "Done");
      expect(stored?.config.filter?.filters[0]).toMatchObject({
        type: "property",
        propertyId: stage?.id,
        operator: "enum_is",
        value: { type: "option", optionId: doneOpt?.id },
      });

      const patched = await updateView.run(t.env, {
        view_id: view.id,
        name: "Completed Items",
        sorts: [{ property: "Name", direction: "ascending" }],
      });
      expect(patched.id).toBe(view.id);
      const afterUpdate = await t.env.services.collection(ctx, collectionId);
      const updatedView = afterUpdate.views.find((v) => v.id === view.id);
      expect(updatedView?.name).toBe("Completed Items");
      expect(updatedView?.config.sorts).toHaveLength(1);
    } finally {
      await t.close();
    }
  });
});
