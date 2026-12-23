import { MCP_TOOL_DESCRIPTIONS, MCP_TOOL_NAMES, MCP_TOOL_SCHEMAS } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { MCP_TOOLS } from "./tools/index.ts";

describe("MCP tools snapshot", () => {
  it("matches mcp-tools.v1.json and includes all contract tools with descriptions and schemas", async () => {
    const names = MCP_TOOLS.map((t) => t.name);
    expect(names).toEqual([...MCP_TOOL_NAMES]);
    expect(names).toContain("get_comments");
    expect(names).toContain("create_comment");

    const catalog = MCP_TOOLS.map((tool) => ({
      name: tool.name,
      description: MCP_TOOL_DESCRIPTIONS[tool.name],
      inputSchema: z.toJSONSchema(tool.input),
      outputSchema: z.toJSONSchema(tool.output),
      annotations: MCP_TOOL_SCHEMAS[tool.name].annotations,
    }));

    for (const entry of catalog) {
      expect(entry.description.length).toBeGreaterThan(0);
    }

    await expect(`${JSON.stringify(catalog, null, 2)}\n`).toMatchFileSnapshot("../../mcp-tools.v1.json");
  });
});
