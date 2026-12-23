import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  MCP_TOOL_DESCRIPTIONS,
  MCP_TOOL_NAMES,
  MCP_TOOL_SCHEMAS,
  McpToolName,
  UNTRUSTED_NOTICE,
} from "../index.ts";

const ID = "01950000-0000-7000-8000-000000000030";
const TEAM = "01950000-0000-7000-8000-000000000020";

describe("MCP tool contracts", () => {
  it("lists the 18 tool names once, matching the enum", () => {
    expect(MCP_TOOL_NAMES).toHaveLength(18);
    expect(new Set(MCP_TOOL_NAMES).size).toBe(18);
    expect([...MCP_TOOL_NAMES]).toEqual(McpToolName.options);
  });

  describe.each(MCP_TOOL_NAMES)("%s", (name) => {
    const schemas = MCP_TOOL_SCHEMAS[name];

    it("has a description that ends with the untrusted-data notice", () => {
      const description = MCP_TOOL_DESCRIPTIONS[name];
      expect(description.length).toBeGreaterThan(UNTRUSTED_NOTICE.length + 20);
      expect(description.endsWith(UNTRUSTED_NOTICE)).toBe(true);
    });

    it("has schemas, a write flag and annotations that agree with it", () => {
      expect(schemas.input).toBeInstanceOf(z.ZodType);
      expect(schemas.output).toBeInstanceOf(z.ZodType);
      expect(typeof schemas.write).toBe("boolean");
      expect(schemas.annotations.readOnlyHint === true).toBe(!schemas.write);
      if (!schemas.write) expect(schemas.annotations.destructiveHint).toBeUndefined();
    });

    it("converts input and output to JSON Schema", () => {
      expect(() => z.toJSONSchema(schemas.input, { io: "input" })).not.toThrow();
      expect(() => z.toJSONSchema(schemas.output)).not.toThrow();
    });
  });

  it("marks update_page, archive_pages and update_database_schema destructive", () => {
    const destructive = MCP_TOOL_NAMES.filter((n) => MCP_TOOL_SCHEMAS[n].annotations.destructiveHint === true);
    expect(destructive).toEqual(["update_page", "archive_pages", "update_database_schema"]);
  });

  it("search rejects a 201-char query and defaults the limit to 10", () => {
    const { input } = MCP_TOOL_SCHEMAS.search;
    expect(input.safeParse({ query: "q".repeat(200) }).success).toBe(true);
    expect(input.safeParse({ query: "q".repeat(201) }).success).toBe(false);
    expect(input.parse({ query: "q" })).toEqual({ query: "q", limit: 10 });
    expect(input.safeParse({ query: "q", limit: 26 }).success).toBe(false);
  });

  it.each([
    [50, true],
    [51, false],
    [0, false],
  ])("create_pages with %i pages: %s", (count, ok) => {
    const pages = Array.from({ length: count }, (_v, i) => ({ title: `Page ${i}` }));
    const parsed = MCP_TOOL_SCHEMAS.create_pages.input.safeParse({ parent: { team_id: TEAM }, pages });
    expect(parsed.success).toBe(ok);
  });

  it("create_pages needs exactly one parent kind", () => {
    const { input } = MCP_TOOL_SCHEMAS.create_pages;
    const pages = [{ title: "A" }];
    expect(input.safeParse({ parent: { database_id: ID }, pages }).success).toBe(true);
    expect(input.safeParse({ parent: { database_id: ID, team_id: TEAM }, pages }).success).toBe(false);
    expect(input.safeParse({ parent: {}, pages }).success).toBe(false);
  });

  it("list_users output declares no email or role", () => {
    const json = JSON.stringify(z.toJSONSchema(MCP_TOOL_SCHEMAS.list_users.output));
    expect(json).not.toMatch(/email|role/i);
    const parsed = MCP_TOOL_SCHEMAS.list_users.output.parse({ users: [{ id: ID, name: "Ada", email: "a@b.c" }] });
    expect(parsed).toEqual({ users: [{ id: ID, name: "Ada" }] });
  });

  it("content outputs carry the notice literal", () => {
    const empty = { results: [] };
    expect(MCP_TOOL_SCHEMAS.search.output.safeParse({ ...empty, notice: UNTRUSTED_NOTICE }).success).toBe(true);
    expect(MCP_TOOL_SCHEMAS.search.output.safeParse({ ...empty, notice: "other" }).success).toBe(false);
  });

  it("query_database caps filter nesting at 4 groups", () => {
    const nest = (depth: number): unknown =>
      depth === 0 ? { operator: "and", filters: [] } : { operator: "and", filters: [nest(depth - 1)] };
    const { input } = MCP_TOOL_SCHEMAS.query_database;
    expect(input.safeParse({ database_id: ID, filter: nest(3) }).success).toBe(true);
    expect(input.safeParse({ database_id: ID, filter: nest(4) }).success).toBe(false);
  });
});

