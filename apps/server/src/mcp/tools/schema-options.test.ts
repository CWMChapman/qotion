import { CollectionId, PropertyId } from "@tn/core/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { closeTestDb } from "../../../test/harness/db.ts";
import { createMcpTestEnv } from "../../../test/harness/mcp.ts";
import { toStoredProps } from "../refs.ts";
import { createDatabase } from "./create-database.ts";
import { fetch } from "./fetch.ts";
import { updateDatabaseSchema } from "./update-database-schema.ts";

// update_options and set_default: options are stored by id, so rows keep their values through every change.

afterAll(async () => {
  await closeTestDb();
});

type Env = Awaited<ReturnType<typeof createMcpTestEnv>>;

async function seedStatusDatabase(t: Env) {
  const created = await createDatabase.run(t.env, {
    parent: { team_id: t.teamId },
    title: "Tasks",
    inline: false,
    properties: [
      { name: "Status", type: "status", options: [{ name: "Todo" }, { name: "Review", group: "complete" }, { name: "Done", group: "complete" }] },
      { name: "Tag", type: "select", options: [{ name: "Bug", color: "red" }] },
    ],
  });
  const ctx = await t.env.ctxFor(t.workspace.id);
  const collectionId = CollectionId.parse(created.id);
  const col = await t.env.services.collection(ctx, collectionId);
  const defs = col.properties.map((p) => p.def);
  const row = await t.env.services.createPage(ctx, {
    parent: { type: "collection", collectionId },
    title: "Row",
    properties: toStoredProps(defs, { Status: "Review", Tag: "Bug" }),
  });
  const before = await t.env.services.page(ctx, row.id);
  return { created, ctx, rowId: row.id, before: before.properties };
}

