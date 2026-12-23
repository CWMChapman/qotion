import { DateValue, Instant, Uuid, isUnsupported, parsePropertyDef, parseViewConfig, serializeViewConfig, type FilterNodeParsed, type PropertyId } from "@tn/core/contracts";
import { formulaToDisplay } from "@tn/core/domain";
import { describe, expect, it } from "vitest";
import { DATABASE_PAGE_ID, FIXTURE_DB, FIXTURE_ZONE, adaptFixture, stableUuid, toInstant } from "./adapter.ts";
import fixtureJson from "./event-planner.json";

const propIds = new Set<string>(FIXTURE_DB.properties.map((p) => p.id));

function ruleProperties(node: FilterNodeParsed): { ids: string[]; unsupported: number } {
  if (isUnsupported(node)) return { ids: [], unsupported: 1 };
  if (node.type === "property") return { ids: [node.propertyId], unsupported: 0 };
  const parts = node.filters.map(ruleProperties);
  return { ids: parts.flatMap((p) => p.ids), unsupported: parts.reduce((n, p) => n + p.unsupported, 0) };
}

describe("adaptFixture", () => {
  it("adapts 111 rows, 20 properties (1 formula) and 8 views", () => {
    expect(FIXTURE_DB.rows).toHaveLength(111);
    expect(FIXTURE_DB.properties).toHaveLength(20);
    expect(FIXTURE_DB.properties.filter((p) => p.type === "formula")).toHaveLength(1);
    expect(FIXTURE_DB.properties.filter((p) => p.type === "unknown")).toHaveLength(0);
    expect(FIXTURE_DB.views).toHaveLength(8);
    expect(FIXTURE_DB.views.every((v) => v.type !== "unknown")).toBe(true);
  });

  it("round-trips every definition and view through the contract parsers", () => {
    for (const def of FIXTURE_DB.properties) expect(parsePropertyDef(JSON.parse(JSON.stringify(def)))).toEqual(def);
    for (const view of FIXTURE_DB.views) {
      expect(parseViewConfig(JSON.parse(JSON.stringify(serializeViewConfig(view)))).id).toBe(view.id);
    }
  });

  it("has no unsupported filter or quick-filter node, and every reference names an existing property", () => {
    for (const view of FIXTURE_DB.views) {
      const refs: string[] = [];
      if (view.filter !== undefined) {
        const found = ruleProperties(view.filter);
        expect(found.unsupported).toBe(0);
        refs.push(...found.ids);
      }
      for (const q of view.quickFilters) {
        expect(isUnsupported(q)).toBe(false);
        if (!isUnsupported(q)) refs.push(q.propertyId);
      }
      refs.push(...view.sorts.map((s) => s.propertyId), ...view.visible, ...Object.keys(view.widths));
      if (view.group !== undefined) refs.push(view.group.propertyId);
      if (view.calendarBy !== undefined) refs.push(view.calendarBy);
      for (const id of refs) expect(propIds.has(id), `${view.name}: ${id}`).toBe(true);
    }
  });

  it("stableUuid is deterministic, distinct per seed and matches Uuid", () => {
    expect(stableUuid("prop:Event")).toBe(stableUuid("prop:Event"));
    expect(stableUuid("prop:Event")).not.toBe(stableUuid("prop:Venue"));
    for (const seed of ["", "a", "prop:Turnout %", "opt:Status:Idea"]) expect(Uuid.safeParse(stableUuid(seed)).success).toBe(true);
  });

  it("re-keys the Turnout % formula onto property ids", () => {
    const formula = FIXTURE_DB.properties.find((p) => p.type === "formula");
    if (formula?.type !== "formula") throw new Error("no formula property");
    expect(formula.name).toBe("Turnout %");
    expect(formula.config.expression).toContain(stableUuid("prop:Invites"));
    const names = new Map<string, string>(FIXTURE_DB.properties.map((p) => [p.id, p.name]));
    expect(formulaToDisplay(formula.config.expression, (id: PropertyId) => names.get(id))).toBe(
      'if(prop("Invites") > 0, round(prop("Attendees") / prop("Invites") * 10000) / 100, empty)',
    );
  });

  it("turns the space-separated datetimes into Instants", () => {
    expect(toInstant("2026-12-19 18:00:00Z")).toBe("2026-12-19T18:00:00.000Z");
    expect(toInstant("2027-01-16 10:30:00Z")).toBe("2027-01-16T10:30:00.000Z");
    expect(toInstant("2027-01-16")).toBe("2027-01-16");
    const date = FIXTURE_DB.properties.find((p) => p.name === "Event Date");
    const starts = FIXTURE_DB.rows.map((r) => (date ? r.props[date.id] : null));
    const instants = starts.flatMap((v) => (DateValue.safeParse(v).success && v && typeof v === "object" && "start" in v ? [String(v.start)] : []));
    const datetimes = instants.filter((s) => s.includes("T"));
    expect(datetimes.sort()).toEqual([
      "2026-12-19T18:00:00.000Z",
      "2026-12-19T18:00:00.000Z",
      "2027-01-16T10:30:00.000Z",
      "2027-01-16T10:30:00.000Z",
    ]);
    expect(datetimes.every((s) => Instant.safeParse(s).success)).toBe(true);
  });

  it("keeps every non-null raw value (no date, url or select became null)", () => {
    const rawRows = fixtureJson.rows;
    for (const name of ["Event Date", "Event URL", "Flyer Link", "Category", "Status", "Invites"] as const) {
      const def = FIXTURE_DB.properties.find((p) => p.name === name);
      const raw = rawRows.filter((r) => r.props[name] !== null && r.props[name] !== "").length;
      const adapted = FIXTURE_DB.rows.filter((r) => (def ? r.props[def.id] : null) !== null).length;
      expect(adapted, name).toBe(raw);
    }
  });

  it("exposes the collection identity", () => {
    expect(FIXTURE_DB.collection.pageId).toBe(DATABASE_PAGE_ID);
    expect(FIXTURE_DB.collection.title).toBe("Event Planner");
    expect(FIXTURE_DB.collection.teamName).toBe(fixtureJson.database.teamspace);
    expect(FIXTURE_ZONE).toBe("Asia/Kolkata");
  });

  it("rejects input that is not the fixture shape", () => {
    expect(() => adaptFixture(null)).toThrow(/fixture/);
    expect(() => adaptFixture({ ...fixtureJson, rows: "nope" })).toThrow(/rows/);
  });
});
