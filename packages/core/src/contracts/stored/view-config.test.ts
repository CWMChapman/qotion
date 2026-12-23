import { describe, expect, it } from "vitest";
import { ZodError, z } from "zod";
import viewConfigV1List from "../__fixtures__/view-config/v1-list.json" with { type: "json" };
import { FilterGroup, FilterRule, ViewConfig, parseViewConfig, serializeViewConfig } from "../index.ts";

const VIEW_ID = "00000000-0000-4000-8000-000000000103";
const PROP = "6ac6042b-9d15-89b1-934c-612d0923dc5b";
const QF_ID = "d4bdd4bb-26fd-49e2-845a-cffb45be9b60";

const rule = (operator = "is_not_empty", value?: unknown) => ({
  type: "property",
  propertyId: PROP,
  operator,
  ...(value === undefined ? {} : { value }),
});
const group = (filters: unknown[], operator = "and") => ({ type: "group", operator, filters });
const view = (extra: Record<string, unknown> = {}) => ({
  v: 1,
  id: VIEW_ID,
  name: "Workflow",
  type: "board",
  visible: [PROP],
  widths: { [PROP]: 200 },
  sorts: [],
  quickFilters: [],
  ...extra,
});

/** A chain of `levels` nested groups with one rule in the innermost. */
function nested(levels: number): unknown {
  let node: unknown = rule();
  for (let i = 0; i < levels; i++) node = group([node]);
  return node;
}

const unsupportedRule = rule("string_matches_regex", { type: "exact", value: "^v0" });
const unsupportedValueType = rule("date_is", { type: "fiscal_quarter", value: "Q4" });
const unsupportedGroup = group([rule()], "xor");
const OPTION = "7d939f6b-be67-8f51-9fe9-059575fc53fb";

describe("filter caps", () => {
  it.each([
    ["depth 4", nested(4), true],
    ["depth 5", nested(5), false],
    ["50 rules", group(Array.from({ length: 50 }, () => rule())), true],
    ["51 rules", group(Array.from({ length: 51 }, () => rule())), false],
    ["50 rules incl. unsupported", group([...Array.from({ length: 49 }, () => rule()), unsupportedRule]), true],
    ["51 rules incl. unsupported", group([...Array.from({ length: 50 }, () => rule()), unsupportedRule]), false],
  ])("%s: tolerant accepted = %s", (_name, filter, ok) => {
    const parse = () => parseViewConfig(view({ filter }));
    if (ok) expect(parse).not.toThrow();
    else expect(parse).toThrow(ZodError);
  });

  it.each([
    ["depth 4", nested(4), true],
    ["depth 5", nested(5), false],
    ["50 rules", group(Array.from({ length: 50 }, () => rule())), true],
    ["51 rules", group(Array.from({ length: 51 }, () => rule())), false],
  ])("%s: strict FilterGroup accepted = %s", (_name, filter, ok) => {
    expect(FilterGroup.safeParse(filter).success).toBe(ok);
    expect(ViewConfig.safeParse(view({ filter })).success).toBe(ok);
  });
});

