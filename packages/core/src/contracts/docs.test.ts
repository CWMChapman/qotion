import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineEvent, defineTool } from "./index.ts";

const input = z.object({ pageId: z.string() });
const output = z.object({ title: z.string() });
const validTool = {
  name: "get_page",
  title: "Get page",
  description: "Returns a page's title by its id.",
  input,
  output,
  example: { input: { pageId: "p1" }, output: { title: "Roadmap" } },
};
const validEvent = {
  type: "page.updated",
  description: "Sent when a page's title or properties change.",
  payload: input,
  example: { pageId: "p1" },
};

describe("defineTool", () => {
  it.each([
    ["bad name", { ...validTool, name: "Bad-Name" }],
    ["short description", { ...validTool, description: "Gets page." }],
    ["example input fails input", { ...validTool, example: { input: { pageId: 1 }, output: { title: "x" } } }],
    ["example output fails output", { ...validTool, example: { input: { pageId: "p1" }, output: {} } }],
  ])("rejects %s", (_name, tool) => {
    expect(() => defineTool(tool as typeof validTool)).toThrow(TypeError);
  });

  it("accepts a valid tool and returns it unchanged", () => {
    expect(defineTool(validTool)).toBe(validTool);
  });
});

describe("defineEvent", () => {
  it.each([
    ["bad type", { ...validEvent, type: "Bad-Name" }],
    ["short description", { ...validEvent, description: "Page done." }],
    ["example fails payload", { ...validEvent, example: { pageId: 1 } }],
  ])("rejects %s", (_name, event) => {
    expect(() => defineEvent(event as typeof validEvent)).toThrow(TypeError);
  });

  it("accepts a valid event and returns it unchanged", () => {
    expect(defineEvent(validEvent)).toBe(validEvent);
  });
});
