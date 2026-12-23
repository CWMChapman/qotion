import {
  type FilterGroupParsed,
  type FilterRule,
  OptionId,
  type PropertyDefParsed,
  PropertyId,
  RowId,
  type UnknownPropertyDef,
  type UnsupportedNode,
  UserId,
  Uuid,
  ViewConfig,
  type ViewConfigParsed,
  parsePropertyDef,
  parseViewConfig,
  serializeViewConfig,
} from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import propFixtures from "../../contracts/__fixtures__/property-def/v1.json" with { type: "json" };
import emptyRuleViews from "../../contracts/__fixtures__/view-config/v1-number-rule-no-value.json" with { type: "json" };
import type { QueryContext } from "../dates/index.ts";
import { richTextFromPlain } from "../properties/index.ts";
import {
  type QueryRow,
  defaultsFromFilter,
  describeFilter,
  getValue,
  groupRows,
  matchesFilter,
  quickFiltersToGroup,
  runQuery,
  schemaOf,
  sortRows,
} from "./index.ts";

const defs = propFixtures.map((raw) => parsePropertyDef(raw));
const schema = schemaOf(defs);

function propByName(name: string): PropertyDefParsed {
  const found = defs.find((d) => d.name === name);
  if (!found) throw new Error(`Missing fixture property ${name}`);
  return found;
}

function optId(propName: string, optionName: string): OptionId {
  const def = propByName(propName);
  if (def.type !== "select" && def.type !== "status") {
    throw new Error(`${propName} has no options`);
  }
  const opt = def.config.options.find((o) => o.name === optionName);
  if (!opt) throw new Error(`Missing option ${optionName} on ${propName}`);
  return opt.id;
}

const POST_ID = propByName("Event").id;
const VENUE_ID = propByName("Venue").id;
const BRIEF_ID = propByName("Summary").id;
const CATEGORY_ID = propByName("Category").id;
const ATTENDEES_ID = propByName("Attendees").id;
const TURNOUT_ID = propByName("Turnout %").id;
const VOLUNTEER_ID = propByName("Needs Volunteer").id;
const EVENT_DATE_ID = propByName("Event Date").id;
const STATUS_ID = propByName("Status").id;
const INVITES_ID = propByName("Invites").id;

const OPT_STATUS_PROPOSED = optId("Status", "Proposed");
const OPT_STATUS_ON_HOLD = optId("Status", "On Hold");
const OPT_STATUS_SHORTLISTED = optId("Status", "Shortlisted");
const OPT_STATUS_DRAFTING = optId("Status", "Drafting");
const OPT_STATUS_CHECKING = optId("Status", "Checking");
const OPT_STATUS_BOOKED = optId("Status", "Booked");
const OPT_STATUS_DONE = optId("Status", "Done");

const OPT_VOL_NONE = optId("Needs Volunteer", "None");
const OPT_VOL_GREETER = optId("Needs Volunteer", "Greeter");
const OPT_VOL_COOK = optId("Needs Volunteer", "Cook");
const OPT_VOL_BOTH = optId("Needs Volunteer", "Greeter + Cook");

const OPT_VENUE_HALL = optId("Venue", "Maple Hall");
const OPT_VENUE_RIVER = optId("Venue", "River Room");
const OPT_VENUE_DOCK = optId("Venue", "Dockside");

const OPT_CAT_WORKSHOP = optId("Category", "Workshop");
const OPT_CAT_TALK = optId("Category", "Talk");
const OPT_CAT_MARKET = optId("Category", "Market");

let rowSeq = 0;
function makeRow(props: Record<PropertyId, unknown>): QueryRow {
  rowSeq++;
  return {
    id: RowId.parse(`20000000-0000-4000-8000-${String(rowSeq).padStart(12, "0")}`),
    createdTime: `2026-01-01T00:00:${String(rowSeq).padStart(2, "0")}Z`,
    props,
  };
}

