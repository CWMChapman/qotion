import { OptionId, PropertyId, RowId, type PropertyDef } from "@tn/core/contracts";
import { richTextFromPlain } from "@tn/core/domain";
import { describe, expect, it } from "vitest";
import { convertValues, withDerivedOptions } from "./convert.ts";

const R1 = RowId.parse("01950000-0000-7000-8000-000000000101");
const R2 = RowId.parse("01950000-0000-7000-8000-000000000102");
const P1 = PropertyId.parse("01950000-0000-7000-8000-000000000201");
const OPT_TODO = OptionId.parse("01950000-0000-7000-8000-000000000301");
const OPT_DONE = OptionId.parse("01950000-0000-7000-8000-000000000302");

const TEXT_DEF: PropertyDef = { v: 1, id: P1, name: "Text", type: "text", config: {} };
const NUM_DEF: PropertyDef = { v: 1, id: P1, name: "Num", type: "number", config: { format: "number" } };
const CHECK_DEF: PropertyDef = { v: 1, id: P1, name: "Done", type: "checkbox", config: {} };
const FORMULA_DEF: PropertyDef = {
  v: 1,
  id: P1,
  name: "Calc",
  type: "formula",
  config: { formulaVersion: 1, expression: "1 + 1" },
};
const SELECT_DEF: PropertyDef = {
  v: 1,
  id: P1,
  name: "Sel",
  type: "select",
  config: { options: [{ id: OPT_TODO, name: "Todo", color: "gray" }] },
};
const STATUS_DEF: PropertyDef = {
  v: 1,
  id: P1,
  name: "Status",
  type: "status",
  config: {
    options: [
      { id: OPT_TODO, name: "Todo", color: "gray" },
      { id: OPT_DONE, name: "Done", color: "green" },
    ],
    groups: [
      { id: "to_do", name: "To-do", optionIds: [OPT_TODO] },
      { id: "in_progress", name: "In progress", optionIds: [] },
      { id: "complete", name: "Complete", optionIds: [OPT_DONE] },
    ],
    defaultOptionId: OPT_TODO,
  },
};

