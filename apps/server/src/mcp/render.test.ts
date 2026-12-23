import { CollectionId, RowId, OptionId, type PropertyDef, PropertyId, type PropertyValue, UNTRUSTED_NOTICE, UserId } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import { toStoredValue } from "./refs.ts";
import { pageUrl, relationJson, toJsonProps, toJsonValue, withNotice } from "./render.ts";

const P = {
  title: PropertyId.parse("01950000-0000-7000-8000-000000000001"),
  text: PropertyId.parse("01950000-0000-7000-8000-000000000002"),
  number: PropertyId.parse("01950000-0000-7000-8000-000000000003"),
  select: PropertyId.parse("01950000-0000-7000-8000-000000000004"),
  status: PropertyId.parse("01950000-0000-7000-8000-000000000005"),
  date: PropertyId.parse("01950000-0000-7000-8000-000000000006"),
  url: PropertyId.parse("01950000-0000-7000-8000-000000000007"),
  checkbox: PropertyId.parse("01950000-0000-7000-8000-000000000008"),
};
const O = {
  low: OptionId.parse("01950000-0000-7000-8000-000000000101"),
  high: OptionId.parse("01950000-0000-7000-8000-000000000102"),
  done: OptionId.parse("01950000-0000-7000-8000-000000000202"),
};

const defs: PropertyDef[] = [
  { v: 1, id: P.title, name: "Name", type: "title", config: {} },
  { v: 1, id: P.text, name: "Notes", type: "text", config: {} },
  { v: 1, id: P.number, name: "Points", type: "number", config: { format: "number" } },
  {
    v: 1,
    id: P.select,
    name: "Priority",
    type: "select",
    config: { options: [{ id: O.low, name: "Low", color: "gray" }, { id: O.high, name: "High", color: "blue" }] },
  },
  {
    v: 1,
    id: P.status,
    name: "Status",
    type: "status",
    config: {
      options: [{ id: O.done, name: "Done", color: "green" }],
      groups: [
        { id: "to_do", name: "To-do", optionIds: [] },
        { id: "in_progress", name: "In progress", optionIds: [] },
        { id: "complete", name: "Complete", optionIds: [O.done] },
      ],
    },
  },
  { v: 1, id: P.date, name: "Due", type: "date", config: {} },
  { v: 1, id: P.url, name: "Link", type: "url", config: {} },
  { v: 1, id: P.checkbox, name: "Done?", type: "checkbox", config: {} },
];

function defNamed(name: string): PropertyDef {
  const def = defs.find((d) => d.name === name);
  if (def === undefined) throw new Error(`fixture missing ${name}`);
  return def;
}

describe("toJsonValue and toStoredValue round trip", () => {
  it.each<[string, PropertyValue]>([
    ["Name", [{ text: "Hello" }]],
    ["Notes", [{ text: "Plain" }]],
    ["Points", 7],
    ["Priority", O.high],
    ["Status", O.done],
    ["Due", { start: "2026-03-01" }],
    ["Due", { start: "2026-03-01", end: "2026-03-05" }],
    ["Due", { start: "2026-03-01T10:00:00.000Z" }],
    ["Link", "https://example.com/a"],
    ["Done?", true],
  ])("%s round-trips %j", (name, value) => {
    const def = defNamed(name);
    expect(toStoredValue(def, toJsonValue(def, value))).toEqual(value);
  });

  it("flattens rich text to plain text", () => {
    const out = toJsonValue(defNamed("Notes"), [{ text: "Bold ", bold: true }, { text: "and plain" }]);
    expect(out).toBe("Bold and plain");
  });

  it("gives null for an absent value and for a select option that no longer exists", () => {
    expect(toJsonValue(defNamed("Points"), undefined)).toBeNull();
    expect(toJsonValue(defNamed("Priority"), OptionId.parse("01950000-0000-7000-8000-000000000009"))).toBeNull();
  });
});

describe("toJsonProps", () => {
  it("keys by property name in property order and nulls a missing value", () => {
    const out = toJsonProps(defs, { [P.number]: 2, [P.select]: O.low });
    expect(Object.keys(out)).toEqual(["Name", "Notes", "Points", "Priority", "Status", "Due", "Link", "Done?"]);
    expect(out).toMatchObject({ Points: 2, Priority: "Low", Status: null, Name: null });
  });
});

describe("pageUrl and withNotice", () => {
  it("builds the page URL without doubling the slash after the app origin", () => {
    expect(pageUrl("https://app.example/", "acme", "p1")).toBe("https://app.example/u/0/w/acme/p/p1");
  });

  it("adds the untrusted-data notice and keeps the rest of the output", () => {
    expect(withNotice({ id: "p1" })).toEqual({ id: "p1", notice: UNTRUSTED_NOTICE });
  });
});

describe("person values", () => {
  it("renders people as id and name, empty as an empty list", () => {
    const user = UserId.parse("01950000-0000-7000-8000-000000000001");
    const who: PropertyDef = { v: 1, id: P.text, name: "Who", type: "person", config: {} };
    expect(toJsonValue(who, [user], new Map([[user, "Ada"]]))).toEqual([{ id: user, name: "Ada" }]);
    expect(toJsonValue(who, undefined)).toEqual([]);
  });
});

describe("relation values", () => {
  const a = "01950000-0000-7000-8000-000000000301";
  const def: PropertyDef = { v: 1, id: P.text, name: "Linked", type: "relation", config: { targetCollectionId: CollectionId.parse(O.low), limit: "no_limit", pair: null } };

  it("renders readable pages with their title and URL, and reads ids or page URLs back", () => {
    const hidden = "01950000-0000-7000-8000-000000000302";
    const links = { related: new Map([[RowId.parse(a), "One"]]), url: (id: string) => `https://x.test/p/${id}` };
    expect(relationJson([a, hidden], links)).toContainEqual({ id: a, title: "One", url: `https://x.test/p/${a}` });
    expect(toStoredValue(def, [a, `https://x.test/p/${hidden}`])).toEqual([a, hidden]);
    expect(toStoredValue(def, null)).toEqual([]);
  });
});
