import { describe, expect, it } from "vitest";
import { mapNotionProperties, statusGroupIds } from "./properties.ts";

const opt = (id: string, name: string) => ({ id, name, color: "default" });
const status = (groups: Array<{ id: string; name: string; option_ids: string[] }>, options: ReturnType<typeof opt>[]) =>
  mapNotionProperties({ Stage: { type: "status", status: { options, groups } } })[0];

const UUID = (n: number) => `1b2c3d4e-0000-4000-8000-00000000000${n}`;

describe("statusGroupIds", () => {
  it.each([
    [["Backlog", "Doing", "Shipped"], ["to_do", "in_progress", "complete"]],
    [["Backlog", "Complete"], ["to_do", "complete"]],
    [["Waiting", "Complete", "Started"], ["to_do", "complete", "in_progress"]],
    [["To-do", "Doing", "Done"], ["to_do", "in_progress", "complete"]],
    [["Done", "Finished"], ["complete", "to_do"]],
  ])("maps %j to unique ids %j", (names, expected) => {
    expect(statusGroupIds(names.map((name, i) => ({ id: UUID(i), name })))).toEqual(expected);
  });

  it("is null for more groups than we have", () => {
    expect(statusGroupIds(["a", "b", "c", "d"].map((name, i) => ({ id: UUID(i), name })))).toBeNull();
  });
});

describe("notion-api status property groups", () => {
  it("keeps every option when all three groups are renamed", () => {
    const mapped = status(
      [
        { id: UUID(1), name: "Backlog", option_ids: ["o1"] },
        { id: UUID(2), name: "Doing", option_ids: ["o2", "o3"] },
        { id: UUID(3), name: "Shipped", option_ids: ["o4"] },
      ],
      [opt("o1", "Idea"), opt("o2", "Build"), opt("o3", "Review"), opt("o4", "Live")],
    );
    expect(mapped).toMatchObject({ type: "status" });
    expect(mapped).toMatchObject({ groups: [{ id: "to_do" }, { id: "in_progress" }, { id: "complete" }] });
    expect(mapped).toMatchObject({ groups: [{ options: [{ name: "Idea" }] }, { options: [{ name: "Build" }, { name: "Review" }] }, { options: [{ name: "Live" }] }] });
  });

  it("does not let a renamed group take complete from a later Complete group", () => {
    const mapped = status(
      [
        { id: UUID(1), name: "Parked", option_ids: ["o1"] },
        { id: UUID(2), name: "Complete", option_ids: ["o2"] },
      ],
      [opt("o1", "Hold"), opt("o2", "Done")],
    );
    expect(mapped).toMatchObject({ groups: [{ id: "to_do", name: "Parked" }, { id: "complete", name: "Complete" }] });
  });

  it("reports four groups as unsupported", () => {
    const groups = ["a", "b", "c", "d"].map((name, i) => ({ id: UUID(i), name, option_ids: [] }));
    expect(status(groups, [])).toMatchObject({ type: "unsupported", notionType: "status" });
  });
});