describe("update_database_schema update_options and set_default", () => {
  it("regroups, recolors and renames status options and sets the default; rows keep their values", async () => {
    const t = await createMcpTestEnv();
    try {
      const { created, ctx, rowId, before } = await seedStatusDatabase(t);
      const updated = await updateDatabaseSchema.run(t.env, {
        database_id: created.id,
        update_options: [
          { property: "Status", options: [{ name: "review", group: "in_progress", color: "yellow", rename: "In review" }] },
          { property: "Tag", options: [{ name: "Bug", rename: "Defect", color: "orange" }] },
        ],
        set_default: [{ property: "Status", option: "In review" }],
      });
      expect(updated.applied).toEqual(["update_options:Status", "set_default:Status->In review", "update_options:Tag"]);

      const after = await t.env.services.page(ctx, rowId);
      expect(after.properties).toEqual(before);

      const fetched = await fetch.run(t.env, { id: created.id });
      const status = fetched.schema?.find((p) => p.name === "Status");
      expect(status?.default_option).toBe("In review");
      expect(status?.options?.map((o) => [o.name, o.group, o.color])).toEqual([
        ["Todo", "to_do", "gray"],
        ["In review", "in_progress", "yellow"],
        ["Done", "complete", "gray"],
      ]);
      const tag = fetched.schema?.find((p) => p.name === "Tag");
      expect(tag?.options?.map((o) => [o.name, o.color])).toEqual([["Defect", "orange"]]);

      const statusId = PropertyId.parse(status?.id);
      expect(after.properties[statusId]).toBe(status?.options?.[1]?.id);
      const row = await fetch.run(t.env, { id: rowId });
      expect(row.properties).toMatchObject({ Status: "In review", Tag: "Defect" });
    } finally {
      await t.close();
    }
  });

  it("set_default can name an option added in the same call", async () => {
    const t = await createMcpTestEnv();
    try {
      const { created } = await seedStatusDatabase(t);
      const updated = await updateDatabaseSchema.run(t.env, {
        database_id: created.id,
        add_options: [{ property: "Status", options: [{ name: "Blocked", group: "in_progress" }] }],
        set_default: [{ property: "Status", option: "Blocked" }],
      });
      const status = updated.schema.find((p) => p.name === "Status");
      expect(status?.default_option).toBe("Blocked");
      expect(updated.applied).toEqual(["add_options:Status", "set_default:Status->Blocked"]);
    } finally {
      await t.close();
    }
  });

  it("refuses an unknown option, a group on a select, a default on a select and an empty change", async () => {
    const t = await createMcpTestEnv();
    try {
      const { created } = await seedStatusDatabase(t);
      const id = created.id;
      const cases = [
        { input: { update_options: [{ property: "Status", options: [{ name: "Nope", group: "complete" as const }] }] }, message: /no option "Nope"/ },
        { input: { update_options: [{ property: "Tag", options: [{ name: "Bug", group: "complete" as const }] }] }, message: /only status options have a group/ },
        { input: { set_default: [{ property: "Tag", option: "Bug" }] }, message: /only status properties have a default/ },
        { input: { set_default: [{ property: "Status", option: "Nope" }] }, message: /no option "Nope"/ },
        { input: { update_options: [{ property: "Status", options: [{ name: "Todo" }] }] }, message: /needs rename, color or group/ },
        { input: { update_options: [{ property: "Status", options: [{ name: "Todo", rename: "done" }] }] }, message: /already exists/ },
      ];
      for (const c of cases) {
        await expect(updateDatabaseSchema.run(t.env, { database_id: id, ...c.input })).rejects.toMatchObject({ code: "VALIDATION_FAILED", message: expect.stringMatching(c.message) });
      }
      const fetched = await fetch.run(t.env, { id });
      expect(fetched.schema?.find((p) => p.name === "Status")?.default_option).toBe("Todo");
    } finally {
      await t.close();
    }
  });

  it("applies option edits after a rename of the same property, named by its old or new name", async () => {
    const t = await createMcpTestEnv();
    try {
      const { created } = await seedStatusDatabase(t);
      const updated = await updateDatabaseSchema.run(t.env, {
        database_id: created.id,
        rename: [{ property: "Tag", name: "Kind" }, { property: "Status", name: "Stage" }],
        add_options: [{ property: "Kind", options: [{ name: "Chore" }] }],
        update_options: [{ property: "Tag", options: [{ name: "Bug", rename: "Defect" }] }],
        set_default: [{ property: "Stage", option: "Done" }],
      });
      expect(updated.applied).toEqual([
        "rename:Tag->Kind",
        "rename:Status->Stage",
        "add_options:Tag",
        "update_options:Tag",
        "set_default:Status->Done",
      ]);
      const kind = updated.schema.find((p) => p.name === "Kind");
      expect(kind?.options?.map((o) => o.name)).toEqual(["Defect", "Chore"]);
      expect(updated.schema.find((p) => p.name === "Stage")?.default_option).toBe("Done");
    } finally {
      await t.close();
    }
  });

  it("refuses remove with another change to the same property before applying anything", async () => {
    const t = await createMcpTestEnv();
    try {
      const { created } = await seedStatusDatabase(t);
      const cases = [
        { rename: [{ property: "Status", name: "Stage" }], remove: ["Tag"], update_options: [{ property: "Tag", options: [{ name: "Bug", color: "blue" as const }] }] },
        { remove: ["Tag"], rename: [{ property: "Tag", name: "Kind" }] },
        { remove: ["Tag"], set_formula: [{ property: "Tag", expression: "1" }] },
      ];
      for (const c of cases) {
        await expect(updateDatabaseSchema.run(t.env, { database_id: created.id, ...c })).rejects.toMatchObject({
          code: "VALIDATION_FAILED",
          message: expect.stringMatching(/Tag: is removed in this call/),
        });
      }
      const fetched = await fetch.run(t.env, { id: created.id });
      expect(fetched.schema?.map((p) => p.name)).toEqual(["Name", "Status", "Tag"]);
    } finally {
      await t.close();
    }
  });

  it("refuses duplicate added option names and an ambiguous option name", async () => {
    const t = await createMcpTestEnv();
    try {
      const { created } = await seedStatusDatabase(t);
      const id = created.id;
      const cases = [
        { input: { add_options: [{ property: "Tag", options: [{ name: "bug" }] }] }, message: /an option named "bug" already exists/ },
        { input: { add_options: [{ property: "Tag", options: [{ name: "New" }, { name: "new" }] }] }, message: /an option named "new" already exists/ },
      ];
      for (const c of cases) {
        await expect(updateDatabaseSchema.run(t.env, { database_id: id, ...c.input })).rejects.toMatchObject({ code: "VALIDATION_FAILED", message: expect.stringMatching(c.message) });
      }
      const fetched = await fetch.run(t.env, { id });
      expect(fetched.schema?.find((p) => p.name === "Tag")?.options?.map((o) => o.name)).toEqual(["Bug"]);

      // Older data may hold two options whose names differ only in case: naming either by name is refused.
      const ctx = await t.env.ctxFor(t.workspace.id);
      const collectionId = CollectionId.parse(id);
      const tag = (await t.env.services.collection(ctx, collectionId)).properties.find((p) => p.def.name === "Tag");
      if (tag?.def.type !== "select") throw new Error("Tag is a select");
      const extra = { id: "01950000-0000-7000-8000-0000000000aa", name: "BUG", color: "blue" };
      await t.env.services.applySchemaOp(ctx, collectionId, { op: "set_config", propertyId: tag.def.id, version: tag.version, config: { options: [...tag.def.config.options, extra] } });
      await expect(
        updateDatabaseSchema.run(t.env, { database_id: id, update_options: [{ property: "Tag", options: [{ name: "bug", color: "green" }] }] }),
      ).rejects.toMatchObject({ code: "VALIDATION_FAILED", message: expect.stringMatching(/more than one option is named "bug"; use its id/) });
      const byId = await updateDatabaseSchema.run(t.env, { database_id: id, update_options: [{ property: "Tag", options: [{ name: extra.id, color: "green" }] }] });
      expect(byId.schema.find((p) => p.name === "Tag")?.options?.map((o) => [o.name, o.color])).toEqual([["Bug", "red"], ["BUG", "green"]]);
    } finally {
      await t.close();
    }
  });
});
