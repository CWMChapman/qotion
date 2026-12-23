import { type NotionProperty, OptionId, PropertyDef, PropertyId } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import { mapNotionProperties } from "../sources/notion-api/properties.ts";
import { type ExistingPropertyRefs, optionRefId, planProperties, propertyRefId } from "./properties.ts";

const DB = "3a1f0c2e9b7d4e6f8a0b1c2d3e4f5a6b";

function idSeq(): () => string {
  let n = 0;
  return () => {
    n += 1;
    return `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
  };
}

const NO_REFS: ExistingPropertyRefs = { properties: new Map(), options: new Map() };

const PROPS: NotionProperty[] = [
  { name: "Event", type: "title", notionType: "title" },
  { name: "Notes", type: "text", notionType: "rich_text" },
  { name: "Invites", type: "number", notionType: "number" },
  {
    name: "Category",
    type: "select",
    notionType: "select",
    options: [
      { name: "Workshop", color: "red" },
      { name: "Talk", color: "blue" },
    ],
  },
  {
    name: "Stage",
    type: "status",
    notionType: "status",
    options: [
      { name: "Proposed", color: "gray" },
      { name: "Writing", color: "yellow" },
      { name: "Live", color: "green" },
    ],
    groups: [
      { id: "to_do", name: "To do", options: [{ name: "Proposed", color: "gray" }] },
      { id: "in_progress", name: "In progress", options: [{ name: "Writing", color: "yellow" }] },
      { id: "complete", name: "Complete", options: [{ name: "Live", color: "green" }] },
    ],
    defaultOption: "Proposed",
  },
  { name: "Due", type: "date", notionType: "date" },
  { name: "Link", type: "url", notionType: "url" },
  { name: "Done", type: "checkbox", notionType: "checkbox" },
  {
    name: "Turnout %",
    type: "formula",
    notionType: "formula",
    formula: 'if(prop("Invites") > 0, round(prop("Notes") / prop("Invites") * 10000) / 100, empty)',
  },
];

describe("planProperties: one case per Notion property type", () => {
  const plan = planProperties({ dbId: DB, props: PROPS, existingRefs: NO_REFS, newId: idSeq() });
  const byName = (name: string) => {
    const found = plan.creates.find((p) => p.def.name === name);
    if (found === undefined) throw new Error(`no create for ${name}`);
    return found.def;
  };

  it.each([
    ["Event", "title", {}],
    ["Notes", "text", {}],
    ["Invites", "number", { format: "number" }],
    ["Due", "date", {}],
    ["Link", "url", {}],
    ["Done", "checkbox", {}],
  ] as const)("%s maps to %s", (name, type, config) => {
    const def = byName(name);
    expect(def.type).toBe(type);
    expect(def.config).toEqual(config);
  });

  it("select options get minted ids and keep their colours", () => {
    const def = byName("Category");
    if (def.type !== "select") throw new Error("expected select");
    expect(def.config.options.map((o) => [o.name, o.color])).toEqual([
      ["Workshop", "red"],
      ["Talk", "blue"],
    ]);
  });

  it("status keeps the three groups and maps the default option to its id", () => {
    const def = byName("Stage");
    if (def.type !== "status") throw new Error("expected status");
    const idea = def.config.options.find((o) => o.name === "Proposed");
    expect(def.config.groups.map((g) => [g.id, g.name, g.optionIds.length])).toEqual([
      ["to_do", "To do", 1],
      ["in_progress", "In progress", 1],
      ["complete", "Complete", 1],
    ]);
    expect(idea).toBeDefined();
    expect(def.config.defaultOptionId).toBe(idea?.id);
  });

  it("formula maps Notion names to property ids", () => {
    const def = byName("Turnout %");
    const views = byName("Invites");
    const notes = byName("Notes");
    if (def.type !== "formula") throw new Error("expected formula");
    expect(def.config.expression).toBe(
      `if(prop("${views.id}") > 0, round(prop("${notes.id}") / prop("${views.id}") * 10000) / 100, empty)`,
    );
  });

  it("creates every supported property and nothing unsupported", () => {
    expect(plan.creates).toHaveLength(PROPS.length);
    expect(plan.unsupported).toEqual([]);
    expect(plan.updates).toEqual([]);
    expect(plan.unchanged).toEqual([]);
  });

  it("uses the property ref form for every created property", () => {
    expect(plan.creates.map((p) => p.propertyRefId)).toContain(propertyRefId(DB, "Stage"));
  });
});

describe("planProperties: unsupported", () => {
  it("unknown Notion type is reported, not created", () => {
    const plan = planProperties({
      dbId: DB,
      props: [{ name: "Host", type: "unsupported", notionType: "people" }],
      existingRefs: NO_REFS,
      newId: idSeq(),
    });
    expect(plan.creates).toEqual([]);
    expect(plan.unsupported).toEqual([
      expect.objectContaining({ kind: "property", name: "Host", notionType: "people" }),
    ]);
  });

  it("a formula that names an unknown property is reported as kind formula", () => {
    const plan = planProperties({
      dbId: DB,
      props: [{ name: "Score", type: "formula", notionType: "formula", formula: 'prop("Missing") * 2' }],
      existingRefs: NO_REFS,
      newId: idSeq(),
    });
    expect(plan.creates).toEqual([]);
    expect(plan.unsupported).toEqual([expect.objectContaining({ kind: "formula", name: "Score" })]);
  });

  it("a status without its groups is not created", () => {
    const plan = planProperties({
      dbId: DB,
      props: [{ name: "Stage", type: "status", notionType: "status", options: [{ name: "Proposed", color: "gray" }] }],
      existingRefs: NO_REFS,
      newId: idSeq(),
    });
    expect(plan.creates).toEqual([]);
    expect(plan.unsupported).toEqual([expect.objectContaining({ kind: "property", name: "Stage" })]);
  });

  it("status options defined only inside groups are collected into options, groups, and optionIdsByName", () => {
    const statusProp: NotionProperty = {
      name: "Status",
      type: "status",
      notionType: "status",
      groups: [
        { id: "to_do", name: "To-do", options: [{ name: "Proposed", color: "purple" }, { name: "On Hold", color: "brown" }] },
        { id: "in_progress", name: "In progress", options: [{ name: "Drafting", color: "blue" }] },
        { id: "complete", name: "Complete", options: [{ name: "Done", color: "green" }] },
      ],
      defaultOption: "Proposed",
    };
    const plan = planProperties({ dbId: DB, props: [statusProp], existingRefs: NO_REFS, newId: idSeq() });
    expect(plan.unsupported).toEqual([]);
    const created = plan.creates[0];
    if (created === undefined || created.def.type !== "status") throw new Error("expected status");
    expect(created.def.config.options.map((o) => [o.name, o.color])).toEqual([
      ["Proposed", "purple"],
      ["On Hold", "brown"],
      ["Drafting", "blue"],
      ["Done", "green"],
    ]);
    expect(created.def.config.groups.map((g) => [g.id, g.optionIds.length])).toEqual([
      ["to_do", 2],
      ["in_progress", 1],
      ["complete", 1],
    ]);
    expect(created.def.config.defaultOptionId).toBe(created.optionIdsByName.get("Proposed"));
    expect([...created.optionIdsByName.keys()]).toEqual(["Proposed", "On Hold", "Drafting", "Done"]);
  });
});

describe("planProperties: renamed status groups from the Notion API", () => {
  it("yields a supported status def with three distinct groups", () => {
    const raw = {
      Stage: {
        type: "status",
        status: {
          options: [{ id: "o1", name: "Idea", color: "gray" }, { id: "o2", name: "Build", color: "blue" }, { id: "o3", name: "Live", color: "green" }],
          groups: [
            { id: "1b2c3d4e-0000-4000-8000-000000000001", name: "Backlog", option_ids: ["o1"] },
            { id: "1b2c3d4e-0000-4000-8000-000000000002", name: "Doing", option_ids: ["o2"] },
            { id: "1b2c3d4e-0000-4000-8000-000000000003", name: "Shipped", option_ids: ["o3"] },
          ],
        },
      },
    };
    const plan = planProperties({ dbId: DB, props: mapNotionProperties(raw), existingRefs: NO_REFS, newId: idSeq() });
    expect(plan.unsupported).toEqual([]);
    const created = plan.creates[0];
    if (created === undefined || created.def.type !== "status") throw new Error("expected status");
    expect(created.def.config.groups.map((g) => [g.id, g.name, g.optionIds.length])).toEqual([
      ["to_do", "Backlog", 1],
      ["in_progress", "Doing", 1],
      ["complete", "Shipped", 1],
    ]);
  });
});

describe("planProperties: second run with refs", () => {
  const first = planProperties({ dbId: DB, props: PROPS, existingRefs: NO_REFS, newId: idSeq() });

  function refsFrom(defs: readonly { propertyRefId: string; def: PropertyDef; optionIdsByName: ReadonlyMap<string, OptionId> }[]): ExistingPropertyRefs {
    const properties = new Map<string, { id: PropertyId; def: PropertyDef }>();
    const options = new Map<string, OptionId>();
    for (const planned of defs) {
      properties.set(planned.propertyRefId, { id: planned.def.id, def: planned.def });
      const name = planned.def.name;
      for (const [optName, id] of planned.optionIdsByName) options.set(optionRefId(DB, name, optName), id);
    }
    return { properties, options };
  }

  it("unchanged input yields no creates or updates", () => {
    const refs = refsFrom([...first.creates]);
    const second = planProperties({ dbId: DB, props: PROPS, existingRefs: refs, newId: idSeq() });
    expect(second.creates).toEqual([]);
    expect(second.updates).toEqual([]);
    expect(second.unchanged).toHaveLength(PROPS.length);
  });

  it("a new Notion option appears only in updates, with stored options keeping their ids", () => {
    const refs = refsFrom([...first.creates]);
    const extended: NotionProperty[] = PROPS.map((p) =>
      p.name === "Category" ? { ...p, options: [...(p.options ?? []), { name: "Blog", color: "pink" }] } : p,
    );
    const second = planProperties({ dbId: DB, props: extended, existingRefs: refs, newId: idSeq() });
    expect(second.creates).toEqual([]);
    expect(second.updates.map((p) => p.def.name)).toEqual(["Category"]);
    const before = first.creates.find((p) => p.def.name === "Category")?.def;
    const after = second.updates[0]?.def;
    if (before?.type !== "select" || after?.type !== "select") throw new Error("expected select");
    expect(after.config.options.slice(0, 2)).toEqual(before.config.options);
    expect(after.config.options.map((o) => o.name)).toEqual(["Workshop", "Talk", "Blog"]);
    expect(after.id).toBe(before.id);
  });

  it("a Notion type that changed keeps the stored property and reports it", () => {
    const refs = refsFrom([...first.creates]);
    const retyped: NotionProperty[] = PROPS.map((p) =>
      p.name === "Notes" ? { name: "Notes", type: "url", notionType: "url" } : p,
    );
    const second = planProperties({ dbId: DB, props: retyped, existingRefs: refs, newId: idSeq() });
    expect(second.unsupported).toEqual([expect.objectContaining({ kind: "property", name: "Notes" })]);
  });
});

describe("planProperties: rollups", () => {
  const props: NotionProperty[] = [
    { name: "Total", type: "rollup", notionType: "rollup", rollup: { relation: "Sub", property: "Hours", function: "sum" } },
    { name: "Hours", type: "number", notionType: "number" },
  ];

  it("creates a rollup after the properties it reads", () => {
    const relationConfig = () => ({ rollupVersion: 1, relationPropertyId: "00000000-0000-4000-8000-0000000000aa", targetPropertyId: "00000000-0000-4000-8000-0000000000bb", function: "sum" });
    const plan = planProperties({ dbId: DB, props, existingRefs: NO_REFS, newId: idSeq(), relationConfig });
    expect(plan.creates.map((p) => p.def.name)).toEqual(["Hours", "Total"]);
  });

  it("gives an unmapped rollup its own reason", () => {
    const plan = planProperties({ dbId: DB, props, existingRefs: NO_REFS, newId: idSeq(), relationConfig: () => undefined });
    expect(plan.unsupported).toEqual([expect.objectContaining({ name: "Total", detail: expect.stringContaining("rolled-up property or calculation") })]);
  });
});
