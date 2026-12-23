import {
  type FilterRule,
  type FilterValue,
  OptionId,
  type PropertyDefParsed,
  PropertyId,
  RowId,
  UserId,
} from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import type { QueryContext } from "../dates/index.ts";
import { coerceValueWith } from "../properties/coerce.ts";
import { coerceValue, compareValues, formatValue } from "../properties/index.ts";
import { type QueryRow, defaultsFromFilter, describeFilter, getValue, matchesFilter, schemaOf, sortRows } from "./index.ts";
import { sortRowsWith } from "./sort.ts";

const pid = (n: number) => PropertyId.parse(`00000000-0000-4000-8000-${String(n).padStart(12, "0")}`);
const uid = (n: number) => UserId.parse(`20000000-0000-4000-8000-${String(n).padStart(12, "0")}`);
const rid = (n: number) => RowId.parse(`30000000-0000-4000-8000-${String(n).padStart(12, "0")}`);

const base = { v: 1 as const, config: {} };
const CREATED: PropertyDefParsed = { ...base, id: pid(1), name: "Created", type: "created_time" };
const EDITED: PropertyDefParsed = { ...base, id: pid(2), name: "Edited", type: "last_edited_time" };
const AUTHOR: PropertyDefParsed = { ...base, id: pid(3), name: "Author", type: "created_by" };
const EDITOR: PropertyDefParsed = { ...base, id: pid(4), name: "Editor", type: "last_edited_by" };
const TEXT: PropertyDefParsed = { ...base, id: pid(6), name: "Notes", type: "text" };
const FORMULA: PropertyDefParsed = {
  v: 1,
  id: pid(5),
  name: "Copy",
  type: "formula",
  config: { formulaVersion: 1, expression: `prop("${CREATED.id}")` },
};
const schema = schemaOf([CREATED, EDITED, AUTHOR, EDITOR, TEXT, FORMULA]);

const ANA = uid(1);
const BOB = uid(2);
const NAMELESS = uid(3);
const people = new Map([
  [ANA, "Ana"],
  [BOB, "bob"],
]);

const row = (n: number, createdTime: string, extra: Partial<QueryRow> = {}): QueryRow => ({
  id: rid(n),
  createdTime,
  props: {},
  ...extra,
});

const ctxIn = (zone: string, now: string, extra: Partial<QueryContext> = {}): QueryContext => ({
  now: new Date(now),
  zone,
  weekStart: 0,
  ...extra,
});

const rule = (def: PropertyDefParsed, operator: FilterRule["operator"], value?: FilterValue): FilterRule => ({
  type: "property",
  propertyId: def.id,
  operator,
  ...(value ? { value } : {}),
});

const matches = (r: QueryRow, f: FilterRule, ctx: QueryContext) =>
  matchesFilter(r, { type: "group", operator: "and", filters: [f] }, { schema, ctx });

describe("computed values", () => {
  it("reads row metadata and falls back to creation", () => {
    const fresh = row(1, "2026-12-10T08:00:00.000Z", { createdBy: ANA });
    expect(getValue(fresh, CREATED.id, schema)).toEqual({ start: "2026-12-10T08:00:00.000Z" });
    expect(getValue(fresh, EDITED.id, schema)).toEqual({ start: "2026-12-10T08:00:00.000Z" });
    expect(getValue(fresh, EDITOR.id, schema)).toBe(ANA);

    const edited = { ...fresh, lastEditedTime: "2026-12-11T09:00:00.000Z", lastEditedBy: BOB };
    expect(getValue(edited, EDITED.id, schema)).toEqual({ start: "2026-12-11T09:00:00.000Z" });
    expect(getValue(edited, EDITOR.id, schema)).toBe(BOB);
    expect(getValue(row(2, "2026-12-10T08:00:00.000Z"), AUTHOR.id, schema)).toBeNull();
  });

  it("ignores values stored under a computed property", () => {
    const stale = row(1, "2026-12-10T08:00:00.000Z", { props: { [AUTHOR.id]: BOB }, createdBy: ANA });
    expect(getValue(stale, AUTHOR.id, schema)).toBe(ANA);
  });

  it("gives a formula the created time as it gives a date: its start", () => {
    expect(getValue(row(1, "2026-12-10T08:00:00.000Z"), FORMULA.id, schema)).toBe("2026-12-10T08:00:00.000Z");
  });
});

describe("formula over a multi-select", () => {
  const TAGS: PropertyDefParsed = {
    v: 1,
    id: pid(7),
    name: "Tags",
    type: "multi_select",
    config: { options: [{ id: OptionId.parse(uid(11)), name: "Red", color: "red" }, { id: OptionId.parse(uid(12)), name: "Blue", color: "blue" }] },
  };
  const JOINED: PropertyDefParsed = { v: 1, id: pid(8), name: "Joined", type: "formula", config: { formulaVersion: 1, expression: `prop("${TAGS.id}")` } };

  it.each([
    { picks: [uid(11), uid(12)], expected: "Red, Blue" },
    { picks: [uid(12)], expected: "Blue" },
    { picks: [uid(99)], expected: "" },
    { picks: [], expected: "" },
    { picks: undefined, expected: "" },
  ])("reads $picks as $expected", ({ picks, expected }) => {
    const row: QueryRow = { id: rid(1), createdTime: "2026-12-01T00:00:00.000Z", props: { [TAGS.id]: picks } };
    expect(getValue(row, JOINED.id, schemaOf([TAGS, JOINED]))).toBe(expected);
  });
});

