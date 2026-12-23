import { type FilterGroupParsed, type FilterRule, OptionId, PropertyId, RowId, UserId, type ViewConfigParsed, parsePropertyDef } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import type { QueryContext } from "../dates/index.ts";
import { defaultsFromFilter, liveViewConfig, matchesFilter, quickFiltersToGroup } from "./filter.ts";
import { sortRowsWith } from "./sort.ts";
import { schemaOf } from "./types.ts";

const uuid = (n: number): string => `30000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const SELECT = PropertyId.parse(uuid(1));
const CHECK = PropertyId.parse(uuid(2));
const STATUS = PropertyId.parse(uuid(3));
const NOTE = PropertyId.parse(uuid(4));
const A = OptionId.parse(uuid(11));
const B = OptionId.parse(uuid(12));
const options = [
  { id: A, name: "A", color: "default" },
  { id: B, name: "B", color: "default" },
];

const schema = schemaOf([
  parsePropertyDef({ v: 1, id: SELECT, name: "Kind", type: "select", config: { options } }),
  parsePropertyDef({ v: 1, id: CHECK, name: "Done", type: "checkbox", config: {} }),
  parsePropertyDef({ v: 1, id: STATUS, name: "Stage", type: "select", config: { options } }),
  parsePropertyDef({ v: 1, id: NOTE, name: "Note", type: "text", config: {} }),
]);
const ctx: QueryContext = { now: new Date("2026-12-09T12:00:00Z"), zone: "UTC", weekStart: 0 };

const is = (propertyId: PropertyId, optionId: OptionId): FilterRule => ({ type: "property", propertyId, operator: "enum_is", value: { type: "option", optionId } });
const checked: FilterRule = { type: "property", propertyId: CHECK, operator: "checkbox_is", value: { type: "exact", value: true } };
const group = (operator: "and" | "or", ...filters: FilterGroupParsed["filters"]): FilterGroupParsed => ({ type: "group", operator, filters });

describe("defaultsFromFilter with nested and OR groups", () => {
  it("takes the first branch of an OR root", () => {
    expect(defaultsFromFilter(group("or", is(STATUS, A), is(STATUS, B)), schema, ctx)).toEqual({ [STATUS]: A });
  });

  it("merges an AND rule with the first branch of a nested OR", () => {
    expect(defaultsFromFilter(group("and", is(SELECT, A), group("or", checked, is(STATUS, B))), schema, ctx)).toEqual({ [SELECT]: A, [CHECK]: true });
  });

  it("gives nothing for nested empty groups", () => {
    expect(defaultsFromFilter(group("and", group("or"), group("and", group("or"))), schema, ctx)).toEqual({});
  });

  const contains: FilterRule = { type: "property", propertyId: NOTE, operator: "string_contains", value: { type: "exact", value: "foo" } };

  it("keeps a single selected quick value next to an unfillable rule", () => {
    expect(defaultsFromFilter(group("and", contains, group("and", group("or", is(SELECT, A)))), schema, ctx)).toEqual({ [SELECT]: A });
  });

  it("takes the first of several quick values next to an unfillable rule", () => {
    expect(defaultsFromFilter(group("and", contains, group("and", group("or", is(SELECT, A), is(SELECT, B)))), schema, ctx)).toEqual({ [SELECT]: A });
  });

  it("falls back to the AND-level values on a conflict", () => {
    const f = group("and", is(SELECT, A), group("or", is(STATUS, A), is(STATUS, B)), is(SELECT, B));
    expect(defaultsFromFilter(f, schema, ctx)).toEqual({ [SELECT]: A });
  });

  it("chooses the OR branch that still matches under the group value", () => {
    const f = group("or", is(SELECT, A), checked);
    expect(defaultsFromFilter(f, schema, { ...ctx, over: { [SELECT]: B } })).toEqual({ [CHECK]: true });
  });
});

describe("rules on a deleted option", () => {
  const GONE = OptionId.parse(uuid(13));
  const row = (value?: OptionId) => ({ id: RowId.parse(uuid(99)), createdTime: ctx.now.toISOString(), props: value === undefined ? {} : { [SELECT]: value } });
  const matches = (f: FilterGroupParsed, value?: OptionId) => matchesFilter(row(value), f, { schema, ctx });

  it("matches every row for both is and is not", () => {
    for (const operator of ["enum_is", "enum_is_not"] as const) {
      const f = group("and", { ...is(SELECT, GONE), operator });
      expect([matches(f, A), matches(f)]).toEqual([true, true]);
    }
  });

  it("matches every row for status_is and status_is_not on a deleted status option", () => {
    const withStatus = schemaOf([
      parsePropertyDef({ v: 1, id: STATUS, name: "Stage", type: "status", config: { options, groups: [{ id: "to_do", name: "To-do", optionIds: [A, B] }] } }),
    ]);
    for (const operator of ["status_is", "status_is_not"] as const) {
      const f = group("and", { type: "property", propertyId: STATUS, operator, value: { type: "option", optionId: GONE } });
      const hit = matchesFilter({ ...row(), props: { [STATUS]: A } }, f, { schema: withStatus, ctx });
      expect(hit).toBe(true);
    }
  });

  it("keeps the live choices of a quick filter, and matches all when none is left", () => {
    const quick = (...values: string[]) =>
      quickFiltersToGroup([{ id: "q", propertyId: SELECT, operator: "enum_is" }] as never, { q: values });
    expect([matches(quick(GONE, A), A), matches(quick(GONE, A), B)]).toEqual([true, false]);
    expect(matches(quick(GONE), B)).toBe(true);
  });

  it("does not put the deleted option on a new row", () => {
    expect(defaultsFromFilter(group("and", is(SELECT, GONE)), schema, ctx)).toEqual({});
  });
});

describe("rules on a deleted property", () => {
  const GONE = PropertyId.parse(uuid(77));
  const row = { id: RowId.parse(uuid(99)), createdTime: ctx.now.toISOString(), props: { [SELECT]: A } };
  const matches = (f: FilterGroupParsed) => matchesFilter(row, f, { schema, ctx });
  const gone: FilterRule = { type: "property", propertyId: GONE, operator: "number_equals", value: { type: "exact", value: 2 } };

  it("ignores the rule in an and, an or, and a nested group", () => {
    expect(matches(group("and", gone))).toBe(true);
    expect([matches(group("or", gone, is(SELECT, A))), matches(group("or", gone, is(SELECT, B)))]).toEqual([true, false]);
    expect(matches(group("or", group("and", gone), is(SELECT, B)))).toBe(false);
  });

  it("drops the rule and its sort from the live config, and gives no new-row value", () => {
    const config = { filter: group("and", gone), sorts: [{ propertyId: GONE, direction: "ascending" }] } as never as ViewConfigParsed;
    expect(liveViewConfig(config, schema)).toMatchObject({ filter: undefined, sorts: [] });
    expect(defaultsFromFilter(group("and", { ...is(GONE, A) }), schema, ctx)).toEqual({});
  });

  const wrapper = { ...group("and", gone), wrapsRoot: true as const };
  it.each<[string, FilterGroupParsed, FilterGroupParsed | undefined]>([
    ["keeps live siblings in nested groups", group("and", group("or", gone, checked), group("and", group("or", gone), is(SELECT, A))), group("and", group("or", checked), group("and", is(SELECT, A)))],
    ["drops a nested group of deleted rules only", group("and", checked, group("or", gone, gone)), group("and", checked)],
    ["drops the filter when nothing live is left", group("or", group("and", gone)), undefined],
    ["keeps an empty group", group("and", group("or")), group("and", group("or"))],
    ["passes a wrapped unreadable root through", wrapper, wrapper],
  ])("live config %s", (_name, filter, expected) => {
    expect(liveViewConfig({ filter, sorts: [] } as never as ViewConfigParsed, schema).filter).toEqual(expected);
  });

  it("ignores a quick filter on the property", () => {
    expect(matches(quickFiltersToGroup([{ id: "q", propertyId: GONE, operator: "enum_is" }] as never, { q: [B] }))).toBe(true);
  });

  it("ignores a sort on the property", () => {
    const rows = [B, A].map((option, i) => ({ ...row, id: RowId.parse(uuid(90 + i)), props: { [SELECT]: option } }));
    const sorts = [GONE, SELECT].map((propertyId) => ({ propertyId, direction: "ascending" as const }));
    expect(sortRowsWith(rows, sorts, { schema }).map((r) => r.props[SELECT])).toEqual([A, B]);
    expect(sortRowsWith(rows, sorts.slice(0, 1), { schema }).map((r) => r.props[SELECT])).toEqual([B, A]);
  });
});

describe("person rules on a person property mean contains / does not contain", () => {
  const WHO = PropertyId.parse(uuid(5));
  const [me, other, third] = [UserId.parse(uuid(21)), UserId.parse(uuid(22)), UserId.parse(uuid(23))];
  const people = schemaOf([parsePropertyDef({ v: 1, id: WHO, name: "Who", type: "person", config: {} })]);
  const row = (v: unknown) => ({ id: RowId.parse(uuid(30)), createdTime: "2026-12-01T00:00:00.000Z", props: { [WHO]: v } });
  const rule = (operator: "person_is" | "person_is_not", value: FilterRule["value"]): FilterRule => ({ type: "property", propertyId: WHO, operator, value });
  const user = { type: "user" as const, userId: other };

  it.each<{ name: string; v: unknown; r: FilterRule; viewer?: boolean; expected: boolean }>([
    { name: "contains a member of the list", v: [me, other], r: rule("person_is", user), viewer: true, expected: true },
    { name: "does not contain", v: [me], r: rule("person_is", user), viewer: true, expected: false },
    { name: "negated on a listed person", v: [other], r: rule("person_is_not", user), viewer: true, expected: false },
    { name: "negated on an absent person", v: [me], r: rule("person_is_not", user), viewer: true, expected: true },
    { name: "empty list", v: [], r: rule("person_is", user), viewer: true, expected: false },
    { name: "no value stored", v: undefined, r: rule("person_is_not", user), viewer: true, expected: true },
    { name: "me", v: [me], r: rule("person_is", { type: "me" }), viewer: true, expected: true },
    { name: "me is somebody else", v: [third], r: rule("person_is", { type: "me" }), viewer: true, expected: false },
    { name: "me without a viewer", v: [me], r: rule("person_is", { type: "me" }), viewer: false, expected: false },
  ])("$name", ({ v, r, viewer, expected }) => {
    expect(matchesFilter(row(v), group("and", r), { schema: people, ctx: viewer ? { ...ctx, me } : ctx })).toBe(expected);
  });
});