describe("convertValues", () => {
  it("converts text -> number ('12' -> 12, 'x' -> null)", () => {
    const out = convertValues(
      [
        { rowId: R1, value: richTextFromPlain("12") },
        { rowId: R2, value: richTextFromPlain("x") },
      ],
      TEXT_DEF,
      NUM_DEF,
    );
    expect(out).toEqual([
      { rowId: R1, value: 12 },
      { rowId: R2, value: null },
    ]);
  });

  it("converts select -> status keeping option ids when present", () => {
    const out = convertValues([{ rowId: R1, value: OPT_TODO }], SELECT_DEF, STATUS_DEF);
    expect(out).toEqual([{ rowId: R1, value: OPT_TODO }]);
  });

  it("converts number -> text and checkbox -> text", () => {
    expect(convertValues([{ rowId: R1, value: 42 }], NUM_DEF, TEXT_DEF)).toEqual([
      { rowId: R1, value: richTextFromPlain("42") },
    ]);
    expect(convertValues([{ rowId: R1, value: true }], CHECK_DEF, TEXT_DEF)).toEqual([
      { rowId: R1, value: richTextFromPlain("true") },
    ]);
  });

  it("drops stored values when converting to or from formula", () => {
    expect(convertValues([{ rowId: R1, value: richTextFromPlain("12") }], TEXT_DEF, FORMULA_DEF)).toEqual([
      { rowId: R1, value: null },
    ]);
    expect(convertValues([{ rowId: R1, value: 12 }], FORMULA_DEF, NUM_DEF)).toEqual([
      { rowId: R1, value: null },
    ]);
  });

  it("drops stored values when converting to or from a created/edited type", () => {
    for (const type of ["created_time", "last_edited_time", "created_by", "last_edited_by"] as const) {
      const computed: PropertyDef = { v: 1, id: P1, name: "Auto", type, config: {} };
      const stored = [{ rowId: R1, value: richTextFromPlain("12") }];
      const dropped = [{ rowId: R1, value: null }];
      expect(convertValues(stored, TEXT_DEF, computed)).toEqual(dropped);
      expect(convertValues(stored, computed, TEXT_DEF)).toEqual(dropped);
      expect(withDerivedOptions(stored, { fromDef: computed, toDef: SELECT_DEF }, () => "unused")).toBe(SELECT_DEF);
    }
  });

  it("derives one option per distinct text value and keeps option ids from select to status", () => {
    const R3 = RowId.parse("01950000-0000-7000-8000-000000000103");
    const rows = [R1, R2, R3].map((rowId, i) => ({ rowId, value: richTextFromPlain(["a", "A", "b"][i]!) }));
    let n = 0;
    const empty: PropertyDef = { v: 1, id: P1, name: "Sel", type: "select", config: { options: [] } };
    const def = withDerivedOptions(rows, { fromDef: TEXT_DEF, toDef: empty }, () => `01950000-0000-7000-8000-00000000040${n++}`);
    const options = def.type === "select" ? def.config.options : [];
    expect(options.map((o) => o.name)).toEqual(["a", "b"]);
    expect(convertValues(rows, TEXT_DEF, def).map((r) => r.value)).toEqual([options[0]!.id, options[0]!.id, options[1]!.id]);

    const emptyStatus: PropertyDef = {
      ...empty,
      type: "status",
      config: {
        options: [],
        groups: [
          { id: "to_do", name: "To-do", optionIds: [] },
          { id: "in_progress", name: "In progress", optionIds: [] },
          { id: "complete", name: "Complete", optionIds: [] },
        ],
      },
    };
    const status = withDerivedOptions([], { fromDef: SELECT_DEF, toDef: emptyStatus }, () => "unused");
    expect(status.type === "status" && status.config.groups[0]?.optionIds).toEqual([OPT_TODO]);
    expect(convertValues([{ rowId: R1, value: OPT_TODO }], SELECT_DEF, status)).toEqual([{ rowId: R1, value: OPT_TODO }]);

    // An option already on the target is kept and matched by name: no duplicate, values take its id.
    const existing = OptionId.parse("01950000-0000-7000-8000-000000000303");
    const kept = withDerivedOptions(
      [],
      { fromDef: SELECT_DEF, toDef: { ...empty, config: { options: [{ id: existing, name: "TODO", color: "red" }] } } },
      () => "unused",
    );
    expect(kept.type === "select" && kept.config.options.map((o) => o.id)).toEqual([existing]);
    expect(convertValues([{ rowId: R1, value: OPT_TODO }], SELECT_DEF, kept)).toEqual([{ rowId: R1, value: existing }]);
  });
});

describe("convertValues: multi-select", () => {
  const options = [
    { id: OPT_TODO, name: "Todo", color: "gray" as const },
    { id: OPT_DONE, name: "Done", color: "green" as const },
  ];
  const multi: PropertyDef = { v: 1, id: P1, name: "Tags", type: "multi_select", config: { options } };
  const select: PropertyDef = { v: 1, id: P1, name: "Tags", type: "select", config: { options } };

  it("splits text at commas into picks", () => {
    const rows = [{ rowId: R1, value: richTextFromPlain("Todo, Done") }];
    expect(convertValues(rows, TEXT_DEF, multi)[0]?.value).toEqual([OPT_TODO, OPT_DONE]);
    const derived = withDerivedOptions(rows, { fromDef: TEXT_DEF, toDef: { ...multi, config: { options: [] } } }, () => crypto.randomUUID());
    expect(derived.type === "multi_select" ? derived.config.options.map((o) => o.name) : []).toEqual(["Todo", "Done"]);
  });

  it("keeps the first pick when turned into a select", () => {
    expect(convertValues([{ rowId: R1, value: [OPT_DONE, OPT_TODO] }], multi, select)[0]?.value).toBe(OPT_DONE);
  });
});
