import { CollectionId, FetchOutput } from "@tn/core/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { closeTestDb } from "../../../test/harness/db.ts";
import { createMcpTestEnv } from "../../../test/harness/mcp.ts";
import { createDatabase } from "./create-database.ts";
import { fetch } from "./fetch.ts";
import { updateDatabaseSchema } from "./update-database-schema.ts";

// Formula expressions, status groups and default, the title name and the description: copying a Notion database.

afterAll(async () => {
  await closeTestDb();
});

const RATE = 'if(prop("Views") > 0, round(prop("Engagements") / prop("Views") * 1000) / 10, 0)';

type Env = Awaited<ReturnType<typeof createMcpTestEnv>>;

async function withEnv(run: (t: Env) => Promise<void>): Promise<void> {
  const t = await createMcpTestEnv();
  try {
    await run(t);
  } finally {
    await t.close();
  }
}

const fetchSchema = async (t: Env, id: string) => FetchOutput.parse(await fetch.run(t.env, { id }));

describe("MCP database schema fields", () => {
  it("round-trips a formula in display form, naming properties listed after it", async () => {
    await withEnv(async (t) => {
      const created = await createDatabase.run(t.env, {
        parent: { team_id: t.teamId },
        title: "Posts",
        inline: false,
        properties: [
          { name: "Double", type: "formula", formula: { expression: 'prop("Rate") * 2' } },
          { name: "Rate", type: "formula", formula: { expression: RATE } },
          { name: "Views", type: "number" },
          { name: "Engagements", type: "number" },
          { name: "Blank", type: "formula" },
        ],
      });
      expect(created.schema.find((p) => p.name === "Rate")?.formula).toEqual({ expression: RATE });

      const fetched = await fetchSchema(t, created.id);
      const byName = new Map((fetched.schema ?? []).map((p) => [p.name, p]));
      expect(byName.get("Rate")?.formula).toEqual({ expression: RATE });
      expect(byName.get("Double")?.formula).toEqual({ expression: 'prop("Rate") * 2' });
      expect(byName.get("Blank")?.formula).toEqual({ expression: '""' });

      // Stored with ids, so a rename keeps the formula working.
      const ctx = await t.env.ctxFor(t.workspace.id);
      const col = await t.env.services.collection(ctx, CollectionId.parse(created.id));
      const rate = col.properties.find((p) => p.def.name === "Rate")?.def;
      const views = byName.get("Views");
      expect(rate?.type === "formula" ? rate.config.expression : "").toContain(`prop("${views?.id}")`);
    });
  });

  it("refuses a bad formula with VALIDATION_FAILED naming the property, before creating anything", async () => {
    await withEnv(async (t) => {
      const create = (expression: string) =>
        createDatabase.run(t.env, {
          parent: { team_id: t.teamId },
          title: "Broken",
          inline: false,
          properties: [
            { name: "Views", type: "number" },
            { name: "Rate", type: "formula", formula: { expression } },
          ],
        });
      await expect(create('prop("Views") +')).rejects.toMatchObject({
        code: "VALIDATION_FAILED",
        message: expect.stringContaining("Rate:"),
        details: { property: "Rate", reason: "FORMULA_SYNTAX" },
      });
      await expect(create('prop("Missing") * 2')).rejects.toMatchObject({
        code: "VALIDATION_FAILED",
        message: expect.stringContaining('Unknown property "Missing"'),
      });
      const ctx = await t.env.ctxFor(t.workspace.id);
      const pages = await t.env.services.listPages(ctx, { teamId: t.teamId, limit: 50 });
      expect(pages.pages.some((p) => p.title === "Broken")).toBe(false);
    });
  });

  it("update_database_schema adds a formula, changes one with set_formula and refuses a bad one", async () => {
    await withEnv(async (t) => {
      const created = await createDatabase.run(t.env, {
        parent: { team_id: t.teamId },
        title: "Metrics",
        inline: false,
        properties: [{ name: "Views", type: "number" }],
      });
      const added = await updateDatabaseSchema.run(t.env, {
        database_id: created.id,
        add: [{ name: "Twice", type: "formula", formula: { expression: 'prop("Views") * 2' } }],
      });
      expect(added.schema.find((p) => p.name === "Twice")?.formula?.expression).toBe('prop("Views") * 2');

      const changed = await updateDatabaseSchema.run(t.env, {
        database_id: created.id,
        rename: [{ property: "Views", name: "Impressions" }],
        set_formula: [{ property: "Twice", expression: 'prop("Impressions") * 3' }],
      });
      expect(changed.applied).toEqual(["rename:Views->Impressions", "set_formula:Twice"]);
      expect(changed.schema.find((p) => p.name === "Twice")?.formula?.expression).toBe('prop("Impressions") * 3');

      await expect(
        updateDatabaseSchema.run(t.env, { database_id: created.id, set_formula: [{ property: "Twice", expression: "1 +" }] }),
      ).rejects.toMatchObject({ code: "VALIDATION_FAILED", details: { property: "Twice" } });
      await expect(
        updateDatabaseSchema.run(t.env, { database_id: created.id, set_formula: [{ property: "Impressions", expression: "1" }] }),
      ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    });
  });

  it("round-trips status groups and the default option", async () => {
    await withEnv(async (t) => {
      const created = await createDatabase.run(t.env, {
        parent: { team_id: t.teamId },
        title: "Pipeline",
        inline: false,
        properties: [
          {
            name: "Stage",
            type: "status",
            default_option: "idea",
            options: [
              { name: "Backlog" },
              { name: "Idea", group: "to_do" },
              { name: "Writing", group: "in_progress", color: "blue" },
              { name: "Published", group: "complete", color: "green" },
            ],
          },
        ],
      });
      const fetched = await fetchSchema(t, created.id);
      const stage = fetched.schema?.find((p) => p.name === "Stage");
      expect(stage?.options?.map((o) => [o.name, o.group])).toEqual([
        ["Backlog", "to_do"],
        ["Idea", "to_do"],
        ["Writing", "in_progress"],
        ["Published", "complete"],
      ]);
      expect(stage?.default_option).toBe("Idea");

      const updated = await updateDatabaseSchema.run(t.env, {
        database_id: created.id,
        add_options: [{ property: "Stage", options: [{ name: "Archived", group: "complete" }] }],
      });
      const archived = updated.schema.find((p) => p.name === "Stage")?.options?.find((o) => o.name === "Archived");
      expect(archived?.group).toBe("complete");
    });
  });

  it("refuses a default_option that is not an option, and group on a select", async () => {
    await withEnv(async (t) => {
      const base = { parent: { team_id: t.teamId }, title: "Bad", inline: false };
      await expect(
        createDatabase.run(t.env, { ...base, properties: [{ name: "S", type: "status", default_option: "Nope", options: [{ name: "A" }] }] }),
      ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
      await expect(
        createDatabase.run(t.env, { ...base, properties: [{ name: "S", type: "select", options: [{ name: "A", group: "complete" }] }] }),
      ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    });
  });

  it("defaults a status without options to Not started / In progress / Done", async () => {
    await withEnv(async (t) => {
      const created = await createDatabase.run(t.env, {
        parent: { team_id: t.teamId },
        title: "Todo",
        inline: false,
        properties: [{ name: "Status", type: "status" }],
      });
      const status = created.schema.find((p) => p.name === "Status");
      expect(status?.options?.map((o) => o.group)).toEqual(["to_do", "in_progress", "complete"]);
      expect(status?.default_option).toBe("Not started");
    });
  });

  it("names the title from a title spec, leaving Name free for another property", async () => {
    await withEnv(async (t) => {
      const created = await createDatabase.run(t.env, {
        parent: { team_id: t.teamId },
        title: "Tasks",
        inline: false,
        properties: [
          { name: "Task", type: "title" },
          { name: "Name", type: "text" },
        ],
      });
      const titles = created.schema.filter((p) => p.type === "title");
      expect(titles.map((p) => p.name)).toEqual(["Task"]);
      expect(created.schema.some((p) => p.name === "Name" && p.type === "text")).toBe(true);
    });
  });

  it("sets the description at creation and with update_database_schema; fetch returns it", async () => {
    await withEnv(async (t) => {
      const created = await createDatabase.run(t.env, {
        parent: { team_id: t.teamId },
        title: "Docs",
        inline: false,
        description: "Everything we publish",
        properties: [],
      });
      expect((await fetchSchema(t, created.id)).description).toBe("Everything we publish");

      const updated = await updateDatabaseSchema.run(t.env, { database_id: created.id, description: "Archive" });
      expect(updated.applied).toEqual(["description"]);
      expect((await fetchSchema(t, created.id)).description).toBe("Archive");
    });
  });
});
