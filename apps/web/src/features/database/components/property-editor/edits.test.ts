import { OptionId, type PropertyDef, PropertyDef as PropertyDefSchema, PropertyId, type StatusGroup } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import { withOption } from "../values/option-config.ts";
import { groupsWithout, moveOption, placeStatusOption, statusDropTarget } from "./edits.ts";

const oid = (n: number) => OptionId.parse(`00000000-0000-4000-8000-00000000000${n}`);
const [A, B, C, D] = [oid(1), oid(2), oid(3), oid(4)];
const opt = (id: OptionId, name: string) => ({ id, name, color: "gray" as const });

function status(groups: [OptionId[], OptionId[], OptionId[]]): Extract<PropertyDef, { type: "status" }> {
  return {
    v: 1,
    id: PropertyId.parse("00000000-0000-4000-8000-0000000000a1"),
    name: "Stage",
    type: "status",
    config: {
      options: groups.flat().map((id) => opt(id, ["", "A", "B", "C", "D"][Number(id.slice(-1))] ?? "?")),
      groups: [
        { id: "to_do", name: "To-do", optionIds: groups[0] },
        { id: "in_progress", name: "In progress", optionIds: groups[1] },
        { id: "complete", name: "Complete", optionIds: groups[2] },
      ],
    },
  };
}

/** The config still parses: groups partition the options. */
const valid = (def: PropertyDef, config: ReturnType<typeof placeStatusOption>): boolean => PropertyDefSchema.safeParse({ ...def, config }).success;

const shape = (config: ReturnType<typeof placeStatusOption>): OptionId[][] | null =>
  config !== null && "groups" in config ? config.groups.map((g) => g.optionIds) : null;

describe("statusDropTarget", () => {
  // Rows: [h1, A, B, h2, h3, C]; D is not in the list.
  const groups: StatusGroup[] = status([[A, B], [], [C]]).config.groups;
  it.each([
    [0, "to_do", 0],
    [1, "to_do", 0],
    [2, "to_do", 1],
    [3, "to_do", 2],
    [4, "in_progress", 0],
    [5, "complete", 0],
    [6, "complete", 1],
    [99, "complete", 1],
  ])("slot %i lands in %s at %i", (slot, group, index) => {
    expect(statusDropTarget(groups, slot)).toEqual({ group, index });
  });
});

describe("placeStatusOption", () => {
  const def = status([[A, B], [C], []]);
  it.each([
    { name: "within a group, to the front", id: B, to: { group: "to_do", index: 0 }, expected: [[B, A], [C], []] },
    { name: "within a group, to the end", id: A, to: { group: "to_do", index: 5 }, expected: [[B, A], [C], []] },
    { name: "across groups", id: A, to: { group: "in_progress", index: 1 }, expected: [[B], [C, A], []] },
    { name: "into an empty group", id: C, to: { group: "complete", index: 0 }, expected: [[A, B], [], [C]] },
  ] as const)("$name", ({ id, to, expected }) => {
    const config = placeStatusOption(def, id, to);
    expect(shape(config)).toEqual(expected);
    expect(valid(def, config)).toBe(true);
  });

  it("does nothing for an unknown option or another type", () => {
    expect(placeStatusOption(def, D, { group: "to_do", index: 0 })).toBeNull();
    expect(placeStatusOption({ v: 1, id: def.id, name: "Notes", type: "text", config: {} }, A, { group: "to_do", index: 0 })).toBeNull();
  });

  it("groupsWithout drops only that option", () => {
    expect(groupsWithout(def, A).map((g) => g.optionIds)).toEqual([[B], [C], []]);
  });
});

describe("moveOption on a status", () => {
  const def = status([[A, B], [C], []]);
  it.each([
    [A, 1, [[B, A], [C], []]],
    [B, 1, [[A], [B, C], []]],
    [C, -1, [[A, B, C], [], []]],
    [C, 1, [[A, B], [], [C]]],
  ] as const)("moves %s by %i", (id, delta, expected) => {
    expect(shape(moveOption(def, id, delta))).toEqual(expected);
  });

  it("stops at the first and last place", () => {
    expect(moveOption(def, A, -1)).toBeNull();
    expect(moveOption(status([[A], [], [B]]), B, 1)).toBeNull();
  });
});

describe("withOption", () => {
  it("adds a status option to the given group, defaulting to to-do", () => {
    const def = status([[A], [B], [C]]);
    const added = opt(D, "New");
    const inProgress = withOption(def, added, "in_progress");
    expect(shape(inProgress)).toEqual([[A], [B, D], [C]]);
    expect(shape(withOption(def, added))).toEqual([[A, D], [B], [C]]);
    expect(valid(def, inProgress)).toBe(true);
  });
});
