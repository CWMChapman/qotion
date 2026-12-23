import { NotionView } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import schemaJson from "../../../../../../scripts/notion-raw/schema.json" with { type: "json" };
import { type ViewIds, mapView, unsupportedViewType } from "./views.ts";

// Deterministic ids: property/option ids from the schema order, view and quick-filter ids from a counter.
const uuid = (n: number): string => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

interface SchemaProperty {
  name: string;
  type: string;
  options?: Array<{ name: string }>;
  groups?: Array<{ options: Array<{ name: string }> }>;
}

function idsFor(properties: SchemaProperty[]): ViewIds {
  const props = new Map(properties.map((p, i) => [p.name, uuid(i + 1)]));
  const options = new Map<string, string>();
  let next = 1000;
  for (const p of properties) {
    const all = [...(p.options ?? []), ...(p.groups ?? []).flatMap((g) => g.options)];
    for (const o of all) options.set(`${p.name}::${o.name}`, uuid(next++));
  }
  return {
    propertyId: (name) => props.get(name),
    optionId: (prop, opt) => options.get(`${prop}::${opt}`),
  };
}

const properties = schemaJson.properties as SchemaProperty[];
const views = schemaJson.views.map((v) => NotionView.parse(v));
const ids = idsFor(properties);
const propId = (name: string): string => {
  const id = ids.propertyId(name);
  if (id === undefined) throw new Error(`no property ${name}`);
  return id;
};
const viewNamed = (name: string): NotionView => {
  const v = views.find((x) => x.name === name);
  if (v === undefined) throw new Error(`no view ${name}`);
  return v;
};
const newIdFactory = (): (() => string) => {
  let n = 0x100000;
  return () => uuid(++n);
};

describe("mapView: schema.json views", () => {
  it.each(views.map((v) => [v.name]))("maps %s without unsupported items", (name) => {
    const { config, unsupported } = mapView(viewNamed(name), ids, newIdFactory());
    expect(unsupported).toEqual([]);
    expect(config.name).toBe(name);
  });

  it("keeps the nested OR inside the root AND in Volunteer Queue", () => {
    const { config } = mapView(viewNamed("Volunteer Queue"), ids, newIdFactory());
    expect(config.filter?.operator).toBe("and");
    const [or, status] = config.filter?.filters ?? [];
    expect(or).toMatchObject({ type: "group", operator: "or" });
    expect(or?.type === "group" ? or.filters : []).toHaveLength(3);
    expect(status).toMatchObject({ type: "property", operator: "status_is_not" });
  });

  // QuickFilter has no value field and Notion gives no group
  it("keeps the 3 quick filters of By Category, with the group and hideEmpty", () => {
    const { config } = mapView(viewNamed("By Category"), ids, newIdFactory());
    expect(config.quickFilters.map((q) => q.operator)).toEqual(["enum_is", "enum_is", "status_is_group"]);
    expect(config.quickFilters.map((q) => q.propertyId)).toEqual([propId("Venue"), propId("Season"), propId("Status")]);
    expect(config.group).toMatchObject({ propertyId: propId("Category"), hideEmpty: true, sort: "manual" });
  });
});

describe("mapView: unsupported items", () => {
  const nest = (depth: number): unknown => {
    let node: unknown = { type: "property", property: "Status", propertyType: "status", operator: "status_is", value: { type: "is_option", value: "Proposed" } };
    for (let i = 0; i < depth; i++) node = { type: "group", operator: "and", filters: [node] };
    return node;
  };

  it.each([
    ["depth 5", 5],
    ["depth 6", 6],
  ])("drops a filter nested %s and still creates the view", (_label, groups) => {
    const view = NotionView.parse({ id: "v-deep", name: "Deep", type: "table", filter: nest(groups) });
    const { config, unsupported } = mapView(view, ids, newIdFactory());
    expect(config.filter).toBeUndefined();
    expect(config.name).toBe("Deep");
    expect(unsupported.map((u) => u.kind)).toEqual(["filter"]);
  });

  it("maps a filter nested exactly 4 groups deep", () => {
    const view = NotionView.parse({ id: "v-ok", name: "Ok", type: "table", filter: nest(4) });
    const { config, unsupported } = mapView(view, ids, newIdFactory());
    expect(config.filter).toBeDefined();
    expect(unsupported).toEqual([]);
  });
});

describe("mapView: list, board cards and unknown types", () => {
  const map = (view: Record<string, unknown>) => mapView(NotionView.parse({ id: "v-x", name: "", ...view }), ids, newIdFactory());

  it("names an unnamed list after its layout and keeps the visible order", () => {
    const { config, unsupported } = map({ type: "list", visible: ["Venue", "Category"] });
    expect(unsupported).toEqual([]);
    expect(config).toMatchObject({ name: "List", type: "list", visible: [propId("Venue"), propId("Category")] });
    expect(config.colorColumns).toBeUndefined();
  });

  it("maps the board cover, size and Notion's list card layout, with coloured columns", () => {
    const { config, unsupported } = map({
      type: "board",
      cover: { type: "property", property: "Venue" },
      coverSize: "large",
      cardLayout: "list",
    });
    expect(unsupported).toEqual([]);
    expect(config).toMatchObject({
      cardPreview: { type: "property", propertyId: propId("Venue") },
      cardSize: "large",
      cardLayout: "default",
      colorColumns: true,
    });
  });

  it("reports a status grouped by group, and unreadable card settings", () => {
    const { config, unsupported } = map({
      type: "board",
      groupBy: { property: "Status", sort: "manual", hideEmpty: false, groupBy: "group" },
      cover: { type: "video" },
      coverSize: "huge",
    });
    expect(config.group?.propertyId).toBe(propId("Status"));
    expect(unsupported.map((u) => u.kind)).toEqual(["cardPreview", "cardSize", "group"]);
  });

  it("drops a filter the source could not translate, with its reason", () => {
    const { config, unsupported } = map({ type: "table", filter: { type: "unsupported", reason: "users are not mapped" } });
    expect(config.filter).toBeUndefined();
    expect(unsupported).toEqual([{ kind: "filter", ref: "filter", reason: "users are not mapped" }]);
  });

  it("reports a gallery view as unsupported and accepts every type we have", () => {
    const gallery = NotionView.parse({ id: "v-g", name: "Gallery", type: "gallery" });
    expect(unsupportedViewType(gallery)?.reason).toBe("Notion view type gallery is not supported");
    expect(unsupportedViewType(NotionView.parse({ id: "v-l", name: "", type: "list" }))).toBeNull();
  });
});
