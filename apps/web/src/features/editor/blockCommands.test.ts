import { describe, expect, it } from "vitest";
import { availableCommands, currentTurn, filterCommands } from "./blockCommands.ts";

const all = availableCommands({ canTurn: true, canColor: true, canComment: true });
const labels = (query: string) => filterCommands(all, query).map((command) => command.label);

describe("filterCommands", () => {
  it("matches aliases and labels, names starting with the query first", () => {
    expect(labels("h2")).toEqual(["Heading 2", "Toggle heading 2"]);
    expect(labels("HEAD")).toEqual(["Heading 1", "Heading 2", "Heading 3", "Toggle heading 1", "Toggle heading 2", "Toggle heading 3"]);
    expect(labels("red")).toEqual(["Red text", "Red background", "Numbered list"]);
    expect(labels("todo")).toEqual(["To-do list"]);
    expect(labels("call")).toEqual(["Callout"]);
    expect(labels("bullet")).toEqual(["Bulleted list"]);
    expect(labels("text")[0]).toBe("Text");
    expect(labels("zzqx")).toEqual([]);
  });

  it("finds Move to by its name and aliases, only where the host offers it", () => {
    const movable = availableCommands({ canTurn: true, canColor: true, canComment: true, canMove: true });
    const found = (query: string) => filterCommands(movable, query).map((command) => command.label);
    expect(found("move")).toEqual(["Move to", "Delete"]);
    expect(found("mv")).toEqual(["Move to"]);
    expect(labels("mv")).toEqual([]);
  });

  it("offers only what the target blocks can do", () => {
    const table = availableCommands({ canTurn: false, canColor: false, canComment: false });
    expect(table.map((command) => command.label)).toEqual(["Copy link to block", "Duplicate", "Delete"]);
  });
});

describe("currentTurn", () => {
  it("tells headings from toggle headings", () => {
    expect(currentTurn({ type: "heading", props: { level: 2, isToggleable: false } })?.label).toBe("Heading 2");
    expect(currentTurn({ type: "heading", props: { level: 2, isToggleable: true } })?.label).toBe("Toggle heading 2");
    expect(currentTurn({ type: "table", props: {} })).toBeUndefined();
  });
});