describe("parseViewConfig tolerant members", () => {
  it.each([
    ["unknown view type", view({ type: "timeline" }), { type: "unknown" }],
    ["unknown sort direction", view({ sorts: [{ propertyId: PROP, direction: "newest_first" }] }), { sorts: [{ propertyId: PROP, direction: "ascending" }] }],
    ["unknown group.sort", view({ group: { propertyId: PROP, hideEmpty: false, sort: "by_count" } }), { group: { propertyId: PROP, hideEmpty: false, sort: "manual" } }],
    ["unknown cardLayout", view({ cardLayout: "gallery" }), { cardLayout: "default" }],
    ["missing lists default to empty", { v: 1, id: VIEW_ID, name: "Bare", type: "table" }, { visible: [], widths: {}, sorts: [], quickFilters: [] }],
  ])("%s", (_name, raw, expected) => {
    expect(parseViewConfig(raw)).toMatchObject(expected);
  });

  it("accepts a range value with date_is_within", () => {
    const within = rule("date_is_within", { type: "range", value: "this_week" });
    expect(FilterRule.safeParse(within).success).toBe(true);
    expect(parseViewConfig(view({ filter: group([within]) })).filter?.filters).toEqual([within]);
  });

  it("rejects a range value with any other operator", () => {
    const bad = rule("date_is", { type: "range", value: "this_week" });
    expect(FilterRule.safeParse(bad).success).toBe(false);
    expect(parseViewConfig(view({ filter: group([bad]) })).filter?.filters).toEqual([{ type: "unsupported", raw: bad }]);
  });

  it.each([
    ["unknown operator", unsupportedRule],
    ["unknown value type", unsupportedValueType],
    ["unknown group operator", unsupportedGroup],
  ])("%s → unsupported node with raw equal to input", (_name, node) => {
    const parsed = parseViewConfig(view({ filter: group([rule(), node]) }));
    expect(parsed.filter?.filters[1]).toEqual({ type: "unsupported", raw: node });
  });

  it("unknown quick-filter operator → unsupported entry", () => {
    const qf = { id: QF_ID, propertyId: PROP, operator: "date_is_within" };
    expect(parseViewConfig(view({ quickFilters: [qf] })).quickFilters).toEqual([{ type: "unsupported", raw: qf }]);
  });

  it.each([
    ["a future group operator", unsupportedGroup],
    ["a bare rule", rule()],
    ["a non-object", 42],
  ])("%s as root is held in an `and` wrapper and written back unchanged", (_name, root) => {
    const raw = view({ filter: root });
    const parsed = parseViewConfig(raw);
    expect(parsed.filter?.wrapsRoot).toBe(true);
    expect(parsed.filter?.filters).toEqual([{ type: "unsupported", raw: root }]);
    expect(serializeViewConfig(parsed)).toEqual(raw);
    expect(parseViewConfig(serializeViewConfig(parsed))).toEqual(parsed);
  });

  it("does not fail on non-structural members: bad entries are hidden and written back unchanged", () => {
    const raw = view({
      widths: { [PROP]: 20 },
      visible: [PROP, "NOT-A-UUID", PROP.toUpperCase()],
      sorts: [{ propertyId: "x", direction: "ascending" }, { propertyId: PROP, direction: "ascending" }],
      group: { propertyId: "x", hideEmpty: false, sort: "manual" },
      calendarBy: 7,
      quickFilters: Array.from({ length: 25 }, () => "x"),
    });
    const parsed = parseViewConfig(raw);
    expect(parsed).toMatchObject({ widths: {}, visible: [PROP], sorts: [{ propertyId: PROP }] });
    expect(parsed.group).toBeUndefined();
    expect(parsed.calendarBy).toBeUndefined();
    expect(serializeViewConfig(parsed)).toEqual(raw);
  });

  it("an edit keeps what the reader hid and every untouched member as stored", () => {
    const hidden = { propertyId: "x", direction: "ascending" };
    const raw = view({ sorts: [hidden, { propertyId: PROP, direction: "newest_first" }], type: "timeline", widths: { [PROP]: 20 } });
    const parsed = parseViewConfig(raw);
    const out = serializeViewConfig({ ...parsed, name: "Renamed", sorts: [] });
    expect(out).toEqual({ ...raw, name: "Renamed", sorts: [hidden] });
  });

  it("an edit replaces the member the user changed", () => {
    const raw = view({ type: "timeline", group: { propertyId: PROP, hideEmpty: false, sort: "by_count" } });
    const parsed = parseViewConfig(raw);
    const out = serializeViewConfig({ ...parsed, type: "table", group: { ...parsed.group!, hideEmpty: true } });
    expect(out).toMatchObject({ type: "table", group: { hideEmpty: true, sort: "by_count" } });
  });

  it("a very deep filter fails with a ZodError whose message can be read", () => {
    const deep = nested(5_000);
    expect(FilterGroup.safeParse(deep).success).toBe(false);
    expect(ViewConfig.safeParse(view({ filter: deep })).success).toBe(false);
    let caught: unknown;
    try {
      parseViewConfig(view({ filter: deep }));
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ZodError);
    expect(() => String((caught as ZodError).message)).not.toThrow();
  });

  it.each([
    ["missing id", { v: 1, name: "x", type: "table" }],
    ["bad v", { v: 2, id: VIEW_ID, name: "x", type: "table" }],
    ["empty name", { v: 1, id: VIEW_ID, name: "", type: "table" }],
    ["not an object", "garbage"],
  ])("%s → throws ZodError", (_name, raw) => {
    expect(() => parseViewConfig(raw)).toThrow(ZodError);
  });
});

