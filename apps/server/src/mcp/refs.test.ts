import { type JsonPropertyValue, OptionId, type PropertyDef, PropertyId, type PropertyValue, PropertyDef as PropertyDefSchema, UserId } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import { AppError } from "../errors.ts";
import { filterEmails, personEmails, resolveFilter, resolveOption, resolveProperty, resolveSorts, sanitizeAgentMarkdown, toStoredProps, toStoredValue } from "./refs.ts";

const P = {
  title: PropertyId.parse("01950000-0000-7000-8000-000000000001"),
  text: PropertyId.parse("01950000-0000-7000-8000-000000000002"),
  number: PropertyId.parse("01950000-0000-7000-8000-000000000003"),
  select: PropertyId.parse("01950000-0000-7000-8000-000000000004"),
  status: PropertyId.parse("01950000-0000-7000-8000-000000000005"),
  date: PropertyId.parse("01950000-0000-7000-8000-000000000006"),
  url: PropertyId.parse("01950000-0000-7000-8000-000000000007"),
  checkbox: PropertyId.parse("01950000-0000-7000-8000-000000000008"),
  formula: PropertyId.parse("01950000-0000-7000-8000-000000000009"),
  statusDup: PropertyId.parse("01950000-0000-7000-8000-00000000000a"),
};
const O = {
  low: OptionId.parse("01950000-0000-7000-8000-000000000101"),
  high: OptionId.parse("01950000-0000-7000-8000-000000000102"),
  todo: OptionId.parse("01950000-0000-7000-8000-000000000201"),
  done: OptionId.parse("01950000-0000-7000-8000-000000000202"),
};

const props: PropertyDef[] = [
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
      options: [{ id: O.todo, name: "Not started", color: "gray" }, { id: O.done, name: "Done", color: "green" }],
      groups: [
        { id: "to_do", name: "To-do", optionIds: [O.todo] },
        { id: "in_progress", name: "In progress", optionIds: [] },
        { id: "complete", name: "Complete", optionIds: [O.done] },
      ],
    },
  },
  { v: 1, id: P.date, name: "Due", type: "date", config: {} },
  { v: 1, id: P.url, name: "Link", type: "url", config: {} },
  { v: 1, id: P.checkbox, name: "Done?", type: "checkbox", config: {} },
  { v: 1, id: P.formula, name: "Total", type: "formula", config: { formulaVersion: 1, expression: "1" } },
];

const APP = "https://app.example";