describe("teamspace tool contracts", () => {
  it("list_pages needs exactly one of team_id and parent_page_id", () => {
    const { input } = MCP_TOOL_SCHEMAS.list_pages;
    expect(input.parse({ team_id: TEAM })).toEqual({ team_id: TEAM, limit: 50 });
    expect(input.safeParse({ parent_page_id: ID }).success).toBe(true);
    expect(input.safeParse({}).success).toBe(false);
    expect(input.safeParse({ team_id: TEAM, parent_page_id: ID }).success).toBe(false);
  });

  it("create_pages accepts the Private section as a parent", () => {
    const { input } = MCP_TOOL_SCHEMAS.create_pages;
    expect(input.safeParse({ parent: { private: true }, pages: [{ title: "x" }] }).success).toBe(true);
    expect(input.safeParse({ parent: { private: false }, pages: [{ title: "x" }] }).success).toBe(false);
  });
});

describe("database schema tool contracts", () => {
  const parent = { team_id: TEAM };

  it("create_database takes a formula, status groups and default, and a description", () => {
    const { input } = MCP_TOOL_SCHEMAS.create_database;
    const properties = [
      { name: "Rate", type: "formula", formula: { expression: 'prop("Views") * 2' } },
      { name: "Stage", type: "status", default_option: "Doing", options: [{ name: "Doing", group: "in_progress" }] },
    ];
    expect(input.safeParse({ parent, title: "T", description: "About", properties }).success).toBe(true);
    const badGroup = [{ name: "Stage", type: "status", options: [{ name: "A", group: "later" }] }];
    expect(input.safeParse({ parent, title: "T", properties: badGroup }).success).toBe(false);
    expect(input.safeParse({ parent, title: "T", properties: [{ name: "F", type: "formula", formula: { expression: "" } }] }).success).toBe(false);
    expect(input.safeParse({ parent, title: "T", description: "d".repeat(2_001), properties: [] }).success).toBe(false);
  });

  it("update_database_schema takes set_formula and description", () => {
    const { input } = MCP_TOOL_SCHEMAS.update_database_schema;
    expect(input.safeParse({ database_id: ID, set_formula: [{ property: "Rate", expression: "1" }], description: "" }).success).toBe(true);
    expect(input.safeParse({ database_id: ID, set_formula: [] }).success).toBe(false);
  });

  it("option names and renames are trimmed, non-blank and at most 100 characters", () => {
    const { input } = MCP_TOOL_SCHEMAS.update_database_schema;
    const rename = (to: string) => input.safeParse({ database_id: ID, update_options: [{ property: "Tag", options: [{ name: "Bug", rename: to }] }] });
    const add = (name: string) => input.safeParse({ database_id: ID, add_options: [{ property: "Tag", options: [{ name }] }] });
    expect(rename("   ").success).toBe(false);
    expect(rename("x".repeat(101)).success).toBe(false);
    expect(add("  ").success).toBe(false);
    expect(add("y".repeat(101)).success).toBe(false);
    expect(add("y".repeat(100)).success).toBe(true);
    const parsed = MCP_TOOL_SCHEMAS.update_database_schema.input.parse({ database_id: ID, update_options: [{ property: "Tag", options: [{ name: "Bug", rename: "  Defect  " }] }] });
    expect(parsed).toMatchObject({ update_options: [{ options: [{ rename: "Defect" }] }] });
  });

  it("schema entries carry option groups, the default option and formula expressions", () => {
    const entry = {
      id: ID,
      name: "Stage",
      type: "status",
      options: [{ id: ID, name: "Doing", group: "in_progress" }],
      default_option: "Doing",
    };
    const formula = { id: ID, name: "Rate", type: "formula", formula: { expression: "1" } };
    const out = MCP_TOOL_SCHEMAS.fetch.output.parse({
      id: ID, type: "database", title: "T", url: "https://x.test/p", workspace_id: ID,
      description: "About", schema: [entry, formula], notice: UNTRUSTED_NOTICE,
    });
    expect(out).toMatchObject({ description: "About", schema: [entry, formula] });
  });
});