// Wed 9 Dec 2026, 15:30 UTC
const CTX: QueryContext = {
  now: new Date("2026-12-09T15:30:00Z"),
  zone: "UTC",
  weekStart: 1,
};

const THIS_WEEK_FILTER: FilterGroupParsed = {
  type: "group",
  operator: "and",
  filters: [
    { type: "property", propertyId: EVENT_DATE_ID, operator: "date_is_on_or_after", value: { type: "relative", value: "today" } },
    { type: "property", propertyId: EVENT_DATE_ID, operator: "date_is_on_or_before", value: { type: "relative", value: "one_week_from_now" } },
  ],
};

const VOLUNTEER_FILTER: FilterGroupParsed = {
  type: "group",
  operator: "and",
  filters: [
    {
      type: "group",
      operator: "or",
      filters: [
        { type: "property", propertyId: VOLUNTEER_ID, operator: "enum_is", value: { type: "option", optionId: OPT_VOL_GREETER } },
        { type: "property", propertyId: VOLUNTEER_ID, operator: "enum_is", value: { type: "option", optionId: OPT_VOL_COOK } },
        { type: "property", propertyId: VOLUNTEER_ID, operator: "enum_is", value: { type: "option", optionId: OPT_VOL_BOTH } },
      ],
    },
    { type: "property", propertyId: STATUS_ID, operator: "status_is_not", value: { type: "option", optionId: OPT_STATUS_DONE } },
  ],
};

const SUGGESTIONS_FILTER: FilterGroupParsed = {
  type: "group",
  operator: "or",
  filters: [
    { type: "property", propertyId: STATUS_ID, operator: "status_is", value: { type: "option", optionId: OPT_STATUS_PROPOSED } },
    { type: "property", propertyId: STATUS_ID, operator: "status_is", value: { type: "option", optionId: OPT_STATUS_ON_HOLD } },
  ],
};

describe("query: Next 7 Days view filter (today .. one week from now)", () => {
  const cases: Array<{ date: string | null; expected: boolean }> = [
    { date: "2026-12-08", expected: false },
    { date: "2026-12-09", expected: true },
    { date: "2026-12-12", expected: true },
    { date: "2026-12-16", expected: true },
    { date: "2026-12-17", expected: false },
    { date: null, expected: false },
  ];

  it.each(cases)("date=$date -> $expected", ({ date, expected }) => {
    const r = makeRow({ [EVENT_DATE_ID]: date ? { start: date } : null });
    expect(matchesFilter(r, THIS_WEEK_FILTER, { schema, ctx: CTX })).toBe(expected);
  });

  it("is inclusive at both ends even late in the day", () => {
    const late: QueryContext = { now: new Date("2026-12-09T23:59:00Z"), zone: "UTC", weekStart: 1 };
    expect(matchesFilter(makeRow({ [EVENT_DATE_ID]: { start: "2026-12-09" } }), THIS_WEEK_FILTER, { schema, ctx: late })).toBe(true);
    expect(matchesFilter(makeRow({ [EVENT_DATE_ID]: { start: "2026-12-16" } }), THIS_WEEK_FILTER, { schema, ctx: late })).toBe(true);
  });

  it("matches a non-canonical stored instant (no fraction) on date_is", () => {
    const dateIs: FilterGroupParsed = {
      type: "group",
      operator: "and",
      filters: [{ type: "property", propertyId: EVENT_DATE_ID, operator: "date_is", value: { type: "exact", value: "2026-12-09" } }],
    };
    const row = makeRow({ [EVENT_DATE_ID]: { start: "2026-12-09T20:00:00Z" } });
    expect(matchesFilter(row, dateIs, { schema, ctx: CTX })).toBe(true);
  });

  it("supports date_is_within via relativeRange", () => {
    const withinWeek: FilterGroupParsed = {
      type: "group",
      operator: "and",
      filters: [{ type: "property", propertyId: EVENT_DATE_ID, operator: "date_is_within", value: { type: "range", value: "this_week" } }],
    };
    // Week starting Monday 2026-12-07 .. Sunday 2026-12-13
    expect(matchesFilter(makeRow({ [EVENT_DATE_ID]: { start: "2026-12-06" } }), withinWeek, { schema, ctx: CTX })).toBe(false);
    expect(matchesFilter(makeRow({ [EVENT_DATE_ID]: { start: "2026-12-07" } }), withinWeek, { schema, ctx: CTX })).toBe(true);
    expect(matchesFilter(makeRow({ [EVENT_DATE_ID]: { start: "2026-12-13" } }), withinWeek, { schema, ctx: CTX })).toBe(true);
    expect(matchesFilter(makeRow({ [EVENT_DATE_ID]: { start: "2026-12-14" } }), withinWeek, { schema, ctx: CTX })).toBe(false);
  });
});