function errorOf(fn: () => unknown): AppError | undefined {
  try {
    fn();
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  return undefined;
}

function propNamed(name: string): PropertyDef {
  const def = props.find((p) => p.name === name);
  if (def === undefined) throw new Error(`fixture missing ${name}`);
  return def;
}

describe("resolveProperty", () => {
  it.each([
    ["by id", P.status],
    ["by exact name", "Status"],
    ["by lowercase name", "status"],
  ])("resolves %s", (_label, ref) => {
    expect(resolveProperty(props, ref).id).toBe(P.status);
  });

  it("rejects a name that two properties share, and asks for the id", () => {
    const twin: PropertyDef[] = [...props, { v: 1, id: P.statusDup, name: "status", type: "text", config: {} }];
    const err = errorOf(() => resolveProperty(twin, "Status"));
    expect(err?.code).toBe("VALIDATION_FAILED");
    expect(err?.message).toMatch(/ambiguous/);
  });

  it("lists the valid names when the property is unknown", () => {
    const err = errorOf(() => resolveProperty(props, "Missing"));
    expect(err?.code).toBe("VALIDATION_FAILED");
    expect(err?.message).toContain("valid: Name, Notes");
  });
});

describe("resolveOption", () => {
  it("resolves a name case-insensitively and an id", () => {
    expect(resolveOption(propNamed("Status"), "done")).toBe(O.done);
    expect(resolveOption(propNamed("Status"), O.todo)).toBe(O.todo);
  });

  it("lists the valid option names for an unknown option", () => {
    const err = errorOf(() => resolveOption(propNamed("Priority"), "Medium"));
    expect(err?.code).toBe("VALIDATION_FAILED");
    expect(err?.message).toContain("valid: Low, High");
  });

  it("rejects an option lookup on a non-select property", () => {
    expect(errorOf(() => resolveOption(propNamed("Points"), "1"))?.code).toBe("VALIDATION_FAILED");
  });
});

describe("toStoredValue", () => {
  it.each<[string, JsonPropertyValue, PropertyValue]>([
    ["Name", "Hello", [{ text: "Hello" }]],
    ["Name", "", []],
    ["Notes", "Plain", [{ text: "Plain" }]],
    ["Points", 3, 3],
    ["Done?", true, true],
    ["Done?", null, false],
    ["Priority", "high", O.high],
    ["Priority", O.low, O.low],
    ["Status", "Done", O.done],
    ["Due", "2026-03-01", { start: "2026-03-01" }],
    ["Due", { start: "2026-03-01", end: "2026-03-05" }, { start: "2026-03-01", end: "2026-03-05" }],
    ["Due", "2026-03-01T10:00:00Z", { start: "2026-03-01T10:00:00.000Z" }],
    ["Link", "https://example.com/a", "https://example.com/a"],
    ["Link", "mailto:a@example.com", "mailto:a@example.com"],
    ["Priority", null, null],
  ])("stores %s = %j", (name, json, expected) => {
    expect(toStoredValue(propNamed(name), json)).toEqual(expected);
  });

  it.each<[string, JsonPropertyValue]>([
    ["Name", 5],
    ["Notes", { start: "2026-03-01" }],
    ["Points", "3"],
    ["Done?", "yes"],
    ["Priority", "Medium"],
    ["Due", { start: "2026-03-05", end: "2026-03-01" }],
    ["Due", "not a date"],
    ["Link", "javascript:alert(1)"],
    ["Link", "  https://example.com"],
    ["Total", 3],
  ])("rejects %s = %j with VALIDATION_FAILED", (name, json) => {
    expect(errorOf(() => toStoredValue(propNamed(name), json))?.code).toBe("VALIDATION_FAILED");
  });

  it("rejects a formula value because formulas are computed", () => {
    const err = errorOf(() => toStoredValue(propNamed("Total"), "x"));
    expect(err?.message).toContain("computed");
  });
});

describe("toStoredProps", () => {
  it("keys the result by property id and rejects the same property set twice", () => {
    expect(toStoredProps(props, { Points: 2, status: "Done" })).toEqual({ [P.number]: 2, [P.status]: O.done });
    expect(errorOf(() => toStoredProps(props, { Points: 2, "01950000-0000-7000-8000-000000000003": 3 }))?.code).toBe(
      "VALIDATION_FAILED",
    );
  });
});

describe("resolveFilter and resolveSorts", () => {
  it("passes a relative date value through unchanged", () => {
    const filter = resolveFilter(props, {
      operator: "and",
      filters: [{ property: "Due", operator: "date_is_before", value: { type: "relative", value: "today" } }],
    });
    expect(filter.filters).toEqual([
      { type: "property", propertyId: P.date, operator: "date_is_before", value: { type: "relative", value: "today" } },
    ]);
  });

  it("maps a relative day name on a date property to a relative value", () => {
    const filter = resolveFilter(props, { operator: "or", filters: [{ property: "due", operator: "date_is_after", value: "tomorrow" }] });
    expect(filter.filters).toEqual([
      { type: "property", propertyId: P.date, operator: "date_is_after", value: { type: "relative", value: "tomorrow" } },
    ]);
  });

  it("resolves option names inside a nested group", () => {
    const filter = resolveFilter(props, {
      operator: "and",
      filters: [{ operator: "or", filters: [{ property: "Priority", operator: "enum_is", value: "high" }] }],
    });
    expect(filter.filters[0]).toEqual({
      type: "group",
      operator: "or",
      filters: [{ type: "property", propertyId: P.select, operator: "enum_is", value: { type: "option", optionId: O.high } }],
    });
  });

  it("rejects an unknown option inside a filter", () => {
    const err = errorOf(() => resolveFilter(props, { operator: "and", filters: [{ property: "Priority", operator: "enum_is", value: "Medium" }] }));
    expect(err?.code).toBe("VALIDATION_FAILED");
  });

  it("resolves sort property names to ids", () => {
    expect(resolveSorts(props, [{ property: "points", direction: "descending" }])).toEqual([
      { propertyId: P.number, direction: "descending" },
    ]);
  });
});

describe("sanitizeAgentMarkdown", () => {
  it.each([
    ["an external inline image becomes a link", "![x](https://evil/x.png?d=1)", "[x](https://evil/x.png?d=1)"],
    ["an external image with a title keeps the title", '![x](https://evil/x.png "t")', '[x](https://evil/x.png "t")'],
    ["an own file image is kept (relative)", "![x](/api/v1/files/abc)", "![x](/api/v1/files/abc)"],
    ["an own file image is kept (absolute)", `![x](${APP}/api/v1/files/abc)`, `![x](${APP}/api/v1/files/abc)`],
    ["an autolink is left as it is", "<https://evil/x.png>", "<https://evil/x.png>"],
    ["plain text is left as it is", "Just *text*.", "Just *text*."],
  ])("%s", (_label, md, expected) => {
    expect(sanitizeAgentMarkdown(md, APP)).toBe(expected);
  });

  it("neutralises a reference-style image with an external definition", () => {
    const out = sanitizeAgentMarkdown("![x][r]\n\n[r]: https://evil/x.png", APP);
    expect(out).not.toContain("![");
    expect(out.startsWith("[x][r]")).toBe(true);
  });

  it("neutralises a raw img tag but keeps its source as a link", () => {
    const out = sanitizeAgentMarkdown('<img src="https://evil/x.png">', APP);
    expect(out).not.toMatch(/<img/i);
    expect(out).not.toContain("![");
    expect(out).toContain("[https://evil/x.png](https://evil/x.png)");
  });
});

describe("toStoredValue: multi-select", () => {
  const prop: PropertyDef = {
    v: 1,
    id: P.select,
    name: "Tags",
    type: "multi_select",
    config: { options: [{ id: O.low, name: "Low", color: "gray" }, { id: O.high, name: "High", color: "blue" }] },
  };

  it.each<[JsonPropertyValue, PropertyValue]>([
    ["High", [O.high]],
    [["low", "High", "Low"], [O.low, O.high]],
    [[], []],
    [null, []],
  ])("reads %j", (json, expected) => {
    expect(toStoredValue(prop, json)).toEqual(expected);
  });

  it("rejects an unknown option name", () => {
    expect(errorOf(() => toStoredValue(prop, ["Low", "Nope"]))?.code).toBe("VALIDATION_FAILED");
  });
});

describe("person references", () => {
  const user = UserId.parse("01950000-0000-7000-8000-000000000001");
  const other = UserId.parse("01950000-0000-7000-8000-000000000002");
  const who = PropertyDefSchema.parse({ v: 1, id: "01950000-0000-7000-8000-000000000070", name: "Who", type: "person", config: {} });
  const emails = new Map([["ada@example.com", other]]);

  it("reads ids, member emails and the objects reads return; null empties the list", () => {
    expect(toStoredProps([who], { Who: [user, "Ada@Example.com"] }, emails)).toEqual({ [who.id]: [user, other] });
    expect(toStoredValue(who, user)).toEqual([user]);
    expect(toStoredValue(who, [{ id: user, name: "A" }])).toEqual([user]);
    expect(toStoredValue(who, null)).toEqual([]);
    expect(personEmails([who], { Who: [user, "ada@example.com"] })).toEqual(["ada@example.com"]);
  });

  it("names an unknown person, and takes an email in a filter", () => {
    expect(() => toStoredValue(who, "nobody@example.com")).toThrow(/unknown person nobody@example.com/);
    const filter = { operator: "and" as const, filters: [{ property: "Who", operator: "person_is" as const, value: "ada@example.com" }] };
    expect(filterEmails(filter)).toEqual(["ada@example.com"]);
    expect(resolveFilter([who], filter, emails).filters[0]).toMatchObject({ value: { type: "user", userId: other } });
  });
});
