import { describe, expect, it } from "vitest";
import { formatToolListEntry } from "./server.ts";
import { tools } from "./tools/index.ts";

describe("tools/list entries", () => {
  it.each(tools.map((tool) => [tool.name, tool] as const))(
    "%s serializes with object-typed input and output schemas",
    (_name, tool) => {
      const entry = formatToolListEntry(tool);
      expect(entry.inputSchema).toMatchObject({ type: "object" });
      expect(entry.outputSchema).toMatchObject({ type: "object" });
      expect(entry.name).toBe(tool.name);
    },
  );

  it("registers every tool once", () => {
    const names = tools.map((tool) => tool.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names.length).toBeGreaterThan(0);
  });
});