describe("query: status, select, quick filters, and tolerant nodes", () => {
  const volunteerCases: Array<{ fl: OptionId | null; status: OptionId; expected: boolean }> = [
    { fl: OPT_VOL_GREETER, status: OPT_STATUS_SHORTLISTED, expected: true },
    { fl: OPT_VOL_BOTH, status: OPT_STATUS_CHECKING, expected: true },
    { fl: OPT_VOL_COOK, status: OPT_STATUS_DONE, expected: false },
    { fl: OPT_VOL_NONE, status: OPT_STATUS_SHORTLISTED, expected: false },
    { fl: null, status: OPT_STATUS_SHORTLISTED, expected: false },
  ];

  it.each(volunteerCases)("Volunteer Queue fl=$fl status=$status -> $expected", ({ fl, status, expected }) => {
    expect(matchesFilter(makeRow({ [VOLUNTEER_ID]: fl, [STATUS_ID]: status }), VOLUNTEER_FILTER, { schema, ctx: CTX })).toBe(expected);
  });

  it("Suggestion Box: status is Proposed OR On Hold", () => {
    expect(matchesFilter(makeRow({ [STATUS_ID]: OPT_STATUS_PROPOSED }), SUGGESTIONS_FILTER, { schema, ctx: CTX })).toBe(true);
    expect(matchesFilter(makeRow({ [STATUS_ID]: OPT_STATUS_ON_HOLD }), SUGGESTIONS_FILTER, { schema, ctx: CTX })).toBe(true);
    expect(matchesFilter(makeRow({ [STATUS_ID]: OPT_STATUS_SHORTLISTED }), SUGGESTIONS_FILTER, { schema, ctx: CTX })).toBe(false);
  });

  it("status group quick filter matches any option in the group", () => {
    const qfId = Uuid.parse("be23cdb3-6f82-43ea-9862-9e633eec2660");
    const g = quickFiltersToGroup(
      [{ id: qfId, propertyId: STATUS_ID, operator: "status_is_group" }],
      { [qfId]: ["in_progress"] },
    );
    expect(matchesFilter(makeRow({ [STATUS_ID]: OPT_STATUS_DRAFTING }), g, { schema, ctx: CTX })).toBe(true);
    expect(matchesFilter(makeRow({ [STATUS_ID]: OPT_STATUS_BOOKED }), g, { schema, ctx: CTX })).toBe(true);
    expect(matchesFilter(makeRow({ [STATUS_ID]: OPT_STATUS_PROPOSED }), g, { schema, ctx: CTX })).toBe(false);
  });

  it("quick filter chips OR within chip, AND across chips, and skip unsupported entries", () => {
    const qfVenue = Uuid.parse("e1f94215-a058-4d4f-9e60-8453672d975d");
    const qfCategory = Uuid.parse("3ee6d130-3aed-4c66-9f8b-0ff0bd9724be");
    const unsupportedQf: UnsupportedNode = { type: "unsupported", raw: { id: "future", operator: "rollup_is" } };
    const qfs: ViewConfigParsed["quickFilters"] = [
      { id: qfVenue, propertyId: VENUE_ID, operator: "enum_is" },
      { id: qfCategory, propertyId: CATEGORY_ID, operator: "enum_is" },
      unsupportedQf,
    ];
    const none = quickFiltersToGroup(qfs, {});
    expect(matchesFilter(makeRow({ [VENUE_ID]: OPT_VENUE_RIVER }), none, { schema, ctx: CTX })).toBe(true);

    const g = quickFiltersToGroup(qfs, {
      [qfVenue]: [OPT_VENUE_HALL, OPT_VENUE_RIVER],
      [qfCategory]: [OPT_CAT_TALK],
    });
    expect(matchesFilter(makeRow({ [VENUE_ID]: OPT_VENUE_RIVER, [CATEGORY_ID]: OPT_CAT_TALK }), g, { schema, ctx: CTX })).toBe(true);
    expect(matchesFilter(makeRow({ [VENUE_ID]: OPT_VENUE_RIVER, [CATEGORY_ID]: OPT_CAT_WORKSHOP }), g, { schema, ctx: CTX })).toBe(false);
    expect(matchesFilter(makeRow({ [VENUE_ID]: OPT_VENUE_DOCK, [CATEGORY_ID]: OPT_CAT_TALK }), g, { schema, ctx: CTX })).toBe(false);
  });

  it("an empty group matches everything", () => {
    const f: FilterGroupParsed = { type: "group", operator: "or", filters: [] };
    expect(matchesFilter(makeRow({}), f, { schema, ctx: CTX })).toBe(true);
  });

  it("group containing unsupported node + failing rule under AND excludes row only by failing rule", () => {
    const unsupported: UnsupportedNode = { type: "unsupported", raw: { type: "future" } };
    const passingRule: FilterRule = { type: "property", propertyId: STATUS_ID, operator: "status_is", value: { type: "option", optionId: OPT_STATUS_PROPOSED } };
    const group: FilterGroupParsed = { type: "group", operator: "and", filters: [unsupported, passingRule] };
    expect(matchesFilter(makeRow({ [STATUS_ID]: OPT_STATUS_PROPOSED }), group, { schema, ctx: CTX })).toBe(true);
    expect(matchesFilter(makeRow({ [STATUS_ID]: OPT_STATUS_DONE }), group, { schema, ctx: CTX })).toBe(false);
  });

  it("rule on an unknown-type property matches", () => {
    const unknownId = PropertyId.parse("99999999-0000-4000-8000-000000000001");
    const unknownDef: UnknownPropertyDef = { v: 1, id: unknownId, name: "Rollup", type: "unknown", rawType: "rollup", raw: {} };
    const extSchema = schemaOf([...defs, unknownDef]);
    const rule: FilterGroupParsed = {
      type: "group",
      operator: "and",
      filters: [{ type: "property", propertyId: unknownId, operator: "string_is", value: { type: "exact", value: "nope" } }],
    };
    expect(matchesFilter(makeRow({ [unknownId]: "other" }), rule, { schema: extSchema, ctx: CTX })).toBe(true);
  });

  it("incomplete rule matches", () => {
    const incomplete: FilterGroupParsed = {
      type: "group",
      operator: "and",
      filters: [{ type: "property", propertyId: EVENT_DATE_ID, operator: "date_is" }],
    };
    expect(matchesFilter(makeRow({ [EVENT_DATE_ID]: null }), incomplete, { schema, ctx: CTX })).toBe(true);
  });
});