describe("date operators on created time", () => {
  // 20:00Z on the 9th is already the 10th in Kolkata and still the 9th in New York.
  const created = row(1, "2026-12-09T20:00:00.000Z");
  const exact: FilterValue = { type: "exact", value: "2026-12-10" };
  const now = "2026-12-10T12:00:00.000Z";

  it.each([
    ["date_is", true, false],
    ["date_is_before", false, true],
    ["date_is_after", false, false],
    ["date_is_on_or_before", true, true],
    ["date_is_on_or_after", true, false],
  ] as const)("%s in IST and US zones", (operator, ist, us) => {
    expect(matches(created, rule(CREATED, operator, exact), ctxIn("Asia/Kolkata", now))).toBe(ist);
    expect(matches(created, rule(CREATED, operator, exact), ctxIn("America/New_York", now))).toBe(us);
  });

  it("date_is_within uses the viewer's day", () => {
    const within = rule(CREATED, "date_is_within", { type: "range", value: "past_week" });
    const late = row(1, "2026-12-10T20:00:00.000Z"); // the 11th in Kolkata
    expect(matches(late, within, ctxIn("Asia/Kolkata", now))).toBe(false);
    expect(matches(late, within, ctxIn("America/New_York", now))).toBe(true);
  });

  it("moves relative today across local midnight", () => {
    const today = rule(CREATED, "date_is", { type: "relative", value: "today" });
    expect(matches(created, today, ctxIn("Asia/Kolkata", "2026-12-10T18:29:00.000Z"))).toBe(true);
    expect(matches(created, today, ctxIn("Asia/Kolkata", "2026-12-10T18:31:00.000Z"))).toBe(false);
  });

  it("filters last edited time by the edit", () => {
    const edited = row(1, "2026-12-01T10:00:00.000Z", { lastEditedTime: "2026-12-10T10:00:00.000Z" });
    const today = rule(EDITED, "date_is", { type: "relative", value: "today" });
    expect(matches(edited, today, ctxIn("UTC", now))).toBe(true);
  });
});

describe("person operators", () => {
  const mine = row(1, "2026-12-10T08:00:00.000Z", { createdBy: ANA });
  const ctx = ctxIn("UTC", "2026-12-10T12:00:00.000Z", { me: ANA });

  it.each([
    ["person_is", { type: "me" }, true],
    ["person_is_not", { type: "me" }, false],
    ["person_is", { type: "user", userId: BOB }, false],
    ["person_is_not", { type: "user", userId: BOB }, true],
    ["person_is", undefined, true],
  ] as const)("%s %o", (operator, value, expected) => {
    expect(matches(mine, rule(AUTHOR, operator, value), ctx)).toBe(expected);
  });

  it("treats me as nobody when there is no viewer", () => {
    const noViewer = ctxIn("UTC", "2026-12-10T12:00:00.000Z");
    expect(matches(mine, rule(AUTHOR, "person_is", { type: "me" }), noViewer)).toBe(false);
    expect(matches(mine, rule(AUTHOR, "person_is_not", { type: "me" }), noViewer)).toBe(true);
  });

  it("describes people by name", () => {
    expect(describeFilter(rule(AUTHOR, "person_is", { type: "me" }), schema)).toBe("Author is Me");
    expect(describeFilter(rule(AUTHOR, "person_is_not", { type: "user", userId: BOB }), schema, { people })).toBe("Author is not bob");
    expect(describeFilter(rule(AUTHOR, "person_is", { type: "user", userId: NAMELESS }), schema, { people })).toBe("Author is Unknown user");
  });
});

describe("sort, format and coerce", () => {
  const at = "2026-12-10T08:00:00.000Z";

  it("sorts people by name, then unnamed by id, with missing last", () => {
    const rows = [
      row(1, at),
      row(2, at, { createdBy: NAMELESS }),
      row(3, at, { createdBy: BOB }),
      row(4, at, { createdBy: ANA }),
    ];
    const sorted = sortRowsWith(rows, [{ propertyId: AUTHOR.id, direction: "ascending" }], { schema, people });
    expect(sorted.map((r) => r.id)).toEqual([rid(4), rid(3), rid(2), rid(1)]);
    expect(compareValues(AUTHOR, ANA, BOB)).toBeLessThan(0);
  });

  it("sorts times by instant", () => {
    const rows = [row(1, "2026-12-10T08:00:00.000Z"), row(2, "2026-12-09T08:00:00.000Z")];
    const sorted = sortRows(rows, [{ propertyId: CREATED.id, direction: "ascending" }], schema);
    expect(sorted.map((r) => r.id)).toEqual([rid(2), rid(1)]);
  });

  it("formats and converts to text", () => {
    const time = { start: at };
    expect(formatValue(CREATED, time, { zone: "UTC" })).toBe("December 10, 2026 8:00 AM");
    expect(formatValue(AUTHOR, ANA, { zone: "UTC", people })).toBe("Ana");
    expect(formatValue(AUTHOR, NAMELESS, { zone: "UTC", people })).toBe("Unknown user");
    expect(coerceValue(CREATED, TEXT, time)).toEqual([{ text: "December 10, 2026 8:00 AM" }]);
    expect(coerceValueWith(AUTHOR, TEXT, { v: ANA, people })).toEqual([{ text: "Ana" }]);
    expect(coerceValue(TEXT, CREATED, [{ text: "x" }])).toBeNull();
  });
});

describe("new-row defaults", () => {
  it("never gives a computed property a value", () => {
    const ctx = ctxIn("UTC", "2026-12-10T12:00:00.000Z", { me: ANA });
    const filters = [
      rule(CREATED, "date_is", { type: "relative", value: "today" }),
      rule(AUTHOR, "person_is", { type: "me" }),
    ];
    expect(defaultsFromFilter({ type: "group", operator: "and", filters }, schema, ctx)).toEqual({});
  });
});
