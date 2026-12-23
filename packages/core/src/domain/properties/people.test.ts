import { describe, expect, it } from "vitest";
import { type PropertyDef, PropertyDef as Def, UserId, parsePropertyValue, validatePropertyValue } from "../../contracts/index.ts";
import { coerceValue, coerceValueWith } from "./coerce.ts";
import { compareValuesWith, isEmptyValue } from "./compare.ts";
import { formatValue } from "./format.ts";
import { peopleOf, peopleText } from "./people.ts";

const propId = "01950000-0000-7000-8000-000000000070";
const def = (type: "person" | "text" | "created_by"): PropertyDef => Def.parse({ v: 1, id: propId, name: "P", type, config: {} });
const user = (n: number) => UserId.parse(`01950000-0000-7000-8000-0000000000${String(n).padStart(2, "0")}`);
const [ada, bob, gone] = [user(1), user(2), user(3)];
const people = new Map([
  [ada, "Ada Lovelace"],
  [bob, "Bob"],
]);

describe("person values", () => {
  it.each<[string, unknown, unknown[]]>([
    ["a list", [ada, bob], [ada, bob]],
    ["duplicates once", [ada, ada], [ada]],
    ["junk dropped", [ada, 5, "x"], [ada]],
    ["not a list", "x", []],
    ["nothing", undefined, []],
  ])("reads %s", (_name, raw, expected) => {
    expect(peopleOf(raw)).toEqual(expected);
  });

  it("validates writes strictly", () => {
    expect(validatePropertyValue(def("person"), [ada])).toEqual({ ok: true, value: [ada] });
    for (const bad of [[ada, ada], ["nope"], ada, Array.from({ length: 51 }, (_, i) => user(i + 1))]) expect(validatePropertyValue(def("person"), bad).ok).toBe(false);
    expect(parsePropertyValue(def("person"), "junk")).toBeNull();
  });

  it("names, formats, sorts and is empty", () => {
    expect(peopleText([bob, gone], { people })).toBe("Bob, Unknown user");
    expect(formatValue(def("person"), [ada], { zone: "UTC", people })).toBe("Ada Lovelace");
    expect(isEmptyValue(def("person"), [])).toBe(true);
    const sort = (a: unknown, b: unknown) => compareValuesWith(def("person"), [a, b], { people });
    expect(sort([ada], [bob])).toBeLessThan(0);
    expect(sort([ada], [ada, bob])).toBeLessThan(0);
    expect(sort([], [bob])).toBeGreaterThan(0);
  });

  it("converts by member name, from computed people and to text", () => {
    const to = (from: "text" | "created_by", v: unknown) => coerceValueWith(def(from), def("person"), { v, people });
    expect(to("text", [{ text: "ada lovelace, BOB, Nobody" }])).toEqual([ada, bob]);
    expect(to("text", [{ text: "Nobody" }])).toBeNull();
    expect(to("created_by", bob)).toEqual([bob]);
    expect(coerceValueWith(def("person"), def("text"), { v: [bob], people })).toEqual([{ text: "Bob" }]);
    expect(coerceValue(def("person"), def("created_by"), [bob])).toBeNull();
  });
});