describe("query: sorting", () => {
  it("sorts dates ascending and descending with empty values always last", () => {
    const rC = makeRow({ [POST_ID]: richTextFromPlain("c"), [EVENT_DATE_ID]: null });
    const rB = makeRow({ [POST_ID]: richTextFromPlain("b"), [EVENT_DATE_ID]: { start: "2026-12-10" } });
    const rA = makeRow({ [POST_ID]: richTextFromPlain("a"), [EVENT_DATE_ID]: { start: "2026-12-01" } });
    const rows = [rC, rB, rA];
    expect(sortRows(rows, [{ propertyId: EVENT_DATE_ID, direction: "ascending" }], schema).map((r) => r.id)).toEqual([rA.id, rB.id, rC.id]);
    expect(sortRows(rows, [{ propertyId: EVENT_DATE_ID, direction: "descending" }], schema).map((r) => r.id)).toEqual([rB.id, rA.id, rC.id]);
  });

  it("sorts a non-canonical stored instant among dated rows", () => {
    const rLate = makeRow({ [POST_ID]: richTextFromPlain("l"), [EVENT_DATE_ID]: { start: "2026-12-09T20:00:00Z" } });
    const rEarly = makeRow({ [POST_ID]: richTextFromPlain("e"), [EVENT_DATE_ID]: { start: "2026-12-01" } });
    const rNone = makeRow({ [POST_ID]: richTextFromPlain("n"), [EVENT_DATE_ID]: null });
    expect(sortRows([rNone, rLate, rEarly], [{ propertyId: EVENT_DATE_ID, direction: "ascending" }], schema).map((r) => r.id)).toEqual([
      rEarly.id,
      rLate.id,
      rNone.id,
    ]);
  });

  it("sorts status by schema/group order, not alphabetically", () => {
    const rPub = makeRow({ [STATUS_ID]: OPT_STATUS_DONE });
    const rIdea = makeRow({ [STATUS_ID]: OPT_STATUS_PROPOSED });
    const rRev = makeRow({ [STATUS_ID]: OPT_STATUS_CHECKING });
    expect(sortRows([rPub, rIdea, rRev], [{ propertyId: STATUS_ID, direction: "ascending" }], schema).map((r) => r.id)).toEqual([
      rIdea.id,
      rRev.id,
      rPub.id,
    ]);
  });

  it("is stable on ties", () => {
    const rX = makeRow({ [VENUE_ID]: OPT_VENUE_RIVER });
    const rY = makeRow({ [VENUE_ID]: OPT_VENUE_HALL });
    const rZ = makeRow({ [VENUE_ID]: OPT_VENUE_RIVER });
    expect(sortRows([rX, rY, rZ], [{ propertyId: VENUE_ID, direction: "ascending" }], schema).map((r) => r.id)).toEqual([
      rY.id,
      rX.id,
      rZ.id,
    ]);
  });

  it("sorts titles case-insensitively with numeric awareness", () => {
    const r10 = makeRow({ [POST_ID]: richTextFromPlain("item 10") });
    const r2 = makeRow({ [POST_ID]: richTextFromPlain("Item 2") });
    const rApple = makeRow({ [POST_ID]: richTextFromPlain("apple") });
    expect(sortRows([r10, r2, rApple], [{ propertyId: POST_ID, direction: "ascending" }], schema).map((r) => r.id)).toEqual([
      rApple.id,
      r2.id,
      r10.id,
    ]);
  });

  it("runQuery sorts people by member name, not user id", () => {
    const author: PropertyDefParsed = {
      v: 1,
      id: PropertyId.parse("70000000-0000-4000-8000-000000000002"),
      name: "Author",
      type: "created_by",
      config: {},
    };
    const bob = UserId.parse("00000000-0000-4000-8000-00000000000a");
    const alice = UserId.parse("00000000-0000-4000-8000-00000000000b");
    const byBob: QueryRow = { ...makeRow({}), createdBy: bob };
    const byAlice: QueryRow = { ...makeRow({}), createdBy: alice };
    const people = new Map([
      [bob, "Bob"],
      [alice, "Alice"],
    ]);
    const out = runQuery([byBob, byAlice], schemaOf([author]), {
      sorts: [{ propertyId: author.id, direction: "ascending" }],
      ctx: { ...CTX, people },
    });
    expect(out.map((r) => r.id)).toEqual([byAlice.id, byBob.id]);
  });
});