describe("serializeViewConfig", () => {
  it("writes back each unsupported node's raw and keeps unknown top-level keys", () => {
    const qf = { id: QF_ID, propertyId: PROP, operator: "date_is_within" };
    const filter = group([rule(), unsupportedRule, group([unsupportedValueType, unsupportedGroup], "or")]);
    const raw = view({ filter, quickFilters: [qf], pinned: true });
    const out = serializeViewConfig(parseViewConfig(raw));
    expect(out).toEqual(raw);
    expect(out).toMatchObject({ pinned: true });
  });
});

describe("filter rule value vs operator (strict and tolerant)", () => {
  const exact = (value: string | number | boolean) => ({ type: "exact", value });
  it.each([
    ["is_not_empty", undefined, true],
    ["is_empty", exact("x"), false],
    ["string_contains", exact("x"), true],
    ["string_contains", { type: "option", optionId: OPTION }, false],
    ["number_greater_than", exact(3), true],
    ["number_greater_than", exact("3"), false],
    ["date_is", { type: "relative", value: "today" }, true],
    ["date_is", exact("2026-12-01"), true],
    ["date_is_within", undefined, false],
    ["date_is_within", { type: "range", value: "this_week" }, true],
    ["date_is_within", { type: "relative", value: "today" }, false],
    ["enum_is", { type: "option", optionId: OPTION }, true],
    ["status_is_group", { type: "status_group", groupId: "to_do" }, true],
    ["status_is_group", { type: "option", optionId: OPTION }, false],
    ["checkbox_is", exact(true), true],
    ["checkbox_is", exact("true"), false],
    ["string_is", undefined, false],
  ])("%s with %j → accepted %s", (operator, value, ok) => {
    const r = rule(operator, value);
    expect(FilterRule.safeParse(r).success).toBe(ok);
    const parsed = parseViewConfig(view({ filter: group([r]) })).filter?.filters[0];
    expect(parsed).toEqual(ok ? r : { type: "unsupported", raw: r });
  });
});

describe("board card members and list views", () => {
  it.each([
    ["unknown cardPreview type", { cardPreview: { type: "hologram" } }, { cardPreview: { type: "none" } }],
    ["unknown cardSize", { cardSize: "huge" }, { cardSize: "medium" }],
    ["non-boolean colorColumns", { colorColumns: "rainbow" }, { colorColumns: false }],
    ["list view type", { type: "list" }, { type: "list" }],
  ])("%s reads with its fallback and is saved as stored after an unrelated edit", (_name, extra, read) => {
    const parsed = parseViewConfig(view(extra));
    expect(parsed).toMatchObject(read);
    expect(serializeViewConfig({ ...parsed, name: "Renamed" })).toEqual(view({ ...extra, name: "Renamed" }));
  });

  it("an edit keeps the other stored card members, unknown keys inside cardPreview included", () => {
    const stored = view({ cardPreview: { type: "page_content", zoom: 2 }, cardSize: "huge", colorColumns: true });
    const out = serializeViewConfig({ ...parseViewConfig(stored), colorColumns: false });
    expect(out).toEqual({ ...stored, colorColumns: false });
  });

  it("absent card members stay absent", () => {
    const parsed = parseViewConfig(view());
    expect(["cardPreview", "cardSize", "colorColumns"].filter((key) => key in parsed)).toEqual([]);
  });

  // The previous release's reader: this enum, with "unknown" as the fallback.
  it.each(viewConfigV1List)("list reads as unknown through the previous release's view type reader", (doc) => {
    const old = z.enum(["table", "board", "calendar"]);
    const read = (type: unknown) => (old.safeParse(type).success ? type : "unknown");
    expect(read(doc.type)).toBe("unknown");
    expect(serializeViewConfig(parseViewConfig(doc))).toEqual(doc);
  });
});
