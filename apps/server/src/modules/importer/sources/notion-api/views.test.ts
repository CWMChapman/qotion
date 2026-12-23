import { describe, expect, it } from "vitest";
import { mapNotionView, propertyRefs } from "./views.ts";

const refs = propertyRefs({
  Name: { id: "title", name: "Name", type: "title" },
  Phase: {
    id: "ph%3A1",
    name: "Phase",
    type: "status",
    status: {
      groups: [
        { id: "11-a", name: "In progress" },
        { id: "22-b", name: "Shipped" },
      ],
    },
  },
  Score: { id: "sc", name: "Score", type: "number" },
  When: { id: "wh", name: "When", type: "date" },
});

const map = (extra: Record<string, unknown>) => mapNotionView({ id: "v", type: "table", ...extra }, refs);
const rule = (filter: Record<string, unknown>) => map({ filter }).filter;
const only = (filter: Record<string, unknown>) => (rule(filter)?.["filters"] as unknown[] | undefined)?.[0];

describe("mapNotionView", () => {
  it.each([
    [{ property: "title", title: { contains: "a" } }, { property: "Name", operator: "string_contains", value: { type: "exact", value: "a" } }],
    [{ property: "sc", number: { less_than: 3 } }, { property: "Score", operator: "number_less_than", value: { type: "exact", value: 3 } }],
    [{ property: "ph:1", status: { group_equals: "In progress" } }, { property: "Phase", operator: "status_is_group", value: { type: "is_group", value: "in_progress" } }],
    [{ property: "wh", date: { on_or_after: "today" } }, { property: "When", operator: "date_is_on_or_after", value: { type: "relative", value: "today" } }],
    [{ property: "wh", date: { before: "2026-12-01" } }, { property: "When", operator: "date_is_before", value: { type: "exact", value: "2026-12-01" } }],
    [{ property: "wh", date: { is_empty: true } }, { property: "When", operator: "is_empty" }],
  ])("translates %j", (filter, expected) => {
    expect(only(filter)).toEqual({ type: "property", ...expected });
  });

  it("marks a whole group unsupported when one condition cannot be translated", () => {
    const filter = { or: [{ property: "sc", number: { equals: 1 } }, { timestamp: "created_time", created_time: { past_week: {} } }] };
    expect(rule(filter)).toMatchObject({ type: "unsupported" });
  });

  it("resolves a status group by id, and reports one it cannot identify", () => {
    expect(only({ property: "ph:1", status: { group_equals: "11-a" } })).toMatchObject({ value: { value: "in_progress" } });
    // A renamed group gets the id the property mapping gave it (first free one), so filter and property agree.
    for (const group of ["22-b", "Shipped"]) {
      expect(only({ property: "ph:1", status: { group_equals: group } })).toMatchObject({ value: { value: "to_do" } });
    }
    for (const group of ["Doing"]) {
      expect(rule({ property: "ph:1", status: { group_equals: group } })).toEqual({ type: "unsupported", reason: "unknown status group" });
    }
  });

  it("shows every property when the view lists none, and reads widths and a status group grouping", () => {
    expect(map({}).visible).toEqual(["Name", "Phase", "Score", "When"]);
    const view = map({
      configuration: {
        properties: [{ property_id: "title", visible: true, width: 200.4 }],
        group_by: { property_id: "ph:1", group_by: "group" },
        date_property_id: "wh",
      },
    });
    expect(view).toMatchObject({
      visible: ["Name"],
      widths: { Name: 200 },
      groupBy: { property: "Phase", sort: "manual", hideEmpty: false, groupBy: "group" },
      calendarBy: "When",
    });
  });
});

describe("mapNotionView: multi-select, email and phone filters", () => {
  const added = propertyRefs({
    Tags: { id: "tg", name: "Tags", type: "multi_select" },
    Mail: { id: "ml", name: "Mail", type: "email" },
    Call: { id: "cl", name: "Call", type: "phone_number" },
  });

  it.each([
    [{ property: "tg", multi_select: { contains: "A" } }, { property: "Tags", operator: "enum_is", value: { type: "is_option", value: "A" } }],
    [{ property: "tg", multi_select: { does_not_contain: "A" } }, { property: "Tags", operator: "enum_is_not", value: { type: "is_option", value: "A" } }],
    [{ property: "ml", email: { contains: "@b" } }, { property: "Mail", operator: "string_contains", value: { type: "exact", value: "@b" } }],
    [{ property: "cl", phone_number: { contains: "55" } }, { property: "Call", operator: "string_contains", value: { type: "exact", value: "55" } }],
  ])("translates %j", (filter, expected) => {
    const mapped = mapNotionView({ id: "v", type: "table", filter }, added).filter;
    expect(mapped?.["filters"]).toEqual([{ type: "property", ...expected }]);
  });
});