describe("query: grouping", () => {
  it("board groups by every status option in order, including empty ones", () => {
    const groupCfg: NonNullable<ViewConfig["group"]> = { propertyId: STATUS_ID, hideEmpty: false, sort: "manual" };
    const groups = groupRows([makeRow({ [STATUS_ID]: OPT_STATUS_DONE }), makeRow({ [STATUS_ID]: OPT_STATUS_PROPOSED })], groupCfg, { schema });
    expect(groups.map((g) => g.option?.name)).toEqual(["Proposed", "On Hold", "Shortlisted", "Drafting", "Checking", "Confirmed", "Booked", "Done"]);
    expect(groups.find((g) => g.key === OPT_STATUS_PROPOSED)?.rows).toHaveLength(1);
  });

  it("puts status rows with no value in __empty, and drops __empty when it has no rows", () => {
    const groupCfg: NonNullable<ViewConfig["group"]> = { propertyId: STATUS_ID, hideEmpty: false, sort: "manual" };
    const blank = makeRow({ [STATUS_ID]: null });
    const groups = groupRows([blank, makeRow({ [STATUS_ID]: OPT_STATUS_PROPOSED })], groupCfg, { schema });
    expect(groups[0]?.key).toBe("__empty");
    expect(groups[0]?.rows.map((r) => r.id)).toEqual([blank.id]);
    const filled = groupRows([makeRow({ [STATUS_ID]: OPT_STATUS_PROPOSED })], groupCfg, { schema });
    expect(filled.map((g) => g.key)).not.toContain("__empty");
  });

  it("hides empty groups when hideEmpty=true and uses __empty for ungrouped select rows", () => {
    const groupCfg: NonNullable<ViewConfig["group"]> = { propertyId: CATEGORY_ID, hideEmpty: true, sort: "manual" };
    const groups = groupRows([makeRow({ [CATEGORY_ID]: OPT_CAT_MARKET }), makeRow({ [CATEGORY_ID]: null })], groupCfg, { schema });
    expect(groups.map((g) => g.option?.name ?? g.key)).toEqual(["__empty", "Market"]);
  });
});

describe("query: formula, pipeline, describe, defaults", () => {
  it("evaluates Turnout % via getValue", () => {
    expect(getValue(makeRow({ [INVITES_ID]: 120000, [ATTENDEES_ID]: 240 }), TURNOUT_ID, schema)).toBe(0.2);
    expect(getValue(makeRow({ [INVITES_ID]: 2000, [ATTENDEES_ID]: 7 }), TURNOUT_ID, schema)).toBe(0.35);
    expect(getValue(makeRow({ [INVITES_ID]: null, [ATTENDEES_ID]: 5 }), TURNOUT_ID, schema)).toBeNull();
    expect(getValue(makeRow({ [INVITES_ID]: 0, [ATTENDEES_ID]: 5 }), TURNOUT_ID, schema)).toBeNull();
  });

  it("runs full pipeline (filter + search + sort)", () => {
    const rows = [
      makeRow({ [POST_ID]: richTextFromPlain("Older worktree post"), [BRIEF_ID]: richTextFromPlain("git"), [STATUS_ID]: OPT_STATUS_DONE, [EVENT_DATE_ID]: { start: "2026-12-01" } }),
      makeRow({ [POST_ID]: richTextFromPlain("Newer worktree post"), [BRIEF_ID]: richTextFromPlain("cli"), [STATUS_ID]: OPT_STATUS_DONE, [EVENT_DATE_ID]: { start: "2026-12-10" } }),
      makeRow({ [POST_ID]: richTextFromPlain("Draft worktree post"), [BRIEF_ID]: richTextFromPlain("wip"), [STATUS_ID]: OPT_STATUS_PROPOSED, [EVENT_DATE_ID]: { start: "2026-12-12" } }),
    ];
    const publishedFilter: FilterGroupParsed = {
      type: "group",
      operator: "and",
      filters: [{ type: "property", propertyId: STATUS_ID, operator: "status_is", value: { type: "option", optionId: OPT_STATUS_DONE } }],
    };
    const out = runQuery(rows, schema, {
      filter: publishedFilter,
      search: "worktree",
      sorts: [{ propertyId: EVENT_DATE_ID, direction: "descending" }],
      ctx: CTX,
    });
    expect(out.map((r) => r.id)).toEqual([rows[1]!.id, rows[0]!.id]);
  });

  it("a number rule with no value yet is a valid stored view and matches every row", () => {
    for (const doc of emptyRuleViews) {
      expect(ViewConfig.safeParse(doc).success).toBe(true);
      const parsed = parseViewConfig(doc);
      expect(serializeViewConfig(parsed)).toEqual(doc);
      expect(parsed.filter?.filters[0]).toMatchObject({ type: "property", operator: "number_equals" });
    }
    const filter: FilterGroupParsed = { type: "group", operator: "and", filters: [{ type: "property", propertyId: INVITES_ID, operator: "number_equals" }] };
    for (const props of [{}, { [INVITES_ID]: 0 }, { [INVITES_ID]: -5 }]) expect(matchesFilter(makeRow(props), filter, { schema, ctx: CTX })).toBe(true);
  });

  it("describeFilter handles unsupported nodes and known rules", () => {
    const unsupported: UnsupportedNode = { type: "unsupported", raw: {} };
    expect(describeFilter(unsupported, schema)).toBe("Unsupported filter");
    expect(
      describeFilter(
        { type: "property", propertyId: EVENT_DATE_ID, operator: "date_is_on_or_after", value: { type: "relative", value: "today" } },
        schema,
      ),
    ).toBe("Event Date is on or after Today");
  });

  it("defaultsFromFilter extracts AND-level option and relative date defaults", () => {
    expect(defaultsFromFilter(THIS_WEEK_FILTER, schema, CTX)).toEqual({
      [EVENT_DATE_ID]: { start: "2026-12-09" },
    });
    const pubFilter: FilterGroupParsed = {
      type: "group",
      operator: "and",
      filters: [{ type: "property", propertyId: STATUS_ID, operator: "status_is", value: { type: "option", optionId: OPT_STATUS_DONE } }],
    };
    expect(defaultsFromFilter(pubFilter, schema, CTX)).toEqual({
      [STATUS_ID]: OPT_STATUS_DONE,
    });
  });

  it("memoises chained formula properties per row (F1)", () => {
    const pid = (n: number) => PropertyId.parse(`30000000-0000-4000-8000-${String(n).padStart(12, "0")}`);
    const nId = pid(0);
    const fIds = [pid(1), pid(2), pid(3), pid(4)];
    const defsChain: PropertyDefParsed[] = [
      { v: 1, id: nId, name: "N", type: "number", config: { format: "number" } },
      ...fIds.map((id, idx) => {
        const prev = idx === 0 ? nId : fIds[idx - 1]!;
        return {
          v: 1 as const,
          id,
          name: `F${idx + 1}`,
          type: "formula" as const,
          config: { formulaVersion: 1 as const, expression: Array.from({ length: 20 }, () => `prop("${prev}")`).join("+") },
        };
      }),
    ];
    expect(getValue(makeRow({ [nId]: 1 }), fIds[3]!, schemaOf(defsChain))).toBe(20 ** 4);
  });

  it("shares step budget across chained formula properties (F1)", () => {
    const pid = (n: number) => PropertyId.parse(`40000000-0000-4000-8000-${String(n).padStart(12, "0")}`);
    const nId = pid(0);
    const fIds = Array.from({ length: 26 }, (_, i) => pid(i + 1));
    const ones = Array.from({ length: 200 }, () => "1").join("+");
    const defsChain: PropertyDefParsed[] = [
      { v: 1, id: nId, name: "N", type: "number", config: { format: "number" } },
      ...fIds.map((id, idx) => {
        const prev = idx === 0 ? nId : fIds[idx - 1]!;
        return {
          v: 1 as const,
          id,
          name: `F${idx + 1}`,
          type: "formula" as const,
          config: { formulaVersion: 1 as const, expression: `prop("${prev}")+${ones}` },
        };
      }),
    ];
    expect(getValue(makeRow({ [nId]: 0 }), fIds[25]!, schemaOf(defsChain))).toBeNull();
  });

  it("groups status board columns in status-group order, not config.options order (F2)", () => {
    const statusId = PropertyId.parse("50000000-0000-4000-8000-000000000001");
    const o1 = OptionId.parse("51000000-0000-4000-8000-000000000001");
    const o2 = OptionId.parse("51000000-0000-4000-8000-000000000002");
    const o3 = OptionId.parse("51000000-0000-4000-8000-000000000003");
    const statusDef: PropertyDefParsed = {
      v: 1,
      id: statusId,
      name: "Status",
      type: "status",
      config: {
        options: [
          { id: o3, name: "Done", color: "green" },
          { id: o1, name: "Proposed", color: "purple" },
          { id: o2, name: "Drafting", color: "blue" },
        ],
        groups: [
          { id: "to_do", name: "To-do", optionIds: [o1] },
          { id: "in_progress", name: "In progress", optionIds: [o2] },
          { id: "complete", name: "Complete", optionIds: [o3] },
        ],
      },
    };
    const grouped = groupRows([], { propertyId: statusId, hideEmpty: false, sort: "manual" }, { schema: schemaOf([statusDef]) });
    expect(grouped.map((g) => g.option?.name)).toEqual(["Proposed", "Drafting", "Done"]);
  });

  it("resolves select/status option names inside prop() in formulas (F4)", () => {
    const fId = PropertyId.parse("60000000-0000-4000-8000-000000000001");
    const fDef: PropertyDefParsed = {
      v: 1,
      id: fId,
      name: "IsPublished",
      type: "formula",
      config: { formulaVersion: 1, expression: `if(prop("${STATUS_ID}") == "Done", 1, 0)` },
    };
    const s = schemaOf([...defs, fDef]);
    expect(getValue(makeRow({ [STATUS_ID]: OPT_STATUS_DONE }), fId, s)).toBe(1);
    expect(getValue(makeRow({ [STATUS_ID]: OPT_STATUS_PROPOSED }), fId, s)).toBe(0);
  });

  it("returns null for unknown formulaVersion (F5)", () => {
    const fId = PropertyId.parse("70000000-0000-4000-8000-000000000001");
    const fDef = {
      v: 1,
      id: fId,
      name: "FutureFormula",
      type: "formula",
      config: { formulaVersion: 2, expression: "1 + 1" },
    } as unknown as PropertyDefParsed;
    expect(getValue(makeRow({}), fId, schemaOf([fDef]))).toBeNull();
  });

  it("resolves exact instant date filter targets in ctx.zone (F6)", () => {
    const istCtx: QueryContext = { now: new Date("2026-12-09T15:30:00Z"), zone: "Asia/Kolkata", weekStart: 1 };
    const row = makeRow({ [EVENT_DATE_ID]: { start: "2026-12-09T20:00:00.000Z" } });
    const rule: FilterGroupParsed = {
      type: "group",
      operator: "and",
      filters: [
        {
          type: "property",
          propertyId: EVENT_DATE_ID,
          operator: "date_is",
          value: { type: "exact", value: "2026-12-09T20:00:00.000Z" },
        },
      ],
    };
    expect(matchesFilter(row, rule, { schema, ctx: istCtx })).toBe(true);
  });
});
